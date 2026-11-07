import AppKit
import Foundation
import Vision

// Vision OCR helper:stdin 读一张 PNG,stdout 输出识别到的每一行文本。
// 用法:vision-ocr [--langs zh-Hans,en-US]

/// 输入无效或识别失败时向 stderr 报错并以 exit 2 退出。
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

var languages: [String] = []
let arguments = CommandLine.arguments
var index = 1
while index < arguments.count {
    if arguments[index] == "--langs", index + 1 < arguments.count {
        languages = arguments[index + 1]
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        index += 2
    } else {
        index += 1
    }
}
if languages.isEmpty {
    languages = ["zh-Hans", "en-US"]
}

let input = FileHandle.standardInput.readDataToEndOfFile()
guard !input.isEmpty, let image = NSImage(data: input) else {
    fail("vision-ocr: invalid or empty image data on stdin")
}

var proposedRect = CGRect(origin: .zero, size: image.size)
guard proposedRect.width > 0, proposedRect.height > 0,
      let cgImage = image.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil)
else {
    fail("vision-ocr: cannot decode image")
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true

// Revision3 在 macOS 13 起可用;部署目标是 macOS 11,低版本回退到 Revision2。
if #available(macOS 13.0, *) {
    request.revision = VNRecognizeTextRequestRevision3
} else {
    request.revision = VNRecognizeTextRequestRevision2
}

// macOS 12 起用请求实例查询语言表;macOS 11 只有已废弃的类方法。
let supported: [String]
if #available(macOS 12.0, *) {
    supported = (try? request.supportedRecognitionLanguages()) ?? []
} else {
    supported = (try? VNRecognizeTextRequest.supportedRecognitionLanguages(
        for: .accurate, revision: VNRecognizeTextRequestRevision2
    )) ?? []
}

let selected = languages.filter { supported.contains($0) }
if !selected.isEmpty {
    request.recognitionLanguages = selected
}

do {
    try VNImageRequestHandler(cgImage: cgImage, options: [:]).perform([request])
} catch {
    fail("vision-ocr: recognition failed: \(error)")
}

guard let observations = request.results else {
    fail("vision-ocr: recognition produced no results")
}
for observation in observations {
    if let candidate = observation.topCandidates(1).first {
        print(candidate.string)
    }
}
