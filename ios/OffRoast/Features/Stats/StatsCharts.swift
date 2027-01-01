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

extension RoastLevel {
    /// The website's roast scale (`--color-roast-*`), lightest to darkest.
    var chartColor: Color {
        switch self {
        case .ultralight: Color(light: 0xD4C3A9, dark: 0xF6E5CA)
        case .extralight: Color(light: 0xBCA17C, dark: 0xE2C59F)
        case .light: Color(light: 0xA58259, dark: 0xCDA87E)
        case .mediumLight: Color(light: 0x8D673E, dark: 0xB88F65)
        case .medium: Color(light: 0x754E2C, dark: 0xA27855)
        case .mediumDark: Color(light: 0x593820, dark: 0x88644B)
        case .dark: Color(light: 0x382215, dark: 0x6E4D38)
        }
    }
}
