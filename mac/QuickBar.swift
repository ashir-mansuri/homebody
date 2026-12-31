import AppKit
import Carbon.HIToolbox

private final class KeyPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

/// The small bar that opens over any app
@MainActor
final class QuickBar: NSObject, NSWindowDelegate {
    let page: Page
    private let panel: NSPanel
    private static let width: CGFloat = 680

    init(owner: AppDelegate) {
        page = Page(owner: owner, mode: .quick)
        panel = KeyPanel(contentRect: NSRect(x: 0, y: 0, width: QuickBar.width, height: 60), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        super.init()
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.isMovableByWindowBackground = true
        panel.delegate = self
        let shape = NSView(frame: panel.frame)
        shape.wantsLayer = true
        shape.layer?.cornerRadius = 22
        shape.layer?.cornerCurve = .continuous
        shape.layer?.masksToBounds = true
        page.view.frame = shape.bounds
        page.view.autoresizingMask = [.width, .height]
        shape.addSubview(page.view)
        panel.contentView = shape
    }

    func toggle() { panel.isVisible ? hide() : show() }

    func show(asking text: String? = nil) {
        let mouse = NSEvent.mouseLocation
        let area = (NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        panel.setFrameTopLeftPoint(NSPoint(x: area.midX - QuickBar.width / 2, y: area.maxY - area.height * 0.2))
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(page.view)
        if let text { page.tell("ask", ["text": text]) } else { page.tell("quickOpened") }
    }

    func hide() { panel.orderOut(nil) }

    /// Grows downwards as the answer arrives
    func fit(height: Double) {
        var frame = panel.frame
        let top = frame.maxY
        frame.size = NSSize(width: QuickBar.width, height: min(max(height, 48), 640))
        frame.origin.y = top - frame.height
        panel.setFrame(frame, display: true)
        panel.invalidateShadow()
    }

    func setLook(_ appearance: NSAppearance?) { panel.appearance = appearance }

    func windowDidResignKey(_ notification: Notification) {
        if !page.choosing { hide() }
    }
}

/// A shortcut that works in every app. This way of doing it needs no permission from the person.
@MainActor
enum Shortcut {
    private static var current: EventHotKeyRef?
    private static var installed = false
    static var action: () -> Void = {}

    static func set(_ keys: String) -> Bool {
        if let current { UnregisterEventHotKey(current) }
        current = nil
        if !installed {
            installed = true
            var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
                DispatchQueue.main.async { Shortcut.action() }
                return noErr
            }, 1, &kind, nil, nil)
        }
        let modifiers = ["alt": optionKey, "shift": shiftKey, "ctrl": controlKey, "cmd": cmdKey]
        let parts = keys.split(separator: "+").map(String.init)
        guard parts.last == "space" else { return true } // "none"
        let mask = parts.dropLast().reduce(0) { $0 | (modifiers[$1] ?? 0) }
        return RegisterEventHotKey(UInt32(kVK_Space), UInt32(mask), EventHotKeyID(signature: 0x484F_4D45, id: 1), GetApplicationEventTarget(), 0, &current) == noErr
    }
}
