import Foundation
import SQLite3

/// Remembers the text of the files in the folders the person chose, so one fact can be found among
/// thousands of files in a moment. It is one SQLite file on this Mac, and removing a folder clears its text.
final class FileIndex: @unchecked Sendable {
    struct Kinds {
        static let documents: Set<String> = ["pdf", "docx", "doc", "rtf", "odt", "xlsx", "xlsm", "csv", "tsv", "pptx", "txt", "md"]
        static let images: Set<String> = ["png", "jpg", "jpeg", "heic", "tif", "tiff"]
    }
    private static let largest = 150_000_000 // bytes
    /// Each file owns a block of rows in the search table, so its text can be removed quickly
    private static let block: Int64 = 100_000

    private var db: OpaquePointer?
    private let lock = NSLock()

    init(at url: URL) throws {
        guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else { throw Problem("The folder search could not open its index.") }
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        try run("PRAGMA journal_mode = WAL")
        try run("PRAGMA secure_delete = ON") // removed text is really gone
        try run("CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL)")
        // state: 0 waiting to be read, 1 read, 2 could not be read
        try run("CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, folder INTEGER NOT NULL, path TEXT UNIQUE NOT NULL, size INTEGER, changed REAL, state INTEGER DEFAULT 0, note TEXT DEFAULT '')")
        // M* keeps the vowel signs of Gujarati and Hindi inside their words
        try run("CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(text, name, at UNINDEXED, tokenize = \"porter unicode61 remove_diacritics 2 categories 'L* N* Co M*'\")")
    }

    deinit { sqlite3_close_v2(db) }

    // MARK: Folders

    func add(_ folder: URL) throws {
        let path = folder.standardizedFileURL.path
        try locked {
            for row in try rows("SELECT path FROM folders") {
                let other = row["path"] as? String ?? ""
                if path == other || path.hasPrefix(other + "/") { return } // already covered
            }
            // A bigger folder replaces the smaller ones inside it, and keeps what was read
            try run("INSERT INTO folders (path) VALUES (?)", path)
            let id = sqlite3_last_insert_rowid(db)
            for row in try rows("SELECT id, path FROM folders WHERE id != ?", id) where (row["path"] as? String ?? "").hasPrefix(path + "/") {
                try run("UPDATE files SET folder = ? WHERE folder = ?", id, row["id"])
                try run("DELETE FROM folders WHERE id = ?", row["id"])
            }
        }
    }

    func remove(folder id: Int64) throws {
        try locked {
            try run("BEGIN")
            for row in try rows("SELECT id FROM files WHERE folder = ?", id) { try forget(row["id"] as? Int64 ?? 0) }
            try run("DELETE FROM folders WHERE id = ?", id)
            try run("COMMIT")
        }
    }

    func folders() throws -> [[String: Any]] {
        try locked {
            try rows("SELECT id, path, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 1) AS read, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 0) AS waiting, (SELECT count(*) FROM files WHERE folder = folders.id AND state = 2) AS skipped FROM folders ORDER BY path").map { row in
                var row = row
                let path = row["path"] as? String ?? ""
                row["name"] = (path as NSString).lastPathComponent
                row["where"] = FileIndex.short((path as NSString).deletingLastPathComponent)
                row["missing"] = !FileManager.default.fileExists(atPath: path)
                return row
            }
        }
    }

    /// Files that could not be read, with the reason
    func skipped() throws -> [[String: Any]] {
        try locked { try rows("SELECT id, path, note FROM files WHERE state = 2 ORDER BY path LIMIT 300").map(FileIndex.named) }
    }

    // MARK: Keeping up with changes

    /// Looks through the folders for new, changed and deleted files. Returns the ones to read.
    func scan(images: Bool) throws -> [[String: Any]] {
        let folders = try locked { try rows("SELECT id, path FROM folders") }
        for folder in folders {
            guard let id = folder["id"] as? Int64, let root = folder["path"] as? String else { continue }
            // An unplugged disk or a folder without permission is not a reason to forget its files
            guard FileManager.default.isReadableFile(atPath: root), let found = FileIndex.walk(root, images: images) else { continue }
            try locked {
                var known: [String: (id: Int64, size: Int64, changed: Double)] = [:]
                for row in try rows("SELECT id, path, size, changed FROM files WHERE folder = ?", id) {
                    known[row["path"] as? String ?? ""] = (row["id"] as? Int64 ?? 0, row["size"] as? Int64 ?? -1, row["changed"] as? Double ?? -1)
                }
                try run("BEGIN")
                for file in found {
                    let old = known.removeValue(forKey: file.path)
                    if let old, old.size == file.size, abs(old.changed - file.changed) < 0.001 { continue }
                    if let old { try forget(old.id) }
                    let tooBig = file.size > FileIndex.largest
                    try run("INSERT INTO files (folder, path, size, changed, state, note) VALUES (?, ?, ?, ?, ?, ?)", id, file.path, file.size, file.changed, Int64(tooBig ? 2 : 0), tooBig ? "This file is too big to read." : "")
                }
                for gone in known.values { try forget(gone.id) }
                try run("COMMIT")
            }
        }
        // Newest first, so recent papers can be found soonest
        return try locked { try rows("SELECT id, path FROM files WHERE state = 0 ORDER BY changed DESC").map(FileIndex.named) }
    }

    private struct Found { let path: String, size: Int64, changed: Double }

    private static func walk(_ root: String, images: Bool) -> [Found]? {
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let walker = FileManager.default.enumerator(at: URL(fileURLWithPath: root, isDirectory: true), includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants], errorHandler: { _, _ in true }) else { return nil }
        let skip: Set<String> = ["node_modules", "Library", "DerivedData", "__pycache__", "venv"]
        var out: [Found] = []
        for case let url as URL in walker {
            if skip.contains(url.lastPathComponent) { walker.skipDescendants(); continue }
            let kind = url.pathExtension.lowercased()
            guard Kinds.documents.contains(kind) || (images && Kinds.images.contains(kind)), !url.lastPathComponent.hasPrefix("~$") else { continue }
            guard let info = try? url.resourceValues(forKeys: Set(keys)), info.isRegularFile == true, let size = info.fileSize, size > 0 else { continue }
            if isOnlyInCloud(url.path) { continue } // opening it would download it
            out.append(Found(path: url.path, size: Int64(size), changed: info.contentModificationDate?.timeIntervalSince1970 ?? 0))
        }
        return out
    }

    private static func isOnlyInCloud(_ path: String) -> Bool {
        #if os(macOS)
        var info = stat()
        return lstat(path, &info) == 0 && info.st_flags & 0x4000_0000 != 0 // SF_DATALESS
        #else
        return false
        #endif
    }

    func store(file id: Int64, facts: String, parts: [[String: Any]]) throws {
        try locked {
            guard let path = try rows("SELECT path FROM files WHERE id = ?", id).first?["path"] as? String else { return } // deleted meanwhile
            let name = FileIndex.spoken((path as NSString).lastPathComponent)
            try run("BEGIN")
            try clear(id)
            var row = id * FileIndex.block
            for part in [["at": "", "text": facts]] + parts.prefix(Int(FileIndex.block) - 2) {
                let text = part["text"] as? String ?? ""
                // The first row always exists, so a file can be found by its name alone
                if row % FileIndex.block == 0 || !text.isEmpty { try run("INSERT INTO words (rowid, text, name, at) VALUES (?, ?, ?, ?)", row, text, name, part["at"] as? String ?? "") }
                row += 1
            }
            try run("UPDATE files SET state = 1, note = '' WHERE id = ?", id)
            try run("COMMIT")
        }
    }

    func skip(file id: Int64, why: String) throws {
        try locked { try run("UPDATE files SET state = 2, note = ? WHERE id = ?", why, id) }
    }

    func path(of id: Int64) throws -> String {
        guard let path = try locked({ try rows("SELECT path FROM files WHERE id = ?", id).first?["path"] as? String }) else { throw Problem("This file is not in your folders any more.") }
        guard FileManager.default.fileExists(atPath: path) else { throw Problem("This file was moved or deleted.") }
        return path
    }

    // MARK: Finding

    /// Passages that contain any of the words, best first
    func find(_ words: [String], limit: Int) throws -> [[String: Any]] {
        let query = FileIndex.query(words, joined: " OR ")
        guard !query.isEmpty else { return [] }
        return try locked {
            try rows("SELECT words.rowid AS row, files.id AS id, files.path AS path, words.text AS text, words.at AS at FROM words JOIN files ON files.id = words.rowid / \(FileIndex.block) WHERE words MATCH ? ORDER BY bm25(words, 1.0, 2.5) LIMIT ?", query, Int64(limit)).map(FileIndex.named)
        }
    }

    /// Every file that contains all of the words, wherever in the file they are
    func filesWithAll(_ words: [String]) throws -> [[String: Any]] {
        guard !words.isEmpty else { return [] }
        return try locked {
            var ids: Set<Int64>?
            for word in words {
                let query = FileIndex.query([word], joined: "")
                guard !query.isEmpty else { continue }
                let here = Set(try rows("SELECT DISTINCT rowid / \(FileIndex.block) AS id FROM words WHERE words MATCH ?", query).compactMap { $0["id"] as? Int64 })
                ids = ids.map { $0.intersection(here) } ?? here
                if ids?.isEmpty == true { return [] }
            }
            return try (ids ?? []).compactMap { try rows("SELECT id, path, changed FROM files WHERE id = ?", $0).first }
                .sorted { ($0["changed"] as? Double ?? 0) > ($1["changed"] as? Double ?? 0) }.map(FileIndex.named)
        }
    }

    func count() throws -> Int64 { try locked { try rows("SELECT count(*) AS n FROM files WHERE state = 1").first?["n"] as? Int64 ?? 0 } }

    /// Quotes every word, so nothing a person types can act as a search command
    private static func query(_ words: [String], joined: String) -> String {
        words.map { $0.replacingOccurrences(of: "\"", with: " ").trimmingCharacters(in: .whitespaces) }
            .filter { $0.unicodeScalars.contains { CharacterSet.alphanumerics.contains($0) } }
            .map { "\"\($0)\"" }.joined(separator: joined)
    }

    // MARK: Small helpers

    /// "CarInsurance_2026-final.pdf" can be found with "car insurance"
    static func spoken(_ name: String) -> String {
        var out = ""
        var last: Character = " "
        for c in name {
            if c.isUppercase, last.isLowercase { out += " " }
            out.append(c)
            last = c
        }
        return out == name ? name : name + " " + out
    }

    static func short(_ path: String) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return path == home ? "Home" : path.hasPrefix(home + "/") ? String(path.dropFirst(home.count + 1)) : path
    }

    private static func named(_ row: [String: Any]) -> [String: Any] {
        var row = row
        let path = row["path"] as? String ?? ""
        row["path"] = nil
        row["name"] = (path as NSString).lastPathComponent
        row["kind"] = (path as NSString).pathExtension.lowercased()
        row["where"] = short((path as NSString).deletingLastPathComponent)
        return row
    }

    private func clear(_ id: Int64) throws { try run("DELETE FROM words WHERE rowid BETWEEN ? AND ?", id * FileIndex.block, (id + 1) * FileIndex.block - 1) }
    private func forget(_ id: Int64) throws {
        try clear(id)
        try run("DELETE FROM files WHERE id = ?", id)
    }

    private func locked<T>(_ work: () throws -> T) throws -> T {
        lock.lock()
        defer { lock.unlock() }
        do { return try work() } catch {
            if sqlite3_get_autocommit(db) == 0 { sqlite3_exec(db, "ROLLBACK", nil, nil, nil) }
            throw error
        }
    }

    private func run(_ sql: String, _ values: Any?...) throws { _ = try select(sql, values) }
    private func rows(_ sql: String, _ values: Any?...) throws -> [[String: Any]] { try select(sql, values) }

    private func select(_ sql: String, _ values: [Any?]) throws -> [[String: Any]] {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { throw failure() }
        defer { sqlite3_finalize(statement) }
        let copy = unsafeBitCast(-1, to: sqlite3_destructor_type.self) // SQLITE_TRANSIENT
        for (i, value) in values.enumerated() {
            let n = Int32(i + 1)
            switch value {
            case let v as Int64: sqlite3_bind_int64(statement, n, v)
            case let v as Double: sqlite3_bind_double(statement, n, v)
            case let v as String: sqlite3_bind_text(statement, n, v, -1, copy)
            default: sqlite3_bind_null(statement, n)
            }
        }
        var out: [[String: Any]] = []
        while true {
            let step = sqlite3_step(statement)
            if step == SQLITE_DONE { return out }
            guard step == SQLITE_ROW else { throw failure() }
            var row: [String: Any] = [:]
            for i in 0..<sqlite3_column_count(statement) {
                let name = String(cString: sqlite3_column_name(statement, i))
                switch sqlite3_column_type(statement, i) {
                case SQLITE_INTEGER: row[name] = sqlite3_column_int64(statement, i)
                case SQLITE_FLOAT: row[name] = sqlite3_column_double(statement, i)
                case SQLITE_TEXT: row[name] = String(cString: sqlite3_column_text(statement, i))
                default: break
                }
            }
            out.append(row)
        }
    }

    private func failure() -> Problem { Problem("The folder search had a problem: \(String(cString: sqlite3_errmsg(db))).") }
}
