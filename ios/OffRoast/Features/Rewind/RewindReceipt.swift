import SwiftUI
import UIKit

extension Rewind.Family {
    /// The website's `--tone-bar` for the family, light and dark.
    var barHex: (light: UInt32, dark: UInt32) {
        switch self {
        case .pink: (0xC94FA6, 0xD968BB)
        case .red: (0xD6453D, 0xE46057)
        case .yellow: (0xE36A25, 0xEA8048)
        case .stone: (0xC97512, 0xF0AB52)
        case .tropical: (0xA88500, 0xE0BA34)
        case .greenFruit: (0x759624, 0x98BC40)
        case .green: (0x3C9A62, 0x52B378)
        case .purple: (0x8B60CC, 0x9F78DB)
        case .brown: (0x8F5C3E, 0xA97657)
        case .sweet: (0x7D8A96, 0xB0BCC8)
        }
    }

    var barColor: Color {
        let hex = barHex
        return Color(uiColor: UIColor { @Sendable in UIColor(hex: $0.userInterfaceStyle == .dark ? hex.dark : hex.light) })
    }
}

private extension UIColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// The receipt is always light paper, so its colors don't follow the appearance.
private enum Paper {
    static let paper = Color(uiColor: UIColor(hex: 0xFFFDF8))
    static let ink = Color(uiColor: UIColor(hex: 0x14120F))
    static let muted = Color(uiColor: UIColor(hex: 0x56514A))
    static let line = Color(uiColor: UIColor(hex: 0xDEDCD7))
    static let pen = Color(uiColor: UIColor(hex: 0xBD4223))

    /// The mat behind the paper: the top note's family mixed into the sunken gray.
    static func mat(_ family: Rewind.Family?) -> Color {
        guard let bar = family?.barHex.light else { return Color(uiColor: UIColor(hex: 0xF2F1EE)) }
        let channel = { (shift: UInt32) -> CGFloat in
            (CGFloat(bar >> shift & 0xFF) * 0.24 + CGFloat(UInt32(0xF2F1EE) >> shift & 0xFF) * 0.76) / 255
        }
        return Color(uiColor: UIColor(red: channel(16), green: channel(8), blue: channel(0), alpha: 1))
    }
}

private nonisolated struct TornPaper: Shape {
    let tooth: CGSize

    func path(in rect: CGRect) -> Path {
        let count = max(1, Int(rect.width / tooth.width))
        let step = rect.width / Double(count)
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY + tooth.height))
        for index in 0..<count {
            path.addLine(to: CGPoint(x: rect.minX + step * (Double(index) + 0.5), y: rect.minY))
            path.addLine(to: CGPoint(x: rect.minX + step * Double(index + 1), y: rect.minY + tooth.height))
        }
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - tooth.height))
        for index in stride(from: count, to: 0, by: -1) {
            path.addLine(to: CGPoint(x: rect.minX + step * (Double(index) - 0.5), y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.minX + step * Double(index - 1), y: rect.maxY - tooth.height))
        }
        path.closeSubpath()
        return path
    }
}

private nonisolated struct DashedRule: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return path
    }
}

private nonisolated struct PenCircle: Shape {
    func path(in rect: CGRect) -> Path {
        func point(_ x: Double, _ y: Double) -> CGPoint {
            CGPoint(x: rect.minX + x / 280 * rect.width, y: rect.minY + y / 98 * rect.height)
        }
        var path = Path()
        path.move(to: point(194, 10))
        path.addCurve(to: point(7, 54), control1: point(137, -3), control2: point(8, 11))
        path.addCurve(to: point(273, 44), control1: point(6, 100), control2: point(271, 108))
        path.addCurve(to: point(72, 19), control1: point(275, 5), control2: point(147, -1))
        return path
    }
}

/// The receipt, measured in the website's card pixels times `unit`.
struct ReceiptPaper: View {
    let receipt: Rewind.Receipt
    let unit: CGFloat

    private func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size * unit, weight: weight, design: .monospaced)
    }

    var body: some View {
        VStack(spacing: 0) {
            Image("Wordmark")
                .resizable()
                .scaledToFit()
                .frame(height: 42 * unit)
                .accessibilityLabel("Off Roast")
            Text(verbatim: "HOUSE LOT \(receipt.year)").font(mono(36, .bold)).padding(.top, 20 * unit)
            Text(receipt.lead).font(mono(30)).padding(.top, 6 * unit)
            if let range = receipt.range {
                Text(range).font(mono(30)).foregroundStyle(Paper.muted)
            }

            rule
            if !receipt.lot.isEmpty {
                ForEach(receipt.lot, id: \.label) { line($0) }
                rule
            }
            if !receipt.notes.isEmpty {
                columns("TOP NOTES", "BAGS")
                ForEach(receipt.notes) { note in
                    HStack(spacing: 14 * unit) {
                        Rectangle()
                            .fill(note.family.map { Color(uiColor: UIColor(hex: $0.barHex.light)) } ?? Paper.line)
                            .frame(width: 26 * unit, height: 26 * unit)
                        Text(note.name).lineLimit(1)
                        Spacer()
                        Text("\(note.bags)")
                    }
                    .font(mono(34))
                    .padding(.top, 6 * unit)
                }
                rule
            }
            Grid(alignment: .leading, horizontalSpacing: 60 * unit, verticalSpacing: 6 * unit) {
                GridRow {
                    Text("QTY")
                    Text("ITEM")
                }
                .font(mono(28))
                .foregroundStyle(Paper.muted)
                ForEach(receipt.items, id: \.label) { item in
                    GridRow {
                        Text(item.value).gridColumnAlignment(.trailing)
                        Text(item.label)
                    }
                    .font(mono(34))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !receipt.totals.isEmpty {
                rule
                ForEach(receipt.totals, id: \.label) { line($0) }
            }

            doubleRule.padding(.top, 30 * unit)
            HStack {
                Text("EST. CUPS (15g)").font(mono(30, .bold))
                Spacer()
                Text(receipt.cups)
                    .font(mono(50, .bold))
                    .overlay {
                        PenCircle()
                            .stroke(Paper.pen, style: StrokeStyle(lineWidth: 4 * unit, lineCap: .round))
                            .padding(.horizontal, -32 * unit)
                            .padding(.vertical, -8 * unit)
                    }
                    .padding(.trailing, 22 * unit)
            }
            .padding(.vertical, 22 * unit)
            doubleRule

            if !receipt.barcode.isEmpty {
                barcode
                    .frame(height: 78 * unit)
                    .padding(.top, 32 * unit)
                    .accessibilityElement()
                    .accessibilityLabel(receipt.barcodeLabel)
            }
            Text("THANK YOU").font(mono(30, .bold)).padding(.top, 34 * unit)
        }
        .foregroundStyle(Paper.ink)
        .padding(.horizontal, 56 * unit)
        .padding(.top, 51 * unit)
        .padding(.bottom, 49 * unit)
        .frame(maxWidth: .infinity)
        .background(Paper.paper, in: TornPaper(tooth: CGSize(width: 30 * unit, height: 15 * unit)))
    }

    private var rule: some View {
        DashedRule()
            .stroke(Paper.ink, style: StrokeStyle(lineWidth: 3 * unit, dash: [10 * unit, 8 * unit]))
            .frame(height: 3 * unit)
            .padding(.top, 26 * unit)
            .padding(.bottom, 14 * unit)
            .accessibilityHidden(true)
    }

    private var doubleRule: some View {
        VStack(spacing: 4 * unit) {
            Paper.ink.frame(height: 3 * unit)
            Paper.ink.frame(height: 3 * unit)
        }
        .accessibilityHidden(true)
    }

    private func line(_ line: Rewind.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 36 * unit) {
            Text(line.label.uppercased()).font(mono(28))
            Spacer(minLength: 0)
            Text(line.value)
                .font(mono(34))
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
        }
        .padding(.top, 6 * unit)
        .accessibilityElement(children: .combine)
    }

    private func columns(_ leading: String, _ trailing: String) -> some View {
        HStack {
            Text(leading)
            Spacer()
            Text(trailing)
        }
        .font(mono(28))
        .foregroundStyle(Paper.muted)
    }

    /// One bar per bag, widths following weight, with a wider gap between months.
    private var barcode: some View {
        Canvas { context, size in
            let gap = 2 * unit, groupGap = 9 * unit
            let bars = receipt.barcode.flatMap(\.self)
            let gaps = Double(bars.count - receipt.barcode.count) * gap + Double(receipt.barcode.count - 1) * groupGap
            let total = bars.reduce(0) { $0 + $1.weight }
            let scale = min(9 * unit, max(0, size.width - gaps) / total)
            var x = (size.width - (total * scale + gaps)) / 2
            for (index, group) in receipt.barcode.enumerated() {
                if index > 0 { x += groupGap - gap }
                for bar in group {
                    let width = max(unit, bar.weight * scale)
                    context.fill(Path(CGRect(x: x, y: 0, width: width, height: size.height)), with: .color(Paper.ink))
                    x += width + gap
                }
            }
        }
    }
}

/// The 1080 by 1920 story image the website exports, at twice the size.
enum RewindShareCard {
    private static let size = CGSize(width: 1080, height: 1920)
    private static let safeTop = 220.0

    static func write(_ receipt: Rewind.Receipt) throws -> (url: URL, image: UIImage) {
        let content = VStack(spacing: 0) {
            Text(verbatim: "Your \(receipt.year) in coffee")
                .font(.custom("SchibstedGrotesk-Regular", fixedSize: 92).weight(.heavy))
                .tracking(-2)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            Text("itemized").font(.system(size: 58, weight: .bold, design: .monospaced))
            ReceiptPaper(receipt: receipt, unit: 1)
                .padding(.horizontal, 120)
                .padding(.top, 36)
            Text("offroast.app")
                .font(.custom("SchibstedGrotesk-Regular", fixedSize: 28).weight(.medium))
                .foregroundStyle(Paper.muted)
                .padding(.top, 28)
        }
        .foregroundStyle(Paper.ink)
        .frame(width: size.width)
        .fixedSize(horizontal: false, vertical: true)
        .environment(\.colorScheme, .light)

        let renderer = ImageRenderer(content: content)
        renderer.scale = 2
        guard let drawn = renderer.uiImage else { throw CocoaError(.fileWriteUnknown) }
        // A tall receipt shrinks to stay clear of the story's edges.
        let fit = min(1, (size.height - safeTop - 120) / drawn.size.height)
        let width = drawn.size.width * fit, height = drawn.size.height * fit
        let top = max(safeTop, (size.height - height) / 2)

        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor(Paper.mat(receipt.notes.first?.family)).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            drawn.draw(in: CGRect(x: (size.width - width) / 2, y: top, width: width, height: height))
        }
        let url = URL.temporaryDirectory.appending(path: "off-roast-rewind-\(receipt.year).png")
        guard let data = image.pngData() else { throw CocoaError(.fileWriteUnknown) }
        try data.write(to: url, options: .atomic)
        return (url, image)
    }
}

struct KeepsakeCard: View {
    @ScaledMetric(relativeTo: .body) private var unit = 0.4
    let report: Rewind.Report
    let spend: Rewind.Spend?

    @State private var shared: (url: URL, image: UIImage)?
    @State private var failed = false
    @State private var copied = false

    private var receipt: Rewind.Receipt {
        Rewind.receipt(for: report, spendCents: spend?.total)
    }

    var body: some View {
        RewindHeading(title: "Your \(report.year) in coffee, itemized")

        ReceiptPaper(receipt: receipt, unit: min(unit, 0.6))
            .padding(12)
            .background(Paper.mat(receipt.notes.first?.family), in: .rect(cornerRadius: 8))
            .environment(\.colorScheme, .light)

        ForEach(Rewind.pace(for: report, spend: spend), id: \.label) { stat in
            VStack(spacing: 12) {
                Divider()
                RewindFigure(label: stat.label, value: stat.value, note: stat.note, style: .title2)
            }
        }

        VStack(alignment: .leading, spacing: 4) {
            let past = report.year < report.currentYear
            Text(past ? "That was \(String(report.year))" : "See you in \(String(report.year + 1))")
                .brandFont(.headline)
            Text(past
                ? "Save the receipt or share it. Your \(String(report.year)) ledger is archived here whenever you want to look back."
                : "Save the receipt or share it. Your next one starts with the first bag you log in January.")
                .brandFont(.subheadline)
                .foregroundStyle(Color.inkMuted)
        }

        VStack(spacing: 10) {
            share
            Button {
                UIPasteboard.general.string = Rewind.summary(for: report, spendCents: spend?.total)
                copied = true
                AccessibilityNotification.Announcement("Summary copied to clipboard.").post()
            } label: {
                Text("Copy summary")
                    .brandFont(.body, weight: .medium)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            if copied {
                Text("Summary copied to clipboard.")
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
                    .task {
                        guard (try? await Task.sleep(for: .seconds(4))) != nil else { return }
                        copied = false
                    }
            }
            if failed {
                SectionNote(error: "Could not make the receipt image. Try Copy summary instead.")
            }
        }
        .buttonBorderShape(.capsule)
        .controlSize(.large)
        .task(id: receipt) {
            do {
                shared = try RewindShareCard.write(receipt)
                failed = false
            } catch {
                shared = nil
                failed = true
            }
        }
    }

    @ViewBuilder private var share: some View {
        if let shared {
            ShareLink(item: shared.url, preview: SharePreview("Off Roast Rewind \(String(report.year))", image: Image(uiImage: shared.image))) {
                shareLabel("Share receipt")
            }
            .buttonStyle(.borderedProminent)
            .accentFillTint()
        } else {
            Button {} label: { shareLabel(failed ? "Share receipt" : "Preparing image…") }
                .buttonStyle(.borderedProminent)
                .disabled(true)
        }
    }

    private func shareLabel(_ title: LocalizedStringResource) -> some View {
        Label { Text(title) } icon: { Image(systemName: "square.and.arrow.up") }
            .brandFont(.body, weight: .semibold)
            .foregroundStyle(.onAccent)
            .frame(maxWidth: .infinity)
    }
}
