import SwiftUI

/// The website's Stats page, section by section. Spending is left to price tracking.
struct StatsSections: View {
    nonisolated enum Anchor: Hashable { case roasters, coffees, flavors }

    @Environment(BagStore.self) private var store
    @Environment(\.accent) private var accent
    @Environment(\.dynamicTypeSize) private var typeSize
    let stats: BagStats
    @Binding var route: StatsRoute?

    @AppStorage("statsBars.state") private var stateBars = false
    @AppStorage("statsBars.roast") private var roastBars = false
    @AppStorage("statsBars.origins") private var originBars = false
    @AppStorage("statsBars.processes") private var processBars = false
    @State private var expanded: Set<String> = []
    @ScaledMetric(relativeTo: .subheadline) private var nameColumn = 124.0

    private static let limit = 8
    private static let states: [BagState] = [.sealed, .open, .frozen, .empty]

    var body: some View {
        Group {
            opening
            bagsOnHand
            if store.stats?.settings.showRoastLevel ?? true { roastLevel }
            roasters
            coffees
            flavors
        }
        .warmRows()
    }

    @ViewBuilder private var opening: some View {
        if stats.restAtOpening != nil || stats.daysToFinish != nil {
            Section(titled: "Opening and Finishing") {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                    : AnyLayout(HStackLayout(alignment: .top, spacing: 16))
                layout {
                    if let rest = stats.restAtOpening { spread("Rest at Opening", rest) }
                    if let finish = stats.daysToFinish { spread("Days to Finish", finish) }
                }
                .padding(.vertical, 4)
            }
        }
    }

    private func spread(_ title: LocalizedStringResource, _ spread: BagStats.Spread) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
            Text(BagStatus.days(spread.median))
                .brandFont(.title2, weight: .bold, monospacedDigits: true)
            Text("Average \(BagStatus.days(spread.average)), \(Self.bagCount(spread.count))")
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var bagsOnHand: some View {
        let slices = [BagState.sealed, .open, .frozen].compactMap { state in
            stats.stateCounts[state].map {
                ChartSlice(id: state.rawValue, label: state.title, count: $0, color: state.color, filter: .state(state))
            }
        }
        let empty = stats.stateCounts[.empty, default: 0]
        return donutSection(
            "Bags on Hand", slices: slices, unit: "on hand", showsBars: $stateBars,
            empty: "Nothing on hand right now.",
            note: empty == 0 ? nil : empty == 1 ? "Not counting 1 finished bag." : "Not counting \(empty) finished bags.")
    }

    private var roastLevel: some View {
        let slices = RoastLevel.allCases.compactMap { level in
            stats.roastLevelCounts[level].map {
                ChartSlice(id: level.rawValue, label: level.title, count: $0, color: level.chartColor, filter: .level(level))
            }
        }
        let unleveled = stats.unleveledCount
        return donutSection(
            "Roast Level", slices: slices, unit: slices.reduce(0) { $0 + $1.count } == 1 ? "bag" : "bags", showsBars: $roastBars,
            empty: "No roast levels set yet.",
            note: unleveled == 0 ? nil : unleveled == 1 ? "1 bag without a level." : "\(unleveled) bags without a level.")
    }

    private func donutSection(
        _ title: LocalizedStringResource, slices: [ChartSlice], unit: LocalizedStringResource, showsBars: Binding<Bool>,
        empty: LocalizedStringResource, note: LocalizedStringResource?
    ) -> some View {
        Section {
            if slices.isEmpty {
                Text(empty)
                    .brandFont(.body)
                    .foregroundStyle(Color.inkMuted)
            } else {
                let total = slices.reduce(0) { $0 + $1.count }
                if showsBars.wrappedValue {
                    let max = slices.map(\.count).max() ?? 1
                    ForEach(slices) { slice in
                        link(slice.filter, title: slice.label) {
                            barRow(slice.label, count: slice.count, max: max, color: slice.color)
                        }
                    }
                } else {
                    StatsDonut(slices: slices, center: total, unit: unit)
                    ForEach(slices) { slice in
                        link(slice.filter, title: slice.label) { legendRow(slice, of: total) }
                    }
                }
            }
        } header: {
            chartHeader(Text(title), showsBars: slices.isEmpty ? nil : showsBars)
        } footer: {
            if let note { SectionNote(note) }
        }
    }

    @ViewBuilder private var roasters: some View {
        let threshold = store.stats?.settings.otherThreshold ?? 2
        let shown = stats.roasters.filter { $0.total > threshold }
        let hidden = stats.roasters.filter { $0.total <= threshold }
        let max = stats.roasters.first?.total ?? 1
        let isExpanded = expanded.contains("roasters")
        Section(titled: "Roasters", count: stats.roasters.count { $0.roasterID != nil }) {
            legend
                .id(Anchor.roasters)
            ForEach(isExpanded ? shown + hidden : shown) { roaster in
                link(roaster.roasterID.map { .roaster($0) }, title: roaster.name) { roasterRow(roaster, max: max) }
            }
            if !hidden.isEmpty {
                let bags = hidden.reduce(0) { $0 + $1.total }
                let what = hidden.count == 1 ? String(localized: "1 More Roaster") : String(localized: "\(hidden.count) More Roasters")
                let size = Self.bagCount(bags)
                disclosure("roasters", show: "Show \(what) (\(size))", hide: "Hide \(what) (\(size))")
            }
        }
    }

    private var legend: some View {
        FlowLayout(spacing: 12) {
            ForEach(Self.states, id: \.self) { state in
                HStack(spacing: 5) {
                    swatch(state.color)
                    Text(state.title)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityHidden(true)
    }

    private func roasterRow(_ roaster: BagStats.Roaster, max: Int) -> some View {
        let present = Self.states.filter { roaster.counts[$0, default: 0] > 0 }
        let breakdown = present.map { "\(roaster.counts[$0, default: 0]) \($0.title.lowercased())" }.joined(separator: ", ")
        return barLine(roaster.name, count: roaster.total, parts: present.map { (roaster.counts[$0, default: 0], $0.color) }, max: max)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(roaster.name): \(Self.bagCount(roaster.total)) (\(breakdown))")
    }

    @ViewBuilder private var coffees: some View {
        rankedSection(
            "Origins", items: stats.origins, one: "origin", many: "origins", showsBars: $originBars,
            anchor: .coffees)
        rankedSection(
            "Processes", items: stats.processes, one: "process", many: "processes", showsBars: $processBars,
            bagTotal: stats.processingBagCount, note: "A bag with two processes counts in both.")
        rankedSection("Varieties", items: stats.varieties, one: "variety", many: "varieties")
    }

    /// A list of names with their bags, the top ones first. With `showsBars` it can also be a donut of the top five.
    private func rankedSection(
        _ title: LocalizedStringResource, items: [BagStats.Item], one: String, many: String,
        showsBars: Binding<Bool>? = nil, bagTotal: Int? = nil, note: LocalizedStringResource? = nil, anchor: Anchor? = nil
    ) -> some View {
        let key = String(localized: title)
        let max = items.first?.bags ?? 1
        let isDonut = showsBars?.wrappedValue == false && !items.isEmpty
        // Jumps scroll to the section's first row.
        let first = anchor.map(AnyHashable.init) ?? AnyHashable(key)
        return Section {
            if items.isEmpty {
                Text("No data yet.")
                    .brandFont(.body)
                    .foregroundStyle(Color.inkMuted)
                    .id(first)
            } else if isDonut {
                let slices = rankSlices(items, one: one, many: many)
                let total = bagTotal ?? slices.reduce(0) { $0 + $1.count }
                StatsDonut(slices: slices, center: total, unit: total == 1 ? "bag" : "bags")
                    .id(first)
                ForEach(slices) { slice in
                    if let filter = slice.filter {
                        link(filter, title: slice.label) { legendRow(slice, of: total) }
                    } else {
                        Button { showsBars?.wrappedValue = true } label: { legendRow(slice, of: total) }
                            .tint(.primary)
                            .accessibilityHint("Shows every one as bars")
                    }
                }
            } else {
                ForEach(expanded.contains(key) ? items : Array(items.prefix(Self.limit))) { item in
                    link(item.filter, title: item.label) {
                        barRow(item.label, count: item.bags, max: max, color: Color(uiColor: .systemGray2))
                    }
                    .id(item.id == items.first?.id ? first : AnyHashable(item.id))
                }
                if items.count > Self.limit {
                    let more = items.count - Self.limit
                    disclosure(key, show: "Show \(more) More", hide: "Hide \(more) More")
                }
            }
        } header: {
            chartHeader(Text(title), count: items.count, showsBars: items.isEmpty ? nil : showsBars)
        } footer: {
            if let note, !items.isEmpty { SectionNote(note) }
        }
    }

    /// The top five and the rest as one slice. Six items fit as they are.
    private func rankSlices(_ items: [BagStats.Item], one: String, many: String) -> [ChartSlice] {
        let top = items.prefix(items.count > 6 ? 5 : 6)
        let fade = Color.web(0xFFFFFF, 0x5C554E)
        let strength = [1, 0.82, 0.66, 0.52, 0.4]
        let other = Color(uiColor: .systemGray4)
        var slices = top.enumerated().map { index, item in
            ChartSlice(
                id: item.label + "\(index)", label: item.label, count: item.bags,
                color: index < strength.count ? accent.tint.mix(with: fade, by: 1 - strength[index]) : other, filter: item.filter)
        }
        let rest = items.dropFirst(top.count)
        if !rest.isEmpty {
            slices.append(ChartSlice(
                id: "other", label: String(localized: "\(rest.count) other \(rest.count == 1 ? one : many)"),
                count: rest.reduce(0) { $0 + $1.bags }, color: other))
        }
        return slices
    }

    @ViewBuilder private var flavors: some View {
        if stats.noteCount > 0 {
            let max = stats.families.map(\.bags).max() ?? 1
            Section {
                ForEach(stats.families) { family in
                    let name = String(localized: family.family.title)
                    let key = family.family.rawValue
                    familyRow(name, key: key) {
                        barLine(name, count: family.bags, parts: [(family.bags, family.family.barColor)], max: max)
                    }
                    .id(family.id == stats.families.first?.id ? AnyHashable(Anchor.flavors) : AnyHashable(family.id))
                    if expanded.contains(key) {
                        noteCloud(family.notes, family: family.family) {
                            Button("Show Bags") { route = .bags(.family(family.family), title: name) }
                        }
                    }
                }
                if !stats.unassignedNotes.isEmpty {
                    familyRow(String(localized: "Unassigned"), key: "unassigned") {
                        Text("Unassigned")
                            .brandFont(.subheadline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .id(stats.families.isEmpty ? AnyHashable(Anchor.flavors) : AnyHashable("unassigned"))
                    if expanded.contains("unassigned") {
                        noteCloud(stats.unassignedNotes, family: nil) {
                            Button("Assign in Settings") { route = .noteSettings }
                        }
                    }
                }
            } header: {
                SectionTitle(Text("Flavors"), count: stats.noteCount)
            } footer: {
                SectionNote("Bags with at least one note in each family. Tap one to see its notes.")
            }
        }
    }

    private func familyRow(_ name: String, key: String, @ViewBuilder label: () -> some View) -> some View {
        let isOpen = expanded.contains(key)
        return Button {
            withAnimation {
                if expanded.remove(key) == nil { expanded.insert(key) }
            }
        } label: {
            HStack(spacing: 8) {
                label()
                Image(systemName: isOpen ? "chevron.up" : "chevron.down")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .frame(width: 14)
                    .accessibilityHidden(true)
            }
        }
        .tint(.primary)
        .accessibilityLabel(name)
        .accessibilityValue(isOpen ? Text("Expanded") : Text("Collapsed"))
    }

    private func noteCloud(_ notes: [BagStats.Note], family: NoteFamily?, @ViewBuilder action: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            FlowLayout(spacing: 8) {
                ForEach(notes) { noteButton($0, family: family) }
            }
            action()
                .brandFont(.subheadline)
                .buttonStyle(.borderless)
                .frame(minHeight: 36)
        }
        .padding(.vertical, 2)
    }

    private func noteButton(_ note: BagStats.Note, family: NoteFamily?) -> some View {
        let tone = Tag(id: note.id, name: note.name, family: family?.rawValue).tone
        return Button {
            route = .bags(.note(note.id), title: note.name)
        } label: {
            HStack(spacing: 6) {
                Text(note.name)
                Text(note.bags, format: .number)
            }
            .brandFont(.subheadline)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .foregroundStyle(tone?.foreground ?? Color.inkMuted)
            .background(tone?.background ?? Color.hairline.opacity(0.6), in: .rect(cornerRadius: 4))
            .frame(minHeight: 36)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("\(note.name), \(Self.bagCount(note.bags))")
    }

    @ViewBuilder private func link(_ filter: BagFilter?, title: String, @ViewBuilder label: () -> some View) -> some View {
        if let filter {
            NavigationLink(value: StatsRoute.bags(filter, title: title), label: label)
        } else {
            label()
        }
    }

    private func barLine(_ name: String, count: Int, parts: [(count: Int, color: Color)], max: Int) -> some View {
        let value = Text(count, format: .number)
            .brandFont(.subheadline, monospacedDigits: true)
            .foregroundStyle(Color.inkMuted)
        let title = Text(name).brandFont(.subheadline)
        return Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline) {
                        title
                        Spacer(minLength: 8)
                        value
                    }
                    StatsBar(parts: parts, max: max)
                }
            } else {
                HStack(spacing: 10) {
                    title
                        .lineLimit(2)
                        .frame(width: nameColumn, alignment: .leading)
                    StatsBar(parts: parts, max: max)
                        .frame(maxWidth: .infinity)
                    value.frame(minWidth: 24, alignment: .trailing)
                }
            }
        }
        .frame(minHeight: 28)
    }

    private func barRow(_ name: String, count: Int, max: Int, color: Color) -> some View {
        barLine(name, count: count, parts: [(count, color)], max: max)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(name), \(Self.bagCount(count))")
    }

    private func legendRow(_ slice: ChartSlice, of total: Int) -> some View {
        let share = (Double(slice.count) / Double(Swift.max(1, total))).formatted(.percent.precision(.fractionLength(0)))
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            swatch(slice.color)
            Text(slice.label).brandFont(.body)
            Spacer(minLength: 8)
            Text(slice.count, format: .number).brandFont(.body, monospacedDigits: true)
            if !typeSize.isAccessibilitySize {
                Text(share)
                    .brandFont(.footnote, monospacedDigits: true)
                    .foregroundStyle(Color.inkMuted)
                    .frame(minWidth: 40, alignment: .trailing)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(slice.label), \(Self.bagCount(slice.count)), \(share)")
    }

    private func swatch(_ color: Color) -> some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(color)
            .frame(width: 11, height: 11)
            .accessibilityHidden(true)
    }

    /// A section heading with the website's switch between donut and bars.
    private func chartHeader(_ title: Text, count: Int? = nil, showsBars: Binding<Bool>?) -> some View {
        HStack {
            SectionTitle(title, count: count)
            Spacer()
            if let showsBars {
                Button {
                    withAnimation { showsBars.wrappedValue.toggle() }
                } label: {
                    Image(systemName: showsBars.wrappedValue ? "chart.pie" : "chart.bar.xaxis")
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .padding(.vertical, -12)
                .accessibilityLabel(showsBars.wrappedValue ? Text("Show Donut Chart") : Text("Show Bar Chart"))
            }
        }
    }

    private func disclosure(_ key: String, show: LocalizedStringResource, hide: LocalizedStringResource) -> some View {
        Button {
            withAnimation {
                if expanded.remove(key) == nil { expanded.insert(key) }
            }
        } label: {
            Text(expanded.contains(key) ? hide : show)
                .brandFont(.subheadline)
                .frame(minHeight: 32)
        }
    }

    private static func bagCount(_ count: Int) -> String {
        count == 1 ? String(localized: "1 bag") : String(localized: "\(count) bags")
    }
}
