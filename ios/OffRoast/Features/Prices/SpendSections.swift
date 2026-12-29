import Charts
import SwiftUI

/// Spending for a year, on Stats. Empty unless prices are tracked, or when the server can't report it.
struct SpendSections: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var report: SpendReport?
    @State private var year: String?
    @State private var isUnavailable = false

    var body: some View {
        if store.tracksPrices, !isUnavailable {
            if let report {
                sections(report)
            } else {
                Section {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .task { await load() }
                }
            }
        }
    }

    @ViewBuilder private func sections(_ report: SpendReport) -> some View {
        let spend = report.spend
        Section {
            if report.years.count > 1 {
                Picker("Year", selection: Binding(get: { spend.year }, set: { year = $0 })) {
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
                    LabeledContent("Average per 100 g") { Text(Money.format(spend.per100)) }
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
        } header: {
            SectionTitle(Text("Spending in \(spend.year)"))
                .task(id: year) { await load() }
        } footer: {
            if spend.orders > 0, spend.pricedBags > 0 {
                SectionNote(spend.pricedBags == 1 ? "Based on 1 priced bag." : "Based on \(spend.pricedBags) priced bags.")
            }
        }

        if spend.orders > 0 {
            Section(titled: "By Seller") {
                ForEach(spend.sellers.prefix(8), id: \.name) { seller in
                    LabeledContent(seller.name) { Text(whole(seller.cents)) }
                }
            }
            if !spend.roasters.isEmpty {
                Section(titled: "Cost per 100 g by Roaster") {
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

    private func chart(_ months: [SpendReport.Spend.Month]) -> some View {
        Chart(months) { month in
            BarMark(x: .value("Month", month.label), y: .value("Spent", Double(month.cents) / 100), width: .ratio(0.6))
                .foregroundStyle(.tint)
                .accessibilityValue(Text(Money.format(month.cents)))
        }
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
                    AxisValueLabel(Money.format(Int(dollars * 100), whole: true))
                }
            }
        }
        .frame(height: 180)
        .padding(.vertical, 12)
    }

    private func kind(_ title: LocalizedStringKey, _ kind: SpendReport.Spend.Kind) -> some View {
        LabeledContent {
            Text("\(Money.format(kind.per100)) per 100 g")
        } label: {
            Text(title)
            Text("\(kind.bags) bags, \(kind.extrasShare.formatted(.percent.precision(.fractionLength(0)))) shipping and tax")
        }
    }

    private func whole(_ cents: Int) -> String {
        Money.format(Int((Double(cents) / 100).rounded()) * 100, whole: true)
    }

    private func load() async {
        do throws(APIError) {
            report = try await session.client.spend(year: year)
        } catch {
            // An older server has no `/spend`; offline, what's already shown stays.
            if report == nil { isUnavailable = true }
            session.handle(error)
        }
    }
}
