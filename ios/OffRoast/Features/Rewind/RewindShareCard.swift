import OSLog
import Photos
import SwiftUI
import Synchronization
import UIKit

/// The website's receipt image, drawn the same way as `paintReceipt` in `src/lib/rewind-card.ts`:
/// a 1080 by 1920 story, at twice the size. Change the two together.
nonisolated enum RewindShareCard {
    private static let width = 1080.0
    private static let height = 1920.0
    private static let paperX = 120.0
    private static let paperWidth = width - paperX * 2
    private static let pad = 56.0
    private static let tooth = CGSize(width: 30, height: 15)
    private static let safeTop = 220.0
    private static let lineHeight = 46.0

    static func image(_ receipt: Rewind.Receipt) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        format.preferredRange = .standard
        let size = CGSize(width: width, height: height)
        // Measured first, so the paper can be painted behind its contents and a long receipt can shrink to fit.
        var layout = (bottom: 0.0, paper: 0.0)
        _ = UIGraphicsImageRenderer(size: size, format: format).image { context in
            layout = paint(receipt, in: context.cgContext, paperHeight: nil)
        }
        let fit = min(1, (height - safeTop - 120) / layout.bottom)
        let top = max(safeTop, ((height - layout.bottom * fit) / 2).rounded())
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            Paper.mat(receipt.notes.first?.family).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            context.cgContext.translateBy(x: width * (1 - fit) / 2, y: top)
            context.cgContext.scaleBy(x: fit, y: fit)
            _ = paint(receipt, in: context.cgContext, paperHeight: layout.paper)
        }
    }

    /// Moves on every `removeFiles()`, so a picture still being drawn then isn't left behind.
    private static let removals = Atomic<Int>(0)

    static func removeFiles() {
        removals.add(1, ordering: .sequentiallyConsistent)
        let folder = URL.temporaryDirectory
        let names: [String]
        do {
            names = try FileManager.default.contentsOfDirectory(atPath: folder.path())
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            return
        } catch {
            Log.app.error("Listing temporary Rewind files failed: \(error.localizedDescription, privacy: .private)")
            return
        }
        for name in names where name.hasPrefix("off-roast-rewind-") {
            do {
                try FileManager.default.removeItem(at: folder.appending(path: name))
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                // File already absent.
            } catch {
                Log.app.error("Removing Rewind share card failed: \(error.localizedDescription, privacy: .private)")
            }
        }
    }

    /// Draws off the main thread: at this size it would stall a swipe.
    @concurrent static func write(_ receipt: Rewind.Receipt) async throws -> URL {
        let before = removals.load(ordering: .sequentiallyConsistent)
        let image = image(receipt)
        let url = URL.temporaryDirectory.appending(path: "off-roast-rewind-\(receipt.year).png")
        guard let data = image.pngData() else { throw CocoaError(.fileWriteUnknown) }
        try data.write(to: url, options: .atomic)
        if removals.load(ordering: .sequentiallyConsistent) != before {
            do {
                try FileManager.default.removeItem(at: url)
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                // File already removed.
            } catch {
                Log.app.error(
                    "Removing cancelled Rewind share card failed: \(error.localizedDescription, privacy: .private)")
            }
            throw CancellationError()
        }
        return url
    }

    // MARK: Text

    private static func sans(_ size: CGFloat, _ weight: CGFloat) -> UIFont {
        // The variable font's weight axis, `wght`.
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: "Schibsted Grotesk",
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): [0x7767_6874: weight],
        ])
        return UIFont(descriptor: descriptor, size: size)
    }

    private static func mono(_ size: CGFloat, bold: Bool = false) -> UIFont {
        .monospacedSystemFont(ofSize: size, weight: bold ? .bold : .regular)
    }

    private static func attributes(_ font: UIFont, _ color: UIColor, tracking: CGFloat = 0) -> [NSAttributedString.Key:
        Any]
    {
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        if tracking != 0 { attributes[.kern] = tracking }
        return attributes
    }

    private static func measure(_ text: String, _ font: UIFont, tracking: CGFloat = 0) -> CGFloat {
        (text as NSString).size(withAttributes: attributes(font, Paper.ink, tracking: tracking)).width
    }

    /// Like canvas `fillText`: `y` is the baseline and `x` the left edge, center or right edge.
    private static func draw(
        _ text: String, x: CGFloat, y: CGFloat, font: UIFont, color: UIColor = Paper.ink,
        align: NSTextAlignment = .left, tracking: CGFloat = 0
    ) {
        let width = measure(text, font, tracking: tracking)
        let left = align == .center ? x - width / 2 : align == .right ? x - width : x
        (text as NSString).draw(
            at: CGPoint(x: left, y: y - font.ascender), withAttributes: attributes(font, color, tracking: tracking))
    }

    private static func fitted(_ text: String, _ font: UIFont, _ maxWidth: CGFloat, tracking: CGFloat = 0) -> String {
        guard measure(text, font, tracking: tracking) > maxWidth else { return text }
        var trimmed = text
        while trimmed.count > 1, measure("\(trimmed)…", font, tracking: tracking) > maxWidth { trimmed.removeLast() }
        return "\(trimmed)…"
    }

    private static func wrapped(_ text: String, _ font: UIFont, _ maxWidth: CGFloat) -> [String] {
        var lines: [String] = []
        var line = ""
        for word in text.split(separator: " ", omittingEmptySubsequences: false) {
            let next = line.isEmpty ? String(word) : "\(line) \(word)"
            if !line.isEmpty, measure(next, font) > maxWidth {
                lines.append(line)
                line = String(word)
            } else {
                line = next
            }
        }
        if !line.isEmpty { lines.append(line) }
        return lines.map { fitted($0, font, maxWidth) }
    }

    /// A label and a right-aligned value that wraps onto a second line. Returns how many extra lines it used.
    private static func receiptLine(_ line: Rewind.Line, x: CGFloat, y: CGFloat, width: CGFloat) -> Int {
        let label = line.label.uppercased()
        draw(label, x: x, y: y, font: mono(28))
        let room = width - measure(label, mono(28)) - 36
        let font = mono(34)
        let lines = measure(line.value, font) <= room ? [line.value] : Array(wrapped(line.value, font, room).prefix(2))
        for (index, value) in lines.enumerated() {
            draw(value, x: x + width, y: y + Double(index) * lineHeight, font: font, align: .right)
        }
        return lines.count - 1
    }

    // MARK: Shapes

    private static func paperPath(x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) -> UIBezierPath {
        let teeth = Int(width / tooth.width)
        let step = width / Double(teeth)
        let path = UIBezierPath()
        path.move(to: CGPoint(x: x, y: y + tooth.height))
        for index in 0..<teeth {
            path.addLine(to: CGPoint(x: x + step * Double(index) + step / 2, y: y))
            path.addLine(to: CGPoint(x: x + step * Double(index + 1), y: y + tooth.height))
        }
        path.addLine(to: CGPoint(x: x + width, y: y + height - tooth.height))
        for index in stride(from: teeth, to: 0, by: -1) {
            path.addLine(to: CGPoint(x: x + step * Double(index) - step / 2, y: y + height))
            path.addLine(to: CGPoint(x: x + step * Double(index - 1), y: y + height - tooth.height))
        }
        path.close()
        return path
    }

    private static func dashedRule(x: CGFloat, y: CGFloat, width: CGFloat) {
        let path = UIBezierPath()
        path.move(to: CGPoint(x: x, y: y))
        path.addLine(to: CGPoint(x: x + width, y: y))
        path.lineWidth = 3
        path.setLineDash([10, 8], count: 2, phase: 0)
        Paper.ink.setStroke()
        path.stroke()
    }

    private static func penCircle(x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) {
        func point(_ px: Double, _ py: Double) -> CGPoint {
            CGPoint(x: x + px / 280 * width, y: y + py / 98 * height)
        }
        let path = UIBezierPath()
        path.move(to: point(194, 10))
        path.addCurve(to: point(7, 54), controlPoint1: point(137, -3), controlPoint2: point(8, 11))
        path.addCurve(to: point(273, 44), controlPoint1: point(6, 100), controlPoint2: point(271, 108))
        path.addCurve(to: point(72, 19), controlPoint1: point(275, 5), controlPoint2: point(147, -1))
        path.lineWidth = 4
        path.lineCapStyle = .round
        Paper.pen.setStroke()
        path.stroke()
    }

    // MARK: Layout

    /// Draws the title, the receipt and the footer from the top. Returns the bottom edge and the paper's height.
    private static func paint(_ receipt: Rewind.Receipt, in context: CGContext, paperHeight: CGFloat?) -> (
        bottom: Double, paper: Double
    ) {
        let cx = width / 2
        let x = paperX + pad
        let w = paperWidth - pad * 2
        var y = 0.0

        let title = sans(92, 800)
        draw(
            fitted("Your \(receipt.year) in coffee", title, width - 100, tracking: -2), x: cx, y: y + 82, font: title,
            align: .center, tracking: -2)
        draw("itemized", x: cx, y: y + 82 + 76, font: mono(58, bold: true), align: .center)
        y += 82 + 76 + 52

        let paperTop = y
        if let paperHeight {
            Paper.paper.setFill()
            paperPath(x: paperX, y: paperTop, width: paperWidth, height: paperHeight).fill()
        }
        y += tooth.height + 36

        let markHeight = 42.0
        let markWidth = (markHeight * 4076 / 870).rounded()
        UIImage(named: "Wordmark")?.draw(in: CGRect(x: cx - markWidth / 2, y: y, width: markWidth, height: markHeight))
        y += markHeight

        draw("HOUSE LOT \(receipt.year)", x: cx, y: y + 58, font: mono(36, bold: true), align: .center)
        y += 58
        draw(fitted(receipt.lead, mono(30), w), x: cx, y: y + 42, font: mono(30), align: .center)
        y += 42
        if let range = receipt.range {
            draw(fitted(range, mono(30), w), x: cx, y: y + 38, font: mono(30), color: Paper.muted, align: .center)
            y += 38
        }

        func sectionRule() {
            y += 26
            dashedRule(x: x, y: y, width: w)
            y += 8
        }
        sectionRule()
        for line in receipt.lot {
            y += lineHeight
            y += Double(receiptLine(line, x: x, y: y, width: w)) * lineHeight
        }
        if !receipt.lot.isEmpty { sectionRule() }
        if !receipt.notes.isEmpty {
            y += lineHeight
            draw("TOP NOTES", x: x, y: y, font: mono(28), color: Paper.muted)
            draw("BAGS", x: x + w, y: y, font: mono(28), color: Paper.muted, align: .right)
            for note in receipt.notes {
                y += lineHeight
                (note.family.map { UIColor(hex: $0.barHex.light) } ?? Paper.line).setFill()
                UIRectFill(CGRect(x: x, y: y - 25, width: 26, height: 26))
                let count = String(note.bags)
                draw(count, x: x + w, y: y, font: mono(34), align: .right)
                draw(
                    fitted(note.name, mono(34), w - 40 - measure(count, mono(34)) - 36), x: x + 40, y: y, font: mono(34)
                )
            }
            sectionRule()
        }

        if !receipt.items.isEmpty {
            let quantityWidth = receipt.items.map { measure($0.value, mono(34)) }.reduce(measure("QTY", mono(34)), max)
            let gap = measure("   ", mono(34))
            y += lineHeight
            draw("QTY", x: x, y: y, font: mono(28), color: Paper.muted)
            draw("ITEM", x: x + quantityWidth + gap, y: y, font: mono(28), color: Paper.muted)
            for item in receipt.items {
                y += lineHeight
                draw(item.value, x: x + quantityWidth, y: y, font: mono(34), align: .right)
                draw(
                    fitted(item.label, mono(34), w - quantityWidth - gap), x: x + quantityWidth + gap, y: y,
                    font: mono(34))
            }
        }
        if !receipt.totals.isEmpty {
            if !receipt.items.isEmpty { sectionRule() }
            for line in receipt.totals {
                y += lineHeight
                y += Double(receiptLine(line, x: x, y: y, width: w)) * lineHeight
            }
        }

        func doubleRule(_ top: CGFloat) {
            Paper.ink.setFill()
            UIRectFill(CGRect(x: x, y: top, width: w, height: 3))
            UIRectFill(CGRect(x: x, y: top + 7, width: w, height: 3))
        }
        y += 30
        doubleRule(y)
        y += 66
        draw("EST. CUPS (15g)", x: x, y: y, font: mono(30, bold: true))
        draw(receipt.cups, x: x + w, y: y + 4, font: mono(50, bold: true), align: .right)
        let cupsWidth = measure(receipt.cups, mono(50, bold: true))
        penCircle(x: x + w - cupsWidth - 40, y: y - 52, width: cupsWidth + 62, height: 74)
        y += 30
        doubleRule(y)
        y += 10

        if !receipt.barcode.isEmpty {
            y += 32
            let barHeight = 78.0
            let barGap = 2.0
            let monthGap = 9.0
            let bars = receipt.barcode.flatMap(\.self)
            let gaps =
                Double(bars.count - receipt.barcode.count) * barGap + Double(receipt.barcode.count - 1) * monthGap
            let total = bars.reduce(0) { $0 + $1.weight }
            let unit = min(9, max(0, w - gaps) / total)
            var bx = x + (w - (total * unit + gaps)) / 2
            Paper.ink.setFill()
            for (index, group) in receipt.barcode.enumerated() {
                if index > 0 { bx += monthGap - barGap }
                for bar in group {
                    let barWidth = max(1, bar.weight * unit)
                    context.fill(CGRect(x: bx, y: y, width: barWidth, height: barHeight))
                    bx += barWidth + barGap
                }
            }
            y += barHeight
        }

        y += 52
        draw("THANK YOU", x: cx, y: y, font: mono(30, bold: true), align: .center)

        y += 34 + tooth.height
        let paper = y - paperTop
        y += 56
        draw("offroast.app", x: cx, y: y, font: sans(28, 500), color: Paper.muted, align: .center)
        return (y + 16, paper)
    }
}

/// The system share sheet, which unlike `ShareLink` says whether anything was shared.
struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    let onFinish: (Bool) -> Void

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, _ in onFinish(completed) }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// Adds an image to Photos, which only needs permission to add.
enum PhotoSaver {
    static func save(_ url: URL) async throws {
        try await PHPhotoLibrary.shared().performChanges { @Sendable in
            _ = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
        }
    }
}
