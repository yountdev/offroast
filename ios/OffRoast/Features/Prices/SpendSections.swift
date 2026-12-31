import Charts
import SwiftUI

/// Spending for a year, on Stats. Empty unless prices are tracked, or when the server can't report it.
struct SpendSections: View {
    var refreshID = 0
    @State private var selectedMonth: String?
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var report: SpendReport?
    @State private var year: String?
    @State private var error: String?
    @State private var lastLoadedTrigger: LoadTrigger?
    @State private var expanded: Set<String> = []
    @State private var isUnavailable = false

    private static let limit = 8

    private struct LoadTrigger: Equatable {
        let year: String?
        let refreshID: Int
    }

    var body: some View {
        if store.tracksPrices, !isUnavailable {
            if let report {
                sections(report)
            } else if let error {
                Section {
                    ContentUnavailableView {
                        EmptyTitle("Couldn't Load Spending", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(error)
                            .foregroundStyle(Color.inkMuted)
                            .brandFont(.subheadline)
                    } actions: {
                        Button("Try Again") { self.error = nil }
                    }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .onChange(of: refreshID) { _, _ in
                        self.error = nil
                    }
                }
            } else {
                Section {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .task(id: refreshID) { await load() }
                }
            }
        }
    }

    @ViewBuilder private func sections(_ report: SpendReport) -> some View {
        let spend = report.spend
        Section {
            if report.years.count > 1 {
                Picker("Year", selection: Binding(get: { spend.year }, set: {
                    year = $0
                    expanded = []
                })) {
                    ForEach(report.years, id: \.self) { Text(verbatim: $0).tag($0) }
                }
            }
            if spend.orders == 0 {
                Text("No orders in \(spend.year) yet. Add one in Settings, Prices, or choose an order when you add a bag.")
                    .foregroundStyle(Color.inkMuted)
            } else {
                LabeledContent("Spent") {
                    Text(whole(spend.total))
                }
                LabeledContent("Orders") { Text(spend.orders, format: .number) }
                if spend.pricedBags > 0 {
                    LabeledContent("Average per 100g") { Text(Money.format(spend.per100, currency: store.currency)) }
                }
                if let best = spend.best {
                    let row = LabeledContent("Best Value") {
                        Text("\(best.name), \(Money.format(best.costPer100GCents ?? 0, currency: store.currency))")
                    }
                    if let bag = store.bags.first(where: { $0.id == best.id }) {
                        NavigationLink(value: bag) { row }
                    } else {
                        row
                    }
                }
                if spend.months.count(where: { $0.cents > 0 }) >= 3 {
                    chart(spend.months)
                }
            }
        } header: {
            let trigger = LoadTrigger(year: year, refreshID: refreshID)
            SectionTitle(Text("Spending in \(spend.year)"))
                .task(id: trigger) {
                    guard lastLoadedTrigger != trigger else { return }
                    await load()
                }
        } footer: {
            if spend.orders > 0, spend.pricedBags > 0 {
                SectionNote(spend.pricedBags == 1 ? "Based on 1 priced bag." : "Based on \(spend.pricedBags) priced bags.")
            }
        }

        if spend.orders > 0 {
            Section(titled: "By Seller") {
                ForEach(expanded.contains("sellers") ? spend.sellers : Array(spend.sellers.prefix(Self.limit)), id: \.name) { seller in
                    LabeledContent(seller.name) { Text(whole(seller.cents)) }
                }
                if spend.sellers.count > Self.limit {
                    disclosure("sellers", more: spend.sellers.count - Self.limit)
                }
            }
            if !spend.roasters.isEmpty {
                Section(titled: "Cost per 100g by Roaster") {
                    ForEach(expanded.contains("roasters") ? spend.roasters : Array(spend.roasters.prefix(Self.limit)), id: \.name) { roaster in
                        LabeledContent(roaster.name) { Text(Money.format(roaster.per100, currency: store.currency)) }
                    }
                    if spend.roasters.count > Self.limit {
                        disclosure("roasters", more: spend.roasters.count - Self.limit)
                    }
                }
            }
            if spend.box.orders > 0, spend.oneOff.orders > 0 {
                Section(titled: "Subscriptions and One-off Orders") {
                    kind("Subscription Boxes", spend.box)
                    kind("One-off Orders", spend.oneOff)
                }
            }
        }
    }

    private func chart(_ months: [SpendReport.Spend.Month]) -> some View {
        let currency = store.currency
        let factor = Money.factor(currency)
        let peak = months.max { $0.cents < $1.cents }.flatMap { $0.cents > 0 ? $0 : nil }
        // The tapped month, or the peak until one is tapped, as on the website.
        let labeled = months.first { $0.label == selectedMonth } ?? peak
        return Chart(months) { month in
            BarMark(x: .value("Month", month.label), y: .value("Spent", Double(month.cents) / Double(factor)), width: .ratio(0.6))
                .foregroundStyle(.tint)
                .accessibilityValue(Text(Money.format(month.cents, currency: currency)))
                .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                    if month.label == labeled?.label {
                        Text(month.label == selectedMonth ? "\(month.label): \(Money.format(month.cents, currency: currency))" : Money.format(month.cents, whole: true, currency: currency))
                            .brandFont(.caption, weight: .semibold, monospacedDigits: true)
                            .fixedSize()
                    }
                }
        }
        .chartXSelection(value: $selectedMonth)
        // Twelve month names don't fit a phone, so each gets its initial.
        .chartXAxis {
            AxisMarks { value in
                if let month = value.as(String.self) {
                    AxisValueLabel(String(month.prefix(1)), centered: true)
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { value in
                AxisGridLine()
                if let dollars = value.as(Double.self) {
                    AxisValueLabel(Money.format(Int(dollars * Double(factor)), whole: true, currency: currency))
                }
            }
        }
        .frame(height: 180)
        .padding(.vertical, 12)
    }

    private func kind(_ title: LocalizedStringKey, _ kind: SpendReport.Spend.Kind) -> some View {
        LabeledContent {
            Text("\(Money.format(kind.per100, currency: store.currency)) per 100g")
        } label: {
            Text(title)
            Text("\(kind.bags) bags, \(kind.extrasShare.formatted(.percent.precision(.fractionLength(0)))) shipping and tax")
        }
    }

    private func disclosure(_ key: String, more: Int) -> some View {
        let label: LocalizedStringResource = expanded.contains(key) ? "Hide \(more) More" : "Show \(more) More"
        return Button {
            withAnimation {
                if expanded.remove(key) == nil { expanded.insert(key) }
            }
        } label: {
            Text(label)
                .brandFont(.subheadline)
                .frame(minHeight: 32)
        }
    }

    private func whole(_ cents: Int) -> String {
        let currency = store.currency
        let factor = Money.factor(currency)
        return Money.format(Int((Double(cents) / Double(factor)).rounded()) * factor, whole: true, currency: currency)
    }

    private func load() async {
        let trigger = LoadTrigger(year: year, refreshID: refreshID)
        error = nil
        do throws(APIError) {
            report = try await session.client.spend(year: year)
            lastLoadedTrigger = trigger
        } catch {
            if error.isCancelled { return }
            guard !Task.isCancelled else { return }
            // An older server has no `/spend`; offline, what's already shown stays.
            if report == nil {
                if error.isNotFound {
                    isUnavailable = true
                } else {
                    self.error = error.localizedDescription
                }
            }
            session.handle(error)
        }
    }
}
