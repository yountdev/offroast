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
    @State private var retryCount = 0
    @State private var loadState = SpendLoadState()

    private var loadKey: LoadKey {
        LoadKey(year: year, reload: reload, retry: retryCount)
    }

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
                    SectionNote(spend.pricedBags == 1 ? "Based on 1 priced bag." : "Based on \(spend.pricedBags) priced bags.")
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
                LabeledContent("Average per 100g") { Text(Money.format(spend.per100)) }
            }
            if let best = spend.best {
                LabeledContent("Best Value") {
                    Text("\(best.name), \(Money.format(best.costPer100GCents ?? 0))")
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
                ForEach(spend.sellers.prefix(8), id: \.name) { seller in
                    LabeledContent(seller.name) { Text(whole(seller.cents)) }
                }
            }
            if !spend.roasters.isEmpty {
                Section(titled: "Cost per 100g by Roaster") {
                    ForEach(spend.roasters.prefix(8), id: \.name) { roaster in
                        LabeledContent(roaster.name) { Text(Money.format(roaster.per100)) }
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
            set: { year = $0 }
        )
    }

    private func retry() {
        retryCount += 1
    }

    private func chart(_ months: [SpendReport.Spend.Month]) -> some View {
        let peak = months.max { $0.cents < $1.cents }.flatMap { $0.cents > 0 ? $0 : nil }
        // The tapped month, or the peak until one is tapped, as on the website.
        let labeled = months.first { $0.label == selectedMonth } ?? peak
        return Chart(months) { month in
            BarMark(x: .value("Month", month.label), y: .value("Spent", Double(month.cents) / Double(Money.factor())), width: .ratio(0.6))
                .foregroundStyle(.tint)
                .accessibilityValue(Text(Money.format(month.cents)))
                .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                    if month.label == labeled?.label {
                        Text(month.label == selectedMonth ? "\(month.label): \(Money.format(month.cents))" : Money.format(month.cents, whole: true))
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
                    AxisValueLabel(Money.format(Int(dollars * Double(Money.factor())), whole: true))
                }
            }
        }
        .frame(height: 180)
        .padding(.vertical, 12)
    }

    private func kind(_ title: LocalizedStringKey, _ kind: SpendReport.Spend.Kind) -> some View {
        LabeledContent {
            Text("\(Money.format(kind.per100)) per 100g")
        } label: {
            Text(title)
            Text("\(kind.bags) bags, \(kind.extrasShare.formatted(.percent.precision(.fractionLength(0)))) shipping and tax")
        }
    }

    private func whole(_ cents: Int) -> String {
        Money.format(Int((Double(cents) / Double(Money.factor())).rounded()) * Money.factor(), whole: true)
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
            guard !Task.isCancelled else {
                loadState.cancelLoad(token: token)
                return
            }
            loadState.recordFailure(error, reload: reload, token: token)
            session.handle(error)
        }
    }
}
