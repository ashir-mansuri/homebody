import AppKit
import ServiceManagement
import WebKit

/// Lets the top edge move the window, because the web view covers the title bar
private final class DragStrip: NSView {
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let engine = Engine()
    let voice = Voice()
    private(set) lazy var main = Page(owner: self, mode: .main)
    private(set) lazy var quick = QuickBar(owner: self)
    private(set) lazy var librarian = Librarian(owner: self, at: checkFolder?.appendingPathComponent("index.db") ?? Folder.index)
    private var window: NSWindow!
    private var zoom: CGFloat = 1
    /// Set by "--check <folder>": the installer's test run
    private let checkFolder: URL? = {
        let a = CommandLine.arguments
        guard let i = a.firstIndex(of: "--check"), i + 1 < a.count else { return nil }
        return URL(fileURLWithPath: a[i + 1], isDirectory: true)
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        Folder.prepare()
        NSApp.mainMenu = menu()
        makeWindow()
        engine.onChange = { [weak self] state, why in
            var message: [String: Any] = ["state": state]
            if let why { message["why"] = why }
            self?.main.tell("engine", message)
            self?.quick.page.tell("engine", message)
        }
        let saved = (try? Data(contentsOf: Folder.settings)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        engine.use(Brain(rawValue: saved?["brain"] as? String ?? "") ?? .quick)
        main.load()
        quick.page.load()
        engine.start()
        _ = NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in
            DispatchQueue.main.async { [weak self] in self?.main.tell("power", ["low": ProcessInfo.processInfo.isLowPowerModeEnabled]) }
        }
        if let checkFolder { try? librarian.index?.add(checkFolder.appendingPathComponent("papers")) }
        librarian.start()

        setLook(saved?["look"] as? String ?? "night")
        Shortcut.action = { [weak self] in self?.quick.toggle() }
        _ = setShortcut(saved?["shortcut"] as? String ?? "alt+shift+space")
        NSApp.servicesProvider = self
        showMain()
        if checkFolder != nil { startCheck() }
    }

    func applicationWillTerminate(_ notification: Notification) { engine.stop() }
    func applicationDidBecomeActive(_ notification: Notification) { librarian.lookAgainIfOld() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool { showMain(); return true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: Window

    private func makeWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1080, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Homebody"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 460, height: 480)
        window.tabbingMode = .disallowed
        let content = NSView(frame: NSRect(x: 0, y: 0, width: 1080, height: 760))
        main.view.frame = content.bounds
        main.view.autoresizingMask = [.width, .height]
        let strip = DragStrip(frame: NSRect(x: 78, y: 720, width: 1080 - 78 - 54, height: 40))
        strip.autoresizingMask = [.width, .minYMargin]
        content.addSubview(main.view)
        content.addSubview(strip)
        window.contentView = content
        window.center()
        window.setFrameAutosaveName("Homebody")
    }

    func showMain() {
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(main.view)
        NSApp.activate(ignoringOtherApps: true)
    }

    func setLook(_ look: String) {
        let appearance = look == "auto" ? nil : NSAppearance(named: look == "day" ? .aqua : .darkAqua)
        window.appearance = appearance
        quick.setLook(appearance)
        window.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .aqua ? .white : .black }
    }

    // MARK: Settings

    func setShortcut(_ keys: String) -> Bool { Shortcut.set(keys) }
    var opensAtLogin: Bool { SMAppService.mainApp.status == .enabled }
    func setOpensAtLogin(_ on: Bool) throws {
        do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { throw Problem("macOS did not allow this. You can add Homebody in System Settings, General, Login Items.") }
    }

    /// "Ask Homebody" in the Services menu of any app
    @objc func askHomebody(_ board: NSPasteboard, userData: String, error: AutoreleasingUnsafeMutablePointer<NSString>) {
        if let text = board.string(forType: .string), !text.isEmpty { quick.show(asking: text) }
    }

    // MARK: Menu

    private func menu() -> NSMenu {
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ extra: NSEvent.ModifierFlags = [], target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = extra.union(.command)
            i.target = target
            return i
        }
        func group(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
            let holder = NSMenuItem(), menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            return holder
        }
        let services = NSMenuItem(title: "Services", action: nil, keyEquivalent: "")
        services.submenu = NSMenu(title: "Services")
        NSApp.servicesMenu = services.submenu
        let bar = NSMenu()
        bar.addItem(group("Homebody", [
            item("About Homebody", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            item("Settings…", #selector(openSettings), ",", target: self), services, .separator(),
            item("Hide Homebody", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", .option), .separator(),
            item("Quit Homebody", #selector(NSApplication.terminate(_:)), "q"),
        ]))
        bar.addItem(group("Chat", [
            item("New Chat", #selector(newChat), "n", target: self), item("Add a File or Image…", #selector(addFile), "o", target: self), item("Talk", #selector(talk), "d", target: self),
            item("Quick Bar", #selector(toggleQuick), "k", target: self), item("Folders…", #selector(openFolders), "f", .shift, target: self), .separator(), item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ]))
        bar.addItem(group("Edit", [
            item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", .shift), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ]))
        bar.addItem(group("View", [
            item("Bigger Text", #selector(bigger), "+", target: self), item("Smaller Text", #selector(smaller), "-", target: self), item("Normal Text", #selector(normal), "0", target: self), .separator(),
            item("Show or Hide Chats", #selector(toggleSide), "s", .control, target: self), item("Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", .control),
        ]))
        let windows = group("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:)))])
        bar.addItem(windows)
        NSApp.windowsMenu = windows.submenu
        return bar
    }

    @objc private func openSettings() { showMain(); main.tell("settings") }
    @objc private func openFolders() { showMain(); main.tell("folders") }
    @objc private func newChat() { showMain(); main.tell("new") }
    @objc private func addFile() { showMain(); main.tell("attach") }
    @objc private func talk() { main.tell("mic") }
    @objc private func toggleQuick() { quick.toggle() }
    @objc private func toggleSide() { main.view.evaluateJavaScript("document.body.classList.toggle('no-side')", completionHandler: nil) }
    @objc private func bigger() { setZoom(zoom + 0.1) }
    @objc private func smaller() { setZoom(zoom - 0.1) }
    @objc private func normal() { setZoom(1) }
    private func setZoom(_ value: CGFloat) {
        zoom = min(max(value, 0.8), 1.8)
        main.view.pageZoom = zoom
    }

    // MARK: Test run

    /// Asks the real model a few questions, saves the answers and pictures of the windows, then quits
    private func startCheck() {
        quick.show()
        showMain()
        main.view.evaluateJavaScript("null", completionHandler: nil)
        main.tell("runCheck")
        DispatchQueue.main.asyncAfter(deadline: .now() + 420) { [weak self] in self?.checked("{\"error\": \"The test took longer than seven minutes.\"}") }
    }

    func checked(_ json: String) {
        guard let folder = checkFolder else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? json.write(to: folder.appendingPathComponent("check.json"), atomically: true, encoding: .utf8)
        picture(main.view, folder.appendingPathComponent("window.png")) { [weak self] in
            guard let self else { return }
            self.picture(self.quick.page.view, folder.appendingPathComponent("quick.png")) { NSApp.terminate(nil) }
        }
    }

    private func picture(_ view: WKWebView, _ url: URL, then next: @escaping () -> Void) {
        view.takeSnapshot(with: nil) { image, _ in
            if let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) { try? png.write(to: url) }
            next()
        }
    }
}
