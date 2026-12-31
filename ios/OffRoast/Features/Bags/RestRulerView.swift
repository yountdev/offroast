import SwiftUI

/// The website's rest ruler: a track with the ready and peak windows, a marker for today, and a legend that names them.
struct RestRulerView: View {
    /// Room the page keeps clear beside the text for its info button.
    static let infoWidth = 44.0

    let ruler: RestRuler
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var trackHeight = 10.0
    @ScaledMetric(relativeTo: .caption) private var swatch = 10.0

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            bar
                .frame(height: trackHeight)
                .padding(.vertical, 4)
            legend
            VStack(alignment: .leading, spacing: 2) {
                Text(ruler.line)
                    .brandFont(.subheadline, weight: ruler.isUrgent ? .semibold : .regular)
                    .foregroundStyle(lineStyle)
                Text(ruler.source)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.trailing, Self.infoWidth)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ruler.label)
        .accessibilityValue("\(ruler.line). \(ruler.source)")
    }

    private var lineStyle: AnyShapeStyle {
        switch ruler.urgency {
        case .fading: AnyShapeStyle(Color.danger)
        case .peak: AnyShapeStyle(.tint)
        case nil: AnyShapeStyle(.primary)
        }
    }

    /// What each band means, in days rested (DESIGN.md's Days Wording Rule).
    private var legend: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 16))
        return layout {
            key(Color("RestReady"), text: Text("Ready day \(ruler.readyDay)"))
            key(
                Color("RestPeak"),
                text: ruler.peakStartDay == ruler.peakEndDay
                    ? Text("Peak day \(ruler.peakStartDay)")
                    : Text("Peak days \(ruler.peakStartDay)–\(ruler.peakEndDay)"))
        }
        .brandFont(.caption, monospacedDigits: true)
        .foregroundStyle(Color.inkMuted)
    }

    private func key(_ color: Color, text: Text) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 2)
                .fill(color)
                .frame(width: min(swatch, 18), height: min(swatch, 18))
            text
        }
    }

    private var bar: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let radius = trackHeight / 2
            ZStack(alignment: .leading) {
                Color("RestTrack")
                Rectangle()
                    .fill(Color("RestReady"))
                    .frame(width: max(0, (ruler.peakEnd - ruler.readyStart) * width))
                    .offset(x: ruler.readyStart * width)
                Rectangle()
                    .fill(Color("RestPeak"))
                    .frame(width: max(2, (ruler.peakEnd - ruler.peakStart) * width))
                    .offset(x: ruler.peakStart * width)
                if ruler.isFading {
                    Rectangle()
                        .fill(Color.danger.opacity(0.3))
                        .frame(width: max(0, (1 - ruler.peakEnd) * width))
                        .offset(x: ruler.peakEnd * width)
                }
            }
            .clipShape(.rect(cornerRadius: radius))
            .overlay {
                RoundedRectangle(cornerRadius: radius)
                    .strokeBorder(Color("RestBorder"), lineWidth: 1)
            }
            .overlay(alignment: .leading) {
                marker
                    .offset(x: min(width - markerWidth, max(0, ruler.now * width - markerWidth / 2)))
            }
        }
    }

    private var markerWidth: CGFloat { 4 }

    /// Today: a post taller than the track, ringed in the surface color so it reads on any band.
    private var marker: some View {
        Capsule()
            .fill(ruler.isPaused ? AnyShapeStyle(Color.surface) : AnyShapeStyle(Color.primary))
            .overlay {
                Capsule().strokeBorder(ruler.isPaused ? Color.inkMuted : Color.surface, lineWidth: 1)
            }
            .frame(width: markerWidth, height: trackHeight + 10)
    }
}

/// What the ruler's stages mean, in the words of the website's Rest Windows help.
struct RestWindowsInfo: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        stage("Resting", "Not ready yet. Most coffee needs time after roasting.")
                        stage("Ready", "Rested enough to open.")
                        stage("Peak", "Expected to taste best.")
                        stage("Fading", "Past peak, starting the day after it ends.")
                    } footer: {
                        SectionNote(
                            "These are rough estimates from roast level and roaster guidance, so a bag can taste great before Ready or after Peak. Days in the freezer don't count."
                        )
                    }
                    Section {
                        NavigationLink("More About Rest Windows") {
                            HelpPageView(page: .topic("rest-windows"))
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .inlineTitleSpacing()
            .navigationTitle("Rest Windows")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) { dismiss() }.tint(.primary)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func stage(_ name: LocalizedStringKey, _ meaning: LocalizedStringKey) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).brandFont(.body, weight: .semibold)
            Text(meaning)
                .brandFont(.subheadline)
                .foregroundStyle(Color.inkMuted)
        }
        .accessibilityElement(children: .combine)
    }
}
