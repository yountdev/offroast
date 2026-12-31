import Charts
import SwiftUI

struct ChartSlice: Identifiable {
    let id: String
    let label: String
    let count: Int
    let color: Color
    /// Nil for a slice that stands for several items.
    var filter: BagFilter?
}

/// A donut with its total in the middle. The legend rows under it carry the values.
struct StatsDonut: View {
    let slices: [ChartSlice]
    let center: Int
    let unit: LocalizedStringResource
    @ScaledMetric(relativeTo: .title2) private var size = 160.0

    var body: some View {
        Chart(slices) { slice in
            SectorMark(angle: .value("Bags", slice.count), innerRadius: .ratio(0.66), angularInset: 1)
                .foregroundStyle(slice.color)
                .cornerRadius(2)
        }
        .chartLegend(.hidden)
        .frame(width: min(size, 240), height: min(size, 240))
        .overlay {
            VStack(spacing: 0) {
                Text(center, format: .number)
                    .brandFont(.title2, weight: .bold, monospacedDigits: true)
                Text(unit)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .accessibilityHidden(true)
    }
}

/// One horizontal bar, stacked when there is more than one part, on a scale shared with its neighbors.
struct StatsBar: View {
    let parts: [(count: Int, color: Color)]
    let max: Int
    var height = 8.0

    var body: some View {
        Chart(parts.indices, id: \.self) { index in
            BarMark(x: .value("Bags", parts[index].count), y: .value("Bar", ""), height: .fixed(height))
                .foregroundStyle(parts[index].color)
                .cornerRadius(2)
        }
        .chartXScale(domain: 0...Swift.max(1, max))
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartLegend(.hidden)
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

extension Color {
    /// A light and dark pair of the website's hex colors.
    nonisolated static func web(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(
            uiColor: UIColor { @Sendable traits in
                let hex = traits.userInterfaceStyle == .dark ? dark : light
                return UIColor(
                    red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
                    blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
            })
    }
}

extension RoastLevel {
    /// The website's roast scale (`--color-roast-*`), lightest to darkest.
    var chartColor: Color {
        switch self {
        case .ultralight: .web(0xD4C3A9, 0xF6E5CA)
        case .extralight: .web(0xBCA17C, 0xE2C59F)
        case .light: .web(0xA58259, 0xCDA87E)
        case .mediumLight: .web(0x8D673E, 0xB88F65)
        case .medium: .web(0x754E2C, 0xA27855)
        case .mediumDark: .web(0x593820, 0x88644B)
        case .dark: .web(0x382215, 0x6E4D38)
        }
    }
}

extension NoteFamily {
    /// The website's bar color for the family (`--tone-bar`).
    var barColor: Color {
        switch self {
        case .pink: .web(0xC94FA6, 0xD968BB)
        case .red: .web(0xD6453D, 0xE46057)
        case .yellow: .web(0xE36A25, 0xEA8048)
        case .stone: .web(0xC97512, 0xF0AB52)
        case .tropical: .web(0xA88500, 0xE0BA34)
        case .greenFruit: .web(0x759624, 0x98BC40)
        case .green: .web(0x3C9A62, 0x52B378)
        case .purple: .web(0x8B60CC, 0x9F78DB)
        case .brown: .web(0x8F5C3E, 0xA97657)
        case .sweet: .web(0x7D8A96, 0xB0BCC8)
        }
    }
}
