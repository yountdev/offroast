import Charts
import Foundation
import SwiftUI

/// Tracks loading, retry, and error classification for `SpendSections`.
nonisolated struct SpendLoadState: Equatable, Sendable {
    enum Failure: Equatable, Sendable {
        case unavailable
        case recoverable(String)
    }

    private(set) var isLoading = false
    private(set) var loadError: String?
    private var unavailableAtReload: Int?
    private(set) var generation = 0

    static func classify(_ error: APIError) -> Failure {
        if case .server(status: 404, _, _) = error {
            return .unavailable
        }
        return .recoverable(error.localizedDescription)
    }

    func isUnavailable(for reload: Int) -> Bool {
        unavailableAtReload == reload
    }

    @discardableResult
    mutating func beginLoad() -> Int {
        generation += 1
        isLoading = true
        loadError = nil
        unavailableAtReload = nil
        return generation
    }

    mutating func recordSuccess(token: Int) {
        guard token == generation else { return }
        isLoading = false
        loadError = nil
        unavailableAtReload = nil
    }

    mutating func recordFailure(_ error: APIError, reload: Int, token: Int) {
        guard token == generation else { return }
        isLoading = false
        switch Self.classify(error) {
        case .unavailable:
            unavailableAtReload = reload
            loadError = nil
        case .recoverable(let message):
            unavailableAtReload = nil
            loadError = message
        }
    }

    mutating func cancelLoad(token: Int) {
        guard token == generation else { return }
        isLoading = false
    }
}

/// Spending for a year, on Stats. Empty unless prices are tracked, or when the server can't report it.
struct SpendSections: View {
    private struct LoadKey: Equatable {
        let year: String?
        let reload: Int
        let retry: Int
    }

    var reload = 0

    @State private var selectedMonth: String?
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var report: SpendReport?
    @State private var year: String?
    @State private var expanded: Set<String> = []
    @State private var retryCount = 0
    @State private var loadState = SpendLoadState()

    private var loadKey: LoadKey {
        LoadKey(year: year, reload: reload, retry: retryCount)
    }

    private static let limit = 8

    var body: some View {
        if store.tracksPrices, !loadState.isUnavailable(for: reload) {
            Section {
                if let report {
                    summaryRows(report)
                } else if let loadError = loadState.loadError, !loadState.isLoading {
                    Label(loadError, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(Color.inkMuted)
                    Button("Try Again") { retry() }
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            } header: {
                SectionTitle(report.map { Text("Spending in \($0.spend.year)") } ?? Text("Spending"))
                    .task(id: loadKey) { await load() }
            } footer: {
                if report != nil, let loadError = loadState.loadError {
                    SectionNote(error: loadError)
                } else if let spend = report?.spend, spend.orders > 0, spend.pricedBags > 0 {
                    SectionNote(
                        spend.pricedBags == 1 ? "Based on 1 priced bag." : "Based on \(spend.pricedBags) priced bags.")
                }
            }

            if let report {
                breakdownSections(report.spend)
            }
        }
    }

    @ViewBuilder private func summaryRows(_ report: SpendReport) -> some View {
        let spend = report.spend
        if report.years.count > 1 {
            HStack {
                Picker("Year", selection: yearSelection(for: report)) {
                    ForEach(report.years, id: \.self) { Text(verbatim: $0).tag($0) }
                }
                if loadState.isLoading {
                    ProgressView()
                        .accessibilityLabel("Loading")
                }
            }
        }
        if loadState.loadError != nil, !loadState.isLoading {
            Button("Try Again") { retry() }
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
    }

    @ViewBuilder private func breakdownSections(_ spend: SpendReport.Spend) -> some View {
        if spend.orders > 0 {
            Section(titled: "By Seller") {
                ForEach(
                    expanded.contains("sellers") ? spend.sellers : Array(spend.sellers.prefix(Self.limit)), id: \.name
                ) { seller in
                    LabeledContent(seller.name) { Text(whole(seller.cents)) }
                }
                if spend.sellers.count > Self.limit {
                    disclosure("sellers", more: spend.sellers.count - Self.limit)
                }
            }
            if !spend.roasters.isEmpty {
                Section(titled: "Cost per 100g by Roaster") {
                    ForEach(
                        expanded.contains("roasters") ? spend.roasters : Array(spend.roasters.prefix(Self.limit)),
                        id: \.name
                    ) { roaster in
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

    private func yearSelection(for report: SpendReport) -> Binding<String> {
        Binding(
            get: {
                if let year, report.years.contains(year) { return year }
                return report.spend.year
            },
            set: {
                year = $0
                expanded = []
            }
        )
    }

    private func retry() {
        retryCount += 1
    }

    private func chart(_ months: [SpendReport.Spend.Month]) -> some View {
        let currency = store.currency
        let factor = Money.factor(currency)
        let peak = months.max { $0.cents < $1.cents }.flatMap { $0.cents > 0 ? $0 : nil }
        // The tapped month, or the peak until one is tapped, as on the website.
        let labeled = months.first { $0.label == selectedMonth } ?? peak
        return Chart(months) { month in
            BarMark(
                x: .value("Month", month.label), y: .value("Spent", Double(month.cents) / Double(factor)),
                width: .ratio(0.6)
            )
            .foregroundStyle(.tint)
            .accessibilityValue(Text(Money.format(month.cents, currency: currency)))
            .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                if month.label == labeled?.label {
                    Text(
                        month.label == selectedMonth
                            ? "\(month.label): \(Money.format(month.cents, currency: currency))"
                            : Money.format(month.cents, whole: true, currency: currency)
                    )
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
            Text(
                "\(kind.bags) bags, \(kind.extrasShare.formatted(.percent.precision(.fractionLength(0)))) shipping and tax"
            )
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
        let token = loadState.beginLoad()
        do throws(APIError) {
            let next = try await session.client.spend(year: year)
            guard !Task.isCancelled else {
                loadState.cancelLoad(token: token)
                return
            }
            if report?.spend.year != next.spend.year {
                selectedMonth = nil
            }
            report = next
            loadState.recordSuccess(token: token)
        } catch {
            if error.isCancelled || Task.isCancelled {
                loadState.cancelLoad(token: token)
                return
            }
            loadState.recordFailure(error, reload: reload, token: token)
            session.handle(error)
        }
    }
}
