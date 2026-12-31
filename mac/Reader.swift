import AppKit
import PDFKit
import Vision

/// Reads PDFs, older Word files and text inside pictures, all with macOS's own tools.
enum Reader {
    /// One entry per page. Pages that are only a scan go through the Mac's text reader.
    static func pdf(_ data: Data, progress: (String) -> Void) throws -> [[String: String]] {
        guard let document = PDFDocument(data: data) else { throw Problem("This PDF is damaged.") }
        guard !document.isLocked else { throw Problem("This PDF has a password. Save a copy without it, then add that.") }
        var pages: [[String: String]] = []
        for index in 0..<document.pageCount {
            autoreleasepool {
                guard let page = document.page(at: index) else { return }
                var text = page.string ?? ""
                if text.filter({ !$0.isWhitespace }).count < 25 {
                    progress("Reading scan, page \(index + 1) of \(document.pageCount)")
                    let box = page.bounds(for: .cropBox)
                    let scale = 2200 / max(box.width, box.height, 1)
                    let image = page.thumbnail(of: NSSize(width: box.width * scale, height: box.height * scale), for: .cropBox)
                    if let picture = image.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                        let seen = words(in: picture)
                        if seen.count > text.count { text = seen }
                    }
                }
                pages.append(["at": "page \(index + 1)", "text": text])
            }
        }
        return pages
    }

    static func document(_ data: Data, kind: String) throws -> [[String: String]] {
        let types: [String: NSAttributedString.DocumentType] = ["doc": .docFormat, "rtf": .rtf, "odt": .openDocument]
        guard let type = types[kind] else { throw Problem("Homebody can't read this type of file.") }
        guard let text = try? NSAttributedString(data: data, options: [.documentType: type], documentAttributes: nil) else { throw Problem("This file is damaged or password protected.") }
        return [["at": "", "text": text.string]]
    }

    static func words(inImage data: Data) -> String {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return "" }
        return words(in: image)
    }

    private static func words(in image: CGImage) -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.automaticallyDetectsLanguage = true
        try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }
}
