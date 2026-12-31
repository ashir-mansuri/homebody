import AppKit

/// Keeps the folder search up to date, with a hidden page that does the reading.
@MainActor
final class Librarian {
    let index: FileIndex?
    private weak var owner: AppDelegate?
    private(set) lazy var page = Page(owner: owner!, mode: .reader)
    private var looking = false
    private var done = 0, of = 0
    private var told = Date.distantPast, looked = Date.distantPast
    private var clock: Timer?

    init(owner: AppDelegate, at url: URL) {
        self.owner = owner
        index = try? FileIndex(at: url)
    }

    func start() {
        guard index != nil else { return }
        page.load()
        look()
        clock = Timer.scheduledTimer(withTimeInterval: 900, repeats: true) { [weak self] _ in
            DispatchQueue.main.async { [weak self] in self?.look() }
        }
    }

    private func files() throws -> FileIndex {
        guard let index else { throw Problem("The folder search could not open its index.") }
        return index
    }

    /// Looks for new, changed and deleted files, and reads them
    func look() {
        guard index != nil, let folders = try? index?.folders(), !folders.isEmpty else { return }
        if !looking { looking = true; done = 0; of = 0 }
        looked = Date()
        page.tell("look")
    }

    /// When the person comes back to the app, their files may have changed
    func lookAgainIfOld() { if Date().timeIntervalSince(looked) > 120 { look() } }

    private func state() throws -> [String: Any] {
        let list = try files().folders()
        return ["list": list, "read": try files().count(), "done": done, "of": of]
    }

    private func tellWindows(now: Bool = false) {
        guard let owner, now || Date().timeIntervalSince(told) > 0.4 else { return }
        told = Date()
        let message = ["done": done, "of": of]
        owner.main.tell("library", message)
        owner.quick.page.tell("library", message)
    }

    // MARK: Requests from the windows

    func answer(_ op: String, _ body: [String: Any]) async throws -> Any? {
        let index = try files()
        let id = (body["id"] as? NSNumber)?.int64Value ?? -1
        let words = body["words"] as? [String] ?? []
        switch op {
        case "folders": return try state()
        case "folder-add":
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.allowsMultipleSelection = true
            panel.prompt = "Add"
            panel.message = "Choose the folders Homebody may search."
            if panel.runModal() == .OK {
                for url in panel.urls { try index.add(url) }
                look()
            }
            return try state()
        case "folder-remove":
            try await Task.detached { try index.remove(folder: id) }.value
            if looking { page.tell("look") }
            return try state()
        case "update-folders":
            look()
            let limit = Date().addingTimeInterval((body["wait"] as? NSNumber)?.doubleValue ?? 0)
            while looking && Date() < limit { try await Task.sleep(nanoseconds: 40_000_000) }
            return try state()
        case "find":
            let limit = (body["limit"] as? NSNumber)?.intValue ?? 20
            return try await Task.detached { try index.find(words, limit: limit) }.value
        case "files-with-all": return try await Task.detached { try index.filesWithAll(words) }.value
        case "skipped": return try index.skipped()
        case "open-file": NSWorkspace.shared.open(URL(fileURLWithPath: try index.path(of: id)))
        case "reveal": NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: try index.path(of: id))])

        // MARK: Requests from the hidden reading page
        case "scan":
            let settings = (try? Data(contentsOf: Folder.settings)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let images = settings?["images"] as? Bool ?? false
            let todo = try await Task.detached { try index.scan(images: images) }.value
            of = done + todo.count
            tellWindows(now: true)
            return todo
        case "bytes", "read", "ocr":
            let path = try index.path(of: id), kind = (path as NSString).pathExtension.lowercased()
            // If this file ever stops the app, it is already marked, so it is not tried again and again
            try index.skip(file: id, why: "Homebody stopped while reading this file.")
            return try await Task.detached(priority: .utility) { () -> Any in
                let data = try Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe)
                if op == "ocr" { return Reader.words(inImage: data) }
                if op == "read" { return kind == "pdf" ? try Reader.pdf(data) { _ in } : try Reader.document(data, kind: kind) }
                guard data.count < 60_000_000 else { throw Problem("This file is too big to read.") }
                return data.base64EncodedString()
            }.value
        case "index":
            let facts = body["facts"] as? String ?? "", parts = body["parts"] as? [[String: Any]] ?? []
            try await Task.detached { try index.store(file: id, facts: facts, parts: parts) }.value
            done += 1
            tellWindows()
        case "index-skip":
            try index.skip(file: id, why: body["why"] as? String ?? "")
            done += 1
            tellWindows()
        case "look-done":
            looking = false
            done = 0
            of = 0
            tellWindows(now: true)
        default: throw Problem("Homebody did not understand “\(op)”.")
        }
        return true
    }

    /// The reading page stopped on a file. Start it again; that file is already marked.
    func pageStopped() {
        page.load()
        page.tell("look")
    }
}
