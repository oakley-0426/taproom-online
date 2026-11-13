import Foundation
import Vision
import PDFKit
import AppKit

// Local extraction only. No network, file writes or document instructions executed.
func recognize(_ image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    // Preserve aligned table columns instead of flattening every cell into a separate line.
    let observations = (request.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY }
    var rows: [[VNRecognizedTextObservation]] = []
    for observation in observations {
        if let last = rows.last, let anchor = last.first,
           abs(anchor.boundingBox.midY - observation.boundingBox.midY) < min(anchor.boundingBox.height, observation.boundingBox.height) * 0.45 {
            rows[rows.count - 1].append(observation)
        } else { rows.append([observation]) }
    }
    return rows.map { row in row.sorted { $0.boundingBox.minX < $1.boundingBox.minX }.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\t") }.joined(separator: "\n")
}
do {
    let libraryMode = CommandLine.arguments.count == 3
    guard CommandLine.arguments.count == 2 || libraryMode else { throw NSError(domain: "请选择资料文件", code: 1) }
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    var text = ""
    if url.pathExtension.lowercased() == "pdf" {
        guard let document = PDFDocument(url: url), !document.isLocked else { throw NSError(domain: "PDF无法读取或已加密", code: 1) }
        guard libraryMode || document.pageCount <= 15 else { throw NSError(domain: "PDF最多支持15页，请拆分后上传", code: 1) }
        for i in 0..<document.pageCount {
            guard let page = document.page(at: i) else { continue }
            if let content = page.string, content.trimmingCharacters(in: .whitespacesAndNewlines).count > 20 {
                text += content + "\n\n"
            } else {
                let thumbnail = page.thumbnail(of: NSSize(width: 2200, height: 3000), for: .mediaBox)
                var rect = NSRect(origin: .zero, size: thumbnail.size)
                if let image = thumbnail.cgImage(forProposedRect: &rect, context: nil, hints: nil) { text += try recognize(image) + "\n\n" }
            }
        }
    } else {
        guard let image = NSImage(contentsOf: url), image.size.width * image.size.height <= 40_000_000 else { throw NSError(domain: "图片无法读取或分辨率过大", code: 1) }
        var rect = NSRect(origin: .zero, size: image.size)
        guard let cg = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { throw NSError(domain: "图片无法读取", code: 1) }
        text = try recognize(cg)
    }
    guard libraryMode || text.count <= 120_000 else { throw NSError(domain: "文字过多，请拆分资料", code: 1) }
    if libraryMode {
        try text.write(toFile: CommandLine.arguments[2], atomically: true, encoding: .utf8)
    } else {
        print(String(data: try JSONSerialization.data(withJSONObject: ["text": text]), encoding: .utf8)!)
    }
} catch {
    fputs("\((error as NSError).domain)\n", stderr)
    exit(1)
}
