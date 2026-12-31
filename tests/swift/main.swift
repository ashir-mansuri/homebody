// Tests the folder search with a real SQLite index and real files.
import Foundation

// "--serve <index file>" lets the browser tests use this same index: one JSON request per line, one answer per line
if CommandLine.arguments.count > 2, CommandLine.arguments[1] == "--serve" {
    let index = try FileIndex(at: URL(fileURLWithPath: CommandLine.arguments[2]))
    while let line = readLine() {
        let r = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] ?? [:]
        let id = (r["id"] as? NSNumber)?.int64Value ?? -1, words = r["words"] as? [String] ?? []
        var out: Any = true
        do {
            switch r["op"] as? String {
            case "folders": out = ["list": try index.folders(), "read": try index.count()] as [String: Any]
            case "folder-add": try index.add(URL(fileURLWithPath: r["path"] as! String))
            case "folder-remove": try index.remove(folder: id)
            case "scan": out = try index.scan(images: r["images"] as? Bool ?? false)
            case "path": out = try index.path(of: id)
            case "index": try index.store(file: id, facts: r["facts"] as! String, parts: r["parts"] as! [[String: Any]])
            case "index-skip": try index.skip(file: id, why: r["why"] as! String)
            case "skipped": out = try index.skipped()
            case "find": out = try index.find(words, limit: (r["limit"] as! NSNumber).intValue)
            case "files-with-all": out = try index.filesWithAll(words)
            default: out = ["error": "unknown"]
            }
        } catch { out = ["error": error.localizedDescription] }
        print(String(decoding: try JSONSerialization.data(withJSONObject: ["out": out]), as: UTF8.self))
        fflush(stdout)
    }
    exit(0)
}

var failed = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) { if !ok { failed += 1; print("FAILED line \(line): \(what)") } }
let fm = FileManager.default
let root = fm.temporaryDirectory.appendingPathComponent("homebody-\(UUID().uuidString)").resolvingSymlinksInPath()
let papers = root.appendingPathComponent("papers")
func write(_ name: String, _ text: String) throws {
    let url = papers.appendingPathComponent(name)
    try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try text.write(to: url, atomically: true, encoding: .utf8)
}
func names(_ rows: [[String: Any]]) -> [String] { rows.map { $0["name"] as? String ?? "" } }
func id(_ row: [String: Any]) -> Int64 { row["id"] as? Int64 ?? -1 }

try write("Home/CarInsurance_2026.txt", "Policy number KX-4471-09. Renewal on 14 March 2027.")
try write("Home/lease.txt", "The tenant pays 1,850 dollars. Notice is 60 days.")
try write("Work/nordlicht offer.txt", "Nordlicht GmbH offers kettlebells at 14.20 EUR, minimum order 300 pieces.")
try write("Work/nordlicht reminder.txt", "Reminder from Nordlicht GmbH about invoice 88123.")
try write("Work/ગુજરાતી.txt", "મારું નામ આશિર છે. વીમા પૉલિસી ઘરમાં છે.")
try write("Work/node_modules/readme.md", "Policy number should not be found here")
try write("Work/.hidden.txt", "Policy number hidden")
try write("Work/photo.jpg", "not text")
try write("Work/empty.txt", "")

let index = try FileIndex(at: root.appendingPathComponent("index.db"))
try index.add(papers.appendingPathComponent("Work"))
try index.add(papers)                                   // the bigger folder takes over
try index.add(papers.appendingPathComponent("Home"))    // already covered
check(try index.folders().count == 1, "one folder left")
func read(_ rows: [[String: Any]]) throws {
    for f in rows { let p = try index.path(of: id(f)); try index.store(file: id(f), facts: "", parts: [["at": "page 1", "text": try String(contentsOfFile: p, encoding: .utf8)]]) }
}
var todo = try index.scan(images: false)
check(Set(names(todo)) == ["CarInsurance_2026.txt", "lease.txt", "nordlicht offer.txt", "nordlicht reminder.txt", "ગુજરાતી.txt"], "files to read: \(names(todo))")
try read(todo)
check(try index.scan(images: false).isEmpty, "nothing left to read")
check(try index.count() == 5, "count")

func first(_ words: String...) throws -> String { names(try index.find(words, limit: 8)).first ?? "nothing" }
check(try first("policy", "number", "insurance") == "CarInsurance_2026.txt", "policy number")
check(try first("car") == "CarInsurance_2026.txt", "found by its name")
check(try first("policies", "renewed") == "CarInsurance_2026.txt", "other word forms")
check(try first("4471") == "CarInsurance_2026.txt", "part of a number")
check(try first("88123") == "nordlicht reminder.txt", "invoice number")
check(try first("વીમા") == "ગુજરાતી.txt", "a Gujarati word")
check(try index.find(["મ"], limit: 8).isEmpty, "Gujarati words are not cut into letters")
check(Set(names(try index.filesWithAll(["nordlicht"]))) == ["nordlicht offer.txt", "nordlicht reminder.txt"], "all files with a word")
check(names(try index.filesWithAll(["nordlicht", "invoice"])) == ["nordlicht reminder.txt"], "all files with both words")
let hit = try index.find(["policy"], limit: 1)[0]
check(hit["at"] as? String == "page 1" && (hit["where"] as? String ?? "").hasSuffix("papers/Home") && hit["path"] == nil, "place of the passage")
for odd in ["\"", "a\" OR \"b", "NEAR(", "*", "text:x", "'; DROP TABLE files; --", "-", ""] { _ = try index.find([odd], limit: 3); _ = try index.filesWithAll([odd]) }
check(try index.count() == 5, "odd searches do no harm")

// A changed file is read again, and its old text is gone
try write("Home/lease.txt", "The tenant pays 1,990 dollars now. Notice is 90 days.")
todo = try index.scan(images: false)
check(names(todo) == ["lease.txt"], "changed file: \(names(todo))")
check(try index.find(["1,850"], limit: 5).isEmpty, "old text is gone at once")
try read(todo)
check(try first("1,990") == "lease.txt", "new text is found")
// A deleted file disappears, a new one appears
try fm.removeItem(at: papers.appendingPathComponent("Work/nordlicht offer.txt"))
try write("Work/new.txt", "Passport copy is in the blue folder.")
todo = try index.scan(images: true)
check(Set(names(todo)) == ["new.txt", "photo.jpg"], "new file and image: \(names(todo))")
check(names(try index.filesWithAll(["nordlicht"])) == ["nordlicht reminder.txt"], "deleted file is forgotten")
try index.skip(file: id(todo.first { $0["kind"] as? String == "jpg" }!), why: "No text")
check(names(try index.skipped()) == ["photo.jpg"], "skipped list")
check(names(try index.scan(images: true)) == ["new.txt"], "a file that can't be read is not tried again")
check(try index.scan(images: false).count == 1 && index.skipped().isEmpty, "images leave when switched off")
// An unplugged disk keeps its files
try fm.moveItem(at: papers, to: root.appendingPathComponent("away"))
_ = try index.scan(images: false)
check(try first("policy") == "CarInsurance_2026.txt" && index.folders()[0]["missing"] as? Bool == true, "missing folder is kept")
do { _ = try index.path(of: id(hit)); check(false, "moved file should fail") } catch { check(error.localizedDescription == "This file was moved or deleted.", "\(error)") }
// Removing the folder removes the text from the disk too
try index.remove(folder: try index.folders()[0]["id"] as! Int64)
check(try index.count() == 0 && index.find(["policy"], limit: 5).isEmpty, "all gone")

// Speed with many files
let big = root.appendingPathComponent("big"); try fm.createDirectory(at: big, withIntermediateDirectories: true)
for i in 0..<3000 { try "x".write(to: big.appendingPathComponent("file\(i).txt"), atomically: false, encoding: .utf8) }
try index.add(big)
let start = Date()
let many = try index.scan(images: false)
let words = "supplier order invoice delivery pallet warehouse customs freight payment contract quality price stock sample report".split(separator: " ")
func page(_ n: Int, _ p: Int) -> [String: Any] {
    var text = ""
    for k in 0..<220 { text += words[(k * 7 + n * 3 + p) % words.count] + " " }
    if n == 1234, p == 4 { text += "blue giraffe 5512" }
    return ["at": "page \(p + 1)", "text": text]
}
for (n, f) in many.enumerated() { try index.store(file: id(f), facts: "", parts: (0..<10).map { page(n, $0) }) }
let built = Date()
let one = try index.find(["supplier", "giraffe", "5512"], limit: 3)
check(one.first?["at"] as? String == "page 5", "one page in 30,000")
let found = Date()
_ = try index.scan(images: false)
print(String(format: "3,000 files, 30,000 pages: index %.1f s, find %.2f s, look for changes %.2f s", built.timeIntervalSince(start), found.timeIntervalSince(built), Date().timeIntervalSince(found)))
try? fm.removeItem(at: root)
print(failed == 0 ? "All folder search tests passed" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)
