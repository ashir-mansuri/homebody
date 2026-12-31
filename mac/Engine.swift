import Foundation

/// Where Homebody keeps the AI and the chats. Nothing is stored anywhere else.
enum Folder {
    static let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Homebody", isDirectory: true)
    static let chats = home.appendingPathComponent("chats", isDirectory: true)
    static let engine = home.appendingPathComponent("engine/llama-server")
    static let settings = home.appendingPathComponent("settings.json")
    static let index = home.appendingPathComponent("folders.db")
    static let log = home.appendingPathComponent("engine.log")
    static let pid = home.appendingPathComponent("engine.pid")

    static func prepare() {
        try? FileManager.default.createDirectory(at: chats, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: home.path)
    }
}

/// Two sizes of AI. Quick leaves enough memory free on a 16 GB Mac, which matters most for speed.
enum Brain: String, CaseIterable {
    case quick, careful
    var name: String { self == .quick ? "Qwen3.5 4B" : "Qwen3.5 9B" }
    var model: URL { Folder.home.appendingPathComponent(self == .quick ? "models/quick.gguf" : "models/model.gguf") }
    /// The part that looks at images
    var vision: URL { Folder.home.appendingPathComponent(self == .quick ? "models/quick-vision.gguf" : "models/vision.gguf") }
    var isHere: Bool { FileManager.default.fileExists(atPath: model.path) }
}

/// Runs llama.cpp's server as a child process. It listens only on this Mac, and only answers
/// requests that carry a key made fresh each time the app opens.
@MainActor
final class Engine {
    static let context = 16384
    private var wanted = Brain.quick
    /// The one the person chose, or the other one if that is not downloaded
    var brain: Brain { wanted.isHere ? wanted : Brain.allCases.first { $0.isHere } ?? wanted }
    let port: UInt16 = Engine.freePort()
    let key = UUID().uuidString.replacingOccurrences(of: "-", with: "")
    /// state is "waking" or "off"; why is a message for the person
    var onChange: (String, String?) -> Void = { _, _ in }
    private var process: Process?

    func use(_ brain: Brain) {
        let before = self.brain
        wanted = brain
        if process != nil, self.brain != before { restart() }
    }

    func start() {
        guard process == nil else { return }
        stopLeftover()
        let files = FileManager.default
        guard files.fileExists(atPath: Folder.engine.path), brain.isHere else {
            onChange("off", "The AI files are missing. Run Install Homebody again.")
            return
        }
        _ = files.createFile(atPath: Folder.log.path, contents: nil)
        let p = Process()
        p.executableURL = Folder.engine
        var arguments = [
            "-m", brain.model.path,
            "--host", "127.0.0.1", "--port", String(port),
            "--cors-origins", "localhost", "--offline", "--no-ui", "--alias", "homebody",
            "-c", String(Engine.context), "-np", "1", "-ngl", "99", "--jinja",
            // Keeps memory use low: no second copy of old chats, few restore points
            "--cache-ram", "0", "--ctx-checkpoints", "6",
            // After ten quiet minutes the model leaves memory. The next question brings it back.
            "--sleep-idle-seconds", "600",
            "-lv", "2",
        ]
        if files.fileExists(atPath: brain.vision.path) {
            arguments += ["--mmproj", brain.vision.path, "--image-max-tokens", "1024"]
        }
        p.arguments = arguments
        p.environment = ProcessInfo.processInfo.environment.merging(["LLAMA_API_KEY": key]) { _, new in new }
        if let log = try? FileHandle(forWritingTo: Folder.log) {
            p.standardOutput = log
            p.standardError = log
        }
        p.terminationHandler = { [weak self] ended in
            DispatchQueue.main.async { [weak self] in self?.ended(ended) }
        }
        do {
            try p.run()
            process = p
            try? String(p.processIdentifier).write(to: Folder.pid, atomically: true, encoding: .utf8)
            onChange("waking", nil)
        } catch {
            onChange("off", "The AI could not start: \(error.localizedDescription)")
        }
    }

    func stop() {
        guard let p = process else { return }
        process = nil
        p.terminate()
        // It holds several GB of memory, so make sure it is really gone
        let deadline = Date().addingTimeInterval(3)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
        try? FileManager.default.removeItem(at: Folder.pid)
    }

    func restart() {
        stop()
        start()
    }

    private func ended(_ p: Process) {
        guard p === process else { return }
        process = nil
        onChange("off", nil)
    }

    /// If Homebody was force-quit, its engine may still be running
    private func stopLeftover() {
        guard let text = try? String(contentsOf: Folder.pid, encoding: .utf8), let pid = Int32(text.trimmingCharacters(in: .whitespacesAndNewlines)) else { return }
        var buffer = [CChar](repeating: 0, count: 4096)
        if proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0, String(cString: buffer) == Folder.engine.resolvingSymlinksInPath().path {
            kill(pid, SIGTERM)
        }
        try? FileManager.default.removeItem(at: Folder.pid)
    }

    private static func freePort() -> UInt16 {
        let fallback: UInt16 = 48123
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else { return fallback }
        defer { close(s) }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(s, $0, size) == 0 && getsockname(s, $0, &size) == 0 }
        }
        return bound ? UInt16(bigEndian: address.sin_port) : fallback
    }
}
