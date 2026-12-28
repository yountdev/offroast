import SwiftUI

/// The Stats tab: what's on hand and how long it lasts, the last 30 days, bags by state, and roasters.
struct StatsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showsAllRoasters = false

    private static let topRoasters = 8

    private var onHand: [Bag] { store.bags.filter(\.isOnHand) }

    var body: some View {
        List {
            // Zeros before the first load would read as an empty pantry.
            if store.hasLoaded, !store.bags.isEmpty { sections }
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .overlay {
            if !store.hasLoaded {
                ProgressView()
            } else if store.bags.isEmpty, let error = store.lastError {
                ContentUnavailableView {
                    Label("Couldn't Load Stats", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error.localizedDescription).foregroundStyle(Color.inkMuted)
                } actions: {
                    Button("Try Again") { Task { try? await store.sync(using: session.client) } }
                }
            } else if store.bags.isEmpty {
                ContentUnavailableView {
                    Label("No Stats Yet", systemImage: "chart.bar")
                } description: {
                    Text("Add a bag in Queue to see how much coffee you have.").foregroundStyle(Color.inkMuted)
                }
            }
        }
        .navigationTitle("Stats")
        .toolbarTitleDisplayMode(.inlineLarge)
        .refreshable {
            do throws(APIError) {
                try await store.sync(using: session.client)
            } catch {
                session.handle(error)
            }
        }
    }

    private var sections: some View {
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
                    SectionNote("At \(weekly) g a week. Set it in Settings, Coffee.")
                }
            }

            Section(titled: "Last 30 Days") {
                let recent = RecentActivity(bags: store.bags)
                LabeledContent("Bags Opened") {
                    Text(recent.opened, format: .number).monospacedDigit()
                }
                LabeledContent("Bags Finished") {
                    Text(recent.finished, format: .number).monospacedDigit()
                }
                if let rest = recent.averageRestAtOpen {
                    LabeledContent("Average Rest at Opening") {
                        Text(rest == 1 ? String(localized: "1 day") : String(localized: "\(rest) days"))
                            .monospacedDigit()
                    }
                }
            }

            Section(titled: "By State") {
                StateBar(bags: store.bags)
                    .listRowSeparator(.hidden, edges: .bottom)
                ForEach([BagState.open, .sealed, .frozen, .empty], id: \.self) { state in
                    LabeledContent {
                        Text(store.bags.filter { $0.state == state }.count, format: .number)
                            .monospacedDigit()
                    } label: {
                        Label {
                            Text(state.title)
                        } icon: {
                            StateDot(state: state)
                        }
                    }
                }
            }

            if let roasters = store.stats?.roasters, !roasters.isEmpty {
                Section(titled: "Roasters", count: roasters.count) {
                    let ranked = roasters.sorted { $0.total > $1.total }
                    ForEach(showsAllRoasters ? ranked : Array(ranked.prefix(Self.topRoasters))) { roaster in
                        LabeledContent(roaster.name) {
                            Text(roaster.total == 1 ? String(localized: "1 bag") : String(localized: "\(roaster.total) bags"))
                                .monospacedDigit()
                        }
                    }
                    if !showsAllRoasters, ranked.count > Self.topRoasters {
                        Button("Show All") { withAnimation { showsAllRoasters = true } }
                            .accessibilityLabel("Show All Roasters")
                    }
                }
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

/// How the bags split between states, in the state colors the rows below name.
private struct StateBar: View {
    let bags: [Bag]

    private var counts: [(state: BagState, count: Int)] {
        [BagState.open, .sealed, .frozen, .empty]
            .map { state in (state, bags.count { $0.state == state }) }
            .filter { $0.count > 0 }
    }

    var body: some View {
        GeometryReader { proxy in
            let gap = 2.0
            let width = proxy.size.width - gap * Double(counts.count - 1)
            HStack(spacing: gap) {
                ForEach(counts, id: \.state) { item in
                    Rectangle()
                        .fill(item.state.color)
                        .frame(width: max(0, width * Double(item.count) / Double(max(1, bags.count))))
                }
            }
        }
        .frame(height: 12)
        .clipShape(.rect(cornerRadius: 4))
        .padding(.top, 6)
        .accessibilityHidden(true)
    }
}
