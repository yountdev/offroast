import SwiftUI
import UIKit

nonisolated extension Rewind.Family {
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
        return Color(
            uiColor: UIColor { @Sendable in UIColor(hex: $0.userInterfaceStyle == .dark ? hex.dark : hex.light) })
    }
}

extension UIColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(
            red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// The receipt is always light paper, so its colors don't follow the appearance. They match `rewind-card.ts`.
nonisolated enum Paper {
    static let paper = UIColor(hex: 0xFFFDF8)
    static let ink = UIColor(hex: 0x14120F)
    static let muted = UIColor(hex: 0x56514A)
    static let line = UIColor(hex: 0xDEDCD7)
    static let sunken = UIColor(hex: 0xF2F1EE)
    static let pen = UIColor(hex: 0xBD4223)

    /// The mat behind the exported paper: the top note's family mixed into the sunken gray.
    static func mat(_ family: Rewind.Family?) -> UIColor {
        guard let bar = family?.barHex.light else { return sunken }
        let channel = { (shift: UInt32) -> CGFloat in
            (CGFloat(bar >> shift & 0xFF) * 0.24 + CGFloat(UInt32(0xF2F1EE) >> shift & 0xFF) * 0.76).rounded() / 255
        }
        return UIColor(red: channel(16), green: channel(8), blue: channel(0), alpha: 1)
    }
}

/// Zigzag top and bottom edges.
private nonisolated struct TornPaper: Shape {
    var tooth = CGSize(width: 14, height: 7)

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

/// The receipt on screen, with the sizes of the website's card at phone width.
struct ReceiptPaper: View {
    let receipt: Rewind.Receipt
    @ScaledMetric(relativeTo: .body) private var scale = 1.0

    /// Text grows with Dynamic Type only as far as the lines still fit the paper.
    private var unit: CGFloat { min(scale, 1.25) }

    private func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size * unit, weight: weight, design: .monospaced)
    }

    private var label: Font { mono(13.1) }
    private var text: Font { mono(14.4) }

    var body: some View {
        VStack(spacing: 0) {
            Image("Wordmark")
                .resizable()
                .scaledToFit()
                .frame(height: 20)
                .accessibilityLabel("Off Roast")
            caps("House lot \(receipt.year)", font: mono(18.4, .bold)).padding(.top, 12)
            Text(receipt.lead).font(label).padding(.top, 4)
            if let range = receipt.range {
                Text(range).font(label).foregroundStyle(Color(uiColor: Paper.muted)).padding(.top, 2)
            }

            rule
            if !receipt.lot.isEmpty {
                ForEach(receipt.lot, id: \.label) { line($0) }
                rule
            }
            if !receipt.notes.isEmpty {
                HStack {
                    caps("Top notes", font: label)
                    Spacer()
                    caps("Bags", font: label)
                }
                .foregroundStyle(Color(uiColor: Paper.muted))
                .padding(.bottom, 2)
                ForEach(receipt.notes) { note in
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(Color(uiColor: note.family.map { UIColor(hex: $0.barHex.light) } ?? Paper.line))
                            .frame(width: 10, height: 10)
                        Text(note.name).lineLimit(1)
                        Spacer(minLength: 16)
                        Text("\(note.bags)")
                    }
                    .font(text)
                    .padding(.vertical, 1)
                    .accessibilityElement(children: .combine)
                }
                rule
            }
            Grid(alignment: .leading, horizontalSpacing: 26, verticalSpacing: 3) {
                GridRow {
                    caps("Qty", font: label)
                    caps("Item", font: label)
                }
                .foregroundStyle(Color(uiColor: Paper.muted))
                ForEach(receipt.items, id: \.label) { item in
                    GridRow {
                        Text(item.value).gridColumnAlignment(.trailing)
                        Text(item.label)
                    }
                    .font(text)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !receipt.totals.isEmpty {
                rule
                ForEach(receipt.totals, id: \.label) { line($0) }
            }

            doubleRule.padding(.top, 12)
            HStack {
                Text("EST. CUPS (15g)").font(mono(13.1, .bold)).tracking(0.5)
                Spacer()
                Text(receipt.cups)
                    .font(mono(18.4, .bold))
                    .overlay {
                        PenCircle()
                            .stroke(Color(uiColor: Paper.pen), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                            .padding(.leading, -21)
                            .padding(.trailing, -13)
                            .padding(.vertical, -7)
                    }
                    .padding(.trailing, 6)
            }
            .padding(.vertical, 10)
            .accessibilityElement(children: .combine)
            doubleRule

            if !receipt.barcode.isEmpty {
                barcode
                    .frame(height: 44)
                    .padding(.top, 20)
                    .accessibilityElement()
                    .accessibilityLabel(receipt.barcodeLabel)
            }
            caps("Thank you", font: mono(14.4, .bold)).padding(.top, 12)
        }
        .foregroundStyle(Color(uiColor: Paper.ink))
        .padding(.horizontal, 16)
        .padding(.top, 28)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity)
        // The shadow is on the paper alone: over the whole receipt it takes long enough to stall the slide.
        .background {
            TornPaper()
                .fill(Color(uiColor: Paper.paper))
                .shadow(color: Color(uiColor: Paper.ink).opacity(0.45), radius: 0.5)
                .shadow(color: Color(uiColor: Paper.ink).opacity(0.08), radius: 1.5, y: 1)
        }
    }

    private func caps(_ value: String, font: Font) -> some View {
        Text(value.uppercased()).font(font).tracking(0.5)
    }

    private var rule: some View {
        DashedRule()
            .stroke(Color(uiColor: Paper.ink), style: StrokeStyle(lineWidth: 1.5, dash: [4.5, 3]))
            .frame(height: 1.5)
            .padding(.vertical, 12)
            .accessibilityHidden(true)
    }

    private var doubleRule: some View {
        VStack(spacing: 1) {
            Color(uiColor: Paper.ink).frame(height: 1)
            Color(uiColor: Paper.ink).frame(height: 1)
        }
        .accessibilityHidden(true)
    }

    private func line(_ line: Rewind.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 17) {
            caps(line.label, font: label).fixedSize()
            Spacer(minLength: 0)
            Text(line.value)
                .font(text)
                .multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 1)
        .accessibilityElement(children: .combine)
    }

    /// One bar per bag, widths following weight, with a wider gap between months.
    private var barcode: some View {
        Canvas { context, size in
            let gap = 1.0
            let groupGap = 6.0
            let bars = receipt.barcode.flatMap(\.self)
            let gaps = Double(bars.count - receipt.barcode.count) * gap + Double(receipt.barcode.count - 1) * groupGap
            let total = bars.reduce(0) { $0 + $1.weight }
            let scale = min(4, max(0, size.width - gaps) / total)
            var x = (size.width - (total * scale + gaps)) / 2
            for (index, group) in receipt.barcode.enumerated() {
                if index > 0 { x += groupGap - gap }
                for bar in group {
                    let width = max(0.5, bar.weight * scale)
                    context.fill(
                        Path(CGRect(x: x, y: 0, width: width, height: size.height)),
                        with: .color(Color(uiColor: Paper.ink)))
                    x += width + gap
                }
            }
        }
    }
}

/// The last card: the receipt, what the year paced out to, and ways to keep it. Laid out as on the website.
struct KeepsakeCard: View {
    @Environment(\.colorScheme) private var colorScheme
    let report: Rewind.Report
    let spend: Rewind.Spend?

    @State private var shared: URL?
    @State private var isSharing = false
    @State private var isSaving = false
    @State private var status = ""
    @State private var failure: String?
    @State private var successes = 0

    private var receipt: Rewind.Receipt {
        Rewind.receipt(for: report, spendCents: spend?.total)
    }

    var body: some View {
        RewindHeading(title: "Your \(report.year) in coffee, itemized")

        mat

        let pace = Rewind.pace(for: report, spend: spend)
        if !pace.isEmpty {
            VStack(spacing: 0) {
                Divider()
                ForEach(pace, id: \.label) { stat in
                    HStack(spacing: 16) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(stat.label).brandFont(.footnote)
                            Text(stat.note).brandFont(.caption2)
                        }
                        .foregroundStyle(Color.inkMuted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(stat.value)
                            .brandFont(.title, weight: .bold, monospacedDigits: true)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                    }
                    .padding(.vertical, 12)
                    .frame(minHeight: 76)
                    .accessibilityElement(children: .combine)
                    Divider()
                }
            }
        }

        VStack(alignment: .leading, spacing: 4) {
            let past = report.year < report.currentYear
            Text(past ? "That was \(String(report.year))" : "See you in \(String(report.year + 1))")
                .brandFont(.headline)
            Text(
                past
                    ? "Save the receipt or share it. Your \(String(report.year)) ledger is archived here whenever you want to look back."
                    : "Save the receipt or share it. Your next one starts with the first bag you log in January."
            )
            .brandFont(.subheadline)
            .foregroundStyle(Color.inkMuted)
        }

        buttons
    }

    private var mat: some View {
        ReceiptPaper(receipt: receipt)
            .frame(maxWidth: 328)
            .padding(12)
            .frame(maxWidth: .infinity)
            .background(matColor, in: .rect(cornerRadius: 6))
            .overlay {
                if colorScheme == .dark {
                    RoundedRectangle(cornerRadius: 6).strokeBorder(Color(uiColor: UIColor(hex: 0x34312C)))
                }
            }
            .environment(\.colorScheme, .light)
    }

    /// The top note's family mixed into the sunken gray. Plain sunken in the dark.
    private var matColor: Color {
        if colorScheme == .dark { return Color(uiColor: UIColor(hex: 0x23211E)) }
        let bar = receipt.notes.first?.family.map { UIColor(hex: $0.barHex.light) } ?? Paper.line
        return Color(uiColor: Paper.sunken).mix(with: Color(uiColor: bar), by: 0.24, in: .perceptual)
    }

    private var buttons: some View {
        VStack(spacing: 10) {
            Button {
                isSharing = true
            } label: {
                label(
                    shared == nil && failure == nil ? "Preparing image…" : "Share receipt", icon: "square.and.arrow.up"
                )
                .foregroundStyle(.onAccent)
            }
            .buttonStyle(.borderedProminent)
            .accentFillTint()
            .disabled(shared == nil)
            .sheet(isPresented: $isSharing) {
                if let shared {
                    ActivitySheet(items: [shared]) { completed in
                        if completed { succeed("Receipt shared.") }
                    }
                    .presentationDetents([.medium, .large])
                }
            }

            Button(action: save) {
                label(isSaving ? "Saving…" : "Save receipt", icon: "arrow.down.to.line")
            }
            .buttonStyle(.bordered)
            .disabled(shared == nil || isSaving)

            Button {
                UIPasteboard.general.string = Rewind.summary(for: report, spendCents: spend?.total)
                succeed("Summary copied to clipboard.")
            } label: {
                label("Copy summary", icon: "doc.on.doc")
            }
            .buttonStyle(.bordered)

            Text(status)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
                .frame(minHeight: 20)
                .task(id: successes) {
                    guard successes > 0, (try? await Task.sleep(for: .seconds(4))) != nil else { return }
                    status = ""
                }
            if let failure {
                SectionNote(error: failure)
            }
        }
        .buttonBorderShape(.capsule)
        .controlSize(.large)
        .sensoryFeedback(.success, trigger: successes)
        .task(id: receipt) {
            // Wait out the slide onto this card: changing the page during it cancels the animation.
            guard (try? await Task.sleep(for: .seconds(0.5))) != nil else { return }
            do {
                shared = try await RewindShareCard.write(receipt)
                failure = nil
            } catch {
                shared = nil
                failure = "Could not make the receipt image. Try Copy summary instead."
            }
        }
    }

    private func label(_ title: String, icon: String) -> some View {
        Label(title, systemImage: icon)
            .brandFont(.body, weight: .semibold)
            .frame(maxWidth: .infinity)
    }

    private func succeed(_ message: String) {
        failure = nil
        status = message
        successes += 1
        AccessibilityNotification.Announcement(message).post()
    }

    private func save() {
        guard let shared else { return }
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                try await PhotoSaver.save(shared)
                succeed("Saved off-roast-rewind-\(report.year).png to Photos.")
            } catch {
                failure = "Could not save to Photos. Allow adding photos in Settings, or use Share receipt."
            }
        }
    }
}
