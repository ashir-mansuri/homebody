import Foundation

/// One file per chat. The first line is a short heading, so the list opens fast.
enum Chats {
    private static func file(_ id: String) throws -> URL {
        guard !id.isEmpty, id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) else { throw Problem("This chat has a damaged name.") }
        return Folder.chats.appendingPathComponent(id + ".chat")
    }

    static func save(id: String, head: String, json: String) throws {
        let url = try file(id)
        try (head + "\n" + json).write(to: url, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    static func load(id: String) throws -> String {
        let text = try String(contentsOf: try file(id), encoding: .utf8)
        guard let end = text.firstIndex(of: "\n") else { throw Problem("This chat is damaged.") }
        return String(text[text.index(after: end)...])
    }

    static func delete(id: String) throws {
        try FileManager.default.removeItem(at: try file(id))
    }

    private static func all() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: Folder.chats, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "chat" }
    }

    /// A JSON list of headings
    static func list() -> String {
        let heads = all().compactMap { url -> String? in
            guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
            defer { try? handle.close() }
            guard let start = try? handle.read(upToCount: 4096), let end = start.firstIndex(of: 10) else { return nil }
            let line = start[start.startIndex..<end]
            guard (try? JSONSerialization.jsonObject(with: Data(line))) != nil else { return nil }
            return String(data: Data(line), encoding: .utf8)
        }
        return "[" + heads.joined(separator: ",") + "]"
    }

    static func search(_ words: String) -> [String] {
        all().filter { url in
            guard let text = try? load(id: url.deletingPathExtension().lastPathComponent),
                  let chat = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                  let messages = chat["messages"] as? [[String: Any]] else { return false }
            return messages.contains { ($0["text"] as? String)?.localizedCaseInsensitiveContains(words) == true
                || ($0["files"] as? [String])?.contains { $0.localizedCaseInsensitiveContains(words) } == true }
        }.map { $0.deletingPathExtension().lastPathComponent }
    }
}

struct Problem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}
