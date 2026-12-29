import SwiftUI

/// The Stats tab, split into parts: what's on hand and how long it lasts, the last 30 days, and the website's Stats page:
/// opening and finishing, bags on hand, roast level, roasters, coffees and flavors.
struct StatsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var route: StatsRoute?
    @State private var part = Part.overview

    private enum Part: Hashable { case overview, coffee, flavors, spending }

    private var onHand: [Bag] { store.bags.filter(\.isOnHand) }

    var body: some View {
        let stats = BagStats(bags: store.bags)
        List {
            // Zeros before the first load would read as an empty pantry.
            if store.hasLoaded, !store.bags.isEmpty {
                parts
                switch shownPart {
                case .overview:
                    RewindPrompt().warmRows()
                    summary
                    StatsSections(stats: stats, part: .overview, route: $route)
                case .coffee:
                    StatsSections(stats: stats, part: .coffee, route: $route)
                case .flavors:
                    StatsSections(stats: stats, part: .flavors, route: $route)
                case .spending:
                    SpendSections().warmRows()
                }
            }
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .overlay {
            if !store.hasLoaded {
                ProgressView()
            } else if store.bags.isEmpty, let error = store.lastError {
                ContentUnavailableView {
                    EmptyTitle("Couldn't Load Stats", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error.localizedDescription).foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                } actions: {
                    Button("Try Again") { Task { try? await store.sync(using: session.client) } }
                }
            } else if store.bags.isEmpty {
                ContentUnavailableView {
                    EmptyTitle("No Stats Yet", systemImage: "chart.bar")
                } description: {
                    Text("Charts of your roasters, origins and flavors appear once you add a bag in Queue.").foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                }
            }
        }
        .navigationTitle("Stats")
        .toolbarTitleDisplayMode(.large)
        .navigationDestination(for: StatsRoute.self) { destination($0) }
        .navigationDestination(item: $route) { destination($0) }
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .refreshable {
            do throws(APIError) {
                try await store.sync(using: session.client)
            } catch {
                session.handle(error)
            }
        }
    }

    /// Turning price tracking off takes the Spending part with it.
    private var shownPart: Part { part == .spending && !store.tracksPrices ? .overview : part }

    private var parts: some View {
        Section {
            Picker("Show", selection: $part) {
                Text("Overview").tag(Part.overview)
                Text("Coffee").tag(Part.coffee)
                Text("Flavors").tag(Part.flavors)
                if store.tracksPrices {
                    Text("Spending").tag(Part.spending)
                }
            }
            .pickerStyle(.segmented)
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
        }
    }

    @ViewBuilder private func destination(_ route: StatsRoute) -> some View {
        switch route {
        case .bags(let filter, let title): StatsBagsView(filter: filter, title: title)
        case .noteSettings: OptionListView(list: .tastingNotes)
        }
    }

    private var summary: some View {
        Group {
            Section {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline))
                layout {
                    stat(Text(onHand.count, format: .number), label: onHand.count == 1 ? "bag" : "bags")
                    if !typeSize.isAccessibilitySize { Spacer() }
                    stat(Text(grams), label: "on hand")
                    if !typeSize.isAccessibilitySize { Spacer() }
                    stat(Text(runway), label: "of coffee left")
                }
                .padding(.vertical, 6)
            } footer: {
                if let weekly = store.stats?.settings.weeklyGrams {
                    SectionNote("At \(weekly) g a week. Set it in Settings, General.")
                }
            }

            Section {
                let recent = RecentActivity(bags: store.bags)
                LabeledContent("Bags Opened") {
                    Text(recent.opened, format: .number)
                }
                LabeledContent("Bags Finished") {
                    Text(recent.finished, format: .number)
                }
                if let rest = recent.averageRestAtOpen {
                    LabeledContent("Average Rest at Opening") {
                        Text(BagStatus.days(rest))
                    }
                }
            } header: {
                SectionTitle(title: "Last 30 Days")
            } footer: {
                SectionNote(store.bags.count == 1 ? "Everything else covers your 1 bag, all time." : "Everything else covers all \(store.bags.count) bags, all time.")
            }
        }
        .warmRows()
    }

    private var grams: String {
        let total = onHand.reduce(0) { $0 + $1.amountG }
        let style = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...2))
        return total >= 1000
            ? Measurement(value: Double(total) / 1000, unit: UnitMass.kilograms).formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: style))
            : Measurement(value: Double(total), unit: UnitMass.grams).formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: style))
    }

    private var runway: String {
        let total = onHand.reduce(0) { $0 + $1.amountG }
        guard let weekly = store.stats?.settings.weeklyGrams, weekly > 0, total > 0 else { return "–" }
        let weeks = max(1, Int((Double(total) / Double(weekly)).rounded()))
        return weeks == 1 ? String(localized: "~1 week") : String(localized: "~\(weeks) weeks")
    }

    private func stat(_ value: Text, label: LocalizedStringResource) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            value
                .brandFont(.title2, weight: .bold)
                .fixedSize()
            Text(label)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
        }
        .accessibilityElement(children: .combine)
    }
}
