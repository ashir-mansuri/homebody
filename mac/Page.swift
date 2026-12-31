import AppKit
import WebKit

/// One web view showing the interface, and the bridge its buttons use to reach the Mac.
@MainActor
final class Page: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    /// The window, the quick bar, and a hidden page that reads files
    enum Mode { case main, quick, reader }
    let view: WKWebView
    let mode: Mode
    private weak var owner: AppDelegate?
    /// True while a file dialog is open, so the quick bar does not hide itself
    private(set) var choosing = false
    private var ready = false
    private var waiting: [String] = []

    init(owner: AppDelegate, mode: Mode) {
        self.owner = owner
        self.mode = mode
        let setup = WKWebViewConfiguration()
        setup.websiteDataStore = .nonPersistent()
        // Keep working while the window is closed or hidden
        setup.preferences.inactiveSchedulingPolicy = .none
        view = WKWebView(frame: .zero, configuration: setup)
        super.init()
        setup.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "mac")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.setValue(false, forKey: "drawsBackground")
        view.allowsMagnification = false
    }

    func load() {
        guard let engine = owner?.engine else { return }
        ready = false
        let web = Bundle.main.resourceURL!.appendingPathComponent("web")
        func read(_ name: String) -> String { (try? String(contentsOf: web.appendingPathComponent(name), encoding: .utf8)) ?? "" }
        if mode == .reader {
            // Files are read in a page that may not connect to anything, not even to the AI
            let policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'\">"
            view.loadHTMLString("<!DOCTYPE html><meta charset=\"utf-8\">\(policy)<script>\(read("read.js"))\n\(read("reader.js"))</script>", baseURL: nil)
            return
        }
        let settings = (try? Data(contentsOf: Folder.settings)).flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? [String: Any]()
        let boot: [String: Any] = [
            "port": Int(engine.port), "key": engine.key, "mode": mode == .quick ? "quick" : "main", "context": Engine.context, "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "name": NSFullUserName().split(separator: " ").first.map(String.init) ?? "", "settings": settings,
        ]
        let origin = "http://127.0.0.1:\(engine.port)"
        let html = read("index.html")
            .replacingOccurrences(of: "{{STYLE}}", with: read("style.css"))
            .replacingOccurrences(of: "{{SCRIPT}}", with: ["icons.js", "read.js", "md.js", "ai.js", "folders.js", "app.js"].map(read).joined(separator: "\n"))
            .replacingOccurrences(of: "{{ENGINE}}", with: origin)
            .replacingOccurrences(of: "{{BOOT}}", with: Page.json(boot).replacingOccurrences(of: "<", with: "\\u003c"))
        view.loadHTMLString(html, baseURL: URL(string: origin + "/"))
    }

    static func json(_ value: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else { return "null" }
        // These two are fine in JSON but end a line in JavaScript
        return String(decoding: data, as: UTF8.self).replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    /// Calls HB.<name>({...}) in the page
    func tell(_ name: String, _ value: [String: Any] = [:]) {
        run("HB.\(name)(\(Page.json(value)))")
    }

    private func run(_ script: String) {
        if ready { view.evaluateJavaScript(script + "; null", completionHandler: nil) } else { waiting.append(script) }
    }

    // MARK: Requests from the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String, let owner else { return (nil, "Homebody did not understand this.") }
        do { return (try await answer(op, body, owner), nil) } catch { return (nil, error.localizedDescription) }
    }

    private func answer(_ op: String, _ body: [String: Any], _ owner: AppDelegate) async throws -> Any? {
        func text(_ name: String) -> String { body[name] as? String ?? "" }
        switch op {
        case "list": return Chats.list()
        case "load": return try Chats.load(id: text("id"))
        case "save":
            try Chats.save(id: text("id"), head: text("head"), json: text("json"))
            if mode == .quick { owner.main.tell("refresh") }
        case "delete": try Chats.delete(id: text("id"))
        case "search": return Chats.search(text("text"))
        case "settings":
            try text("json").write(to: Folder.settings, atomically: true, encoding: .utf8)
            (mode == .quick ? owner.main : owner.quick.page).tell("took", ["json": text("json")])
        case "look": owner.setLook(text("look"))
        case "info":
            return ["model": owner.engine.brain.name, "brain": owner.engine.brain.rawValue, "brains": Brain.allCases.filter(\.isHere).map(\.rawValue), "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
                    "voices": Voice.languages, "login": owner.opensAtLogin] as [String: Any]
        case "login": try owner.setOpensAtLogin(body["on"] as? Bool ?? false)
        case "shortcut": return owner.setShortcut(text("keys"))
        case "folder": NSWorkspace.shared.activateFileViewerSelecting([Folder.chats])
        case "copy":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text("text"), forType: .string)
        case "read" where mode != .reader:
            guard let data = Data(base64Encoded: text("data")) else { throw Problem("This file could not be opened.") }
            guard text("kind") == "pdf" else { return try Reader.document(data, kind: text("kind")) }
            let job = text("job")
            return try await Task.detached(priority: .userInitiated) { [weak self] in
                try Reader.pdf(data) { note in DispatchQueue.main.async { [weak self] in self?.tell("job", ["id": job, "note": note]) } }
            }.value
        case "ocr" where mode != .reader:
            guard let data = Data(base64Encoded: text("data")) else { return "" }
            return await Task.detached(priority: .userInitiated) { Reader.words(inImage: data) }.value
        case "export": export(name: text("name"), text: text("text"))
        case "listen":
            owner.voice.tell = { [weak self] in self?.tell("heard", $0) }
            try await owner.voice.listen(language: text("lang"))
        case "listen-stop": owner.voice.stop(cancel: body["cancel"] as? Bool ?? false)
        case "say":
            owner.voice.quiet = { [weak self] in self?.tell("quiet") }
            owner.voice.say(text("text"))
        case "hush": owner.voice.hush()
        case "brain": owner.engine.use(Brain(rawValue: text("id")) ?? .quick)
        case "restart": owner.engine.restart()
        case "open-main":
            owner.quick.hide()
            owner.showMain()
            owner.main.tell("show", ["id": text("id")])
        case "open-folders":
            owner.quick.hide()
            owner.showMain()
            owner.main.tell("folders")
        case "close-quick": owner.quick.hide()
        case "fit": owner.quick.fit(height: body["height"] as? Double ?? 64)
        case "checked": owner.checked(text("json"))
        default: return try await owner.librarian.answer(op, body)
        }
        return true
    }

    private func export(name: String, text: String) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try text.write(to: url, atomically: true, encoding: .utf8) } catch { NSAlert(error: error).runModal() }
    }

    // MARK: Web view

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        waiting.forEach(run)
        waiting = []
    }

    /// The interface never leaves its own page. Links in answers open in the browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        if action.navigationType == .linkActivated {
            if let url = action.request.url, url.scheme == "https" || url.scheme == "http" { NSWorkspace.shared.open(url) }
            return .cancel
        }
        return ready ? .cancel : .allow
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        choosing = true
        defer { choosing = false; view.window?.makeKeyAndOrderFront(nil) }
        return panel.runModal() == .OK ? panel.urls : nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if mode == .reader { owner?.librarian.pageStopped() } else { load() }
    }
}
