import AVFoundation
import NaturalLanguage
import Speech

/// Listening and speaking, both done by macOS on this Mac.
@MainActor
final class Voice: NSObject, AVSpeechSynthesizerDelegate {
    /// Sends { text, done, level, error } to the page that asked
    var tell: ([String: Any]) -> Void = { _ in }
    var quiet: () -> Void = {}

    private let audio = AVAudioEngine()
    private let speaker = AVSpeechSynthesizer()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var clock: Timer?
    private var earlier = "", heard = "", changed = Date(), session = 0

    override init() {
        super.init()
        speaker.delegate = self
    }

    // MARK: Listening

    /// Languages this Mac can turn into text without the internet
    static let languages: [[String: String]] = SFSpeechRecognizer.supportedLocales()
        .filter { SFSpeechRecognizer(locale: $0)?.supportsOnDeviceRecognition == true }
        .map { ["id": $0.identifier, "name": Locale.current.localizedString(forIdentifier: $0.identifier) ?? $0.identifier] }
        .sorted { ($0["name"] ?? "") < ($1["name"] ?? "") }

    nonisolated private static func allowed() async -> Bool {
        let speech = await withCheckedContinuation { (next: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { next.resume(returning: $0 == .authorized) }
        }
        guard speech else { return false }
        return await AVCaptureDevice.requestAccess(for: .audio)
    }

    func listen(language: String) async throws {
        guard await Voice.allowed() else { throw Problem("Homebody needs permission to hear you. Turn on Microphone and Speech Recognition for it in System Settings, Privacy & Security.") }
        stop(cancel: true)
        hush()
        let choices = (language.isEmpty ? [Locale.current.identifier] : [language]) + ["en-IN", "en-US"]
        guard let recognizer = choices.lazy.compactMap({ SFSpeechRecognizer(locale: Locale(identifier: $0)) }).first(where: { $0.supportsOnDeviceRecognition && $0.isAvailable }) else {
            throw Problem("Your Mac has no offline speech for this language yet. Turn on Dictation in System Settings, Keyboard, and add the language.")
        }
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Problem("No microphone was found.") }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true // never Apple's servers
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        self.request = request
        session += 1
        let mine = session
        earlier = ""; heard = ""; changed = Date()

        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString, final = result?.isFinal ?? false, failed = error != nil
            DispatchQueue.main.async { [weak self] in self?.got(text, final: final, failed: failed, session: mine) }
        }
        input.removeTap(onBus: 0)
        Voice.tap(input, format: format, into: request) { [weak self] level in
            DispatchQueue.main.async { [weak self] in self?.hear(level, session: mine) }
        }
        audio.prepare()
        do { try audio.start() } catch {
            stop(cancel: true)
            throw Problem("The microphone could not start. Another app may be using it.")
        }
        startClock()
    }

    private func startClock() {
        let started = Date()
        clock = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            DispatchQueue.main.async { [weak self] in self?.check(since: started) }
        }
    }

    private func hear(_ level: Float, session: Int) {
        if session == self.session, request != nil { tell(["level": level]) }
    }

    private func got(_ text: String?, final: Bool, failed: Bool, session: Int) {
        guard session == self.session, request != nil else { return }
        if let text, !text.isEmpty, text != heard {
            // After a short pause macOS can start its text again from nothing. Keep what came before.
            if text.count < heard.count / 2, !heard.lowercased().hasPrefix(text.lowercased().prefix(6)) { earlier += heard + " " }
            heard = text
            changed = Date()
            tell(["text": earlier + heard])
        }
        if final || failed { stop(cancel: false) }
    }

    /// A pause ends the question
    private func check(since started: Date) {
        guard request != nil else { return }
        let silence = Date().timeIntervalSince(changed)
        if !(earlier + heard).isEmpty ? silence > 1.7 : Date().timeIntervalSince(started) > 8 { stop(cancel: false) }
    }

    func stop(cancel: Bool) {
        guard let request else { return }
        self.request = nil
        clock?.invalidate()
        clock = nil
        audio.stop()
        audio.inputNode.removeTap(onBus: 0)
        request.endAudio()
        task?.cancel()
        task = nil
        tell(["text": cancel ? "" : earlier + heard, "done": true])
    }

    /// Kept apart from the main thread: macOS calls this on its own audio thread
    nonisolated private static func tap(_ input: AVAudioInputNode, format: AVAudioFormat, into request: SFSpeechAudioBufferRecognitionRequest, level: @escaping @Sendable (Float) -> Void) {
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in
            request.append(buffer)
            level(loudness(buffer))
        }
    }

    nonisolated private static func loudness(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
        return min(1, (sum / Float(buffer.frameLength)).squareRoot() * 9)
    }

    // MARK: Speaking

    func say(_ text: String) {
        let line = AVSpeechUtterance(string: text)
        line.voice = voice(for: text)
        speaker.speak(line)
    }

    func hush() {
        speaker.stopSpeaking(at: .immediate)
    }

    private func voice(for text: String) -> AVSpeechSynthesisVoice? {
        let finder = NLLanguageRecognizer()
        finder.processString(text)
        let (language, sure) = finder.languageHypotheses(withMaximum: 1).first ?? (.english, 0)
        // Gujarati or Hindi in English letters confuses language detection, and an Indian English voice reads it best
        let code = sure > 0.75 ? String(language.rawValue.prefix(2)) : "en"
        let home = Locale.current.region?.identifier ?? "IN"
        func score(_ v: AVSpeechSynthesisVoice) -> Int { v.quality.rawValue * 10 + (v.language.hasSuffix(home) ? 5 : 0) + (v.language == "en-IN" ? 2 : 0) }
        return AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language.hasPrefix(code) && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.identifier.contains("eloquence") }
            .max { score($0) < score($1) } ?? AVSpeechSynthesisVoice(language: "en-IN")
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in if let self, !self.speaker.isSpeaking { self.quiet() } }
    }
}
