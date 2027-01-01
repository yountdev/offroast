import Foundation

/// Spending, the receipt and the copied summary, ported from `src/lib/db/pricing.ts` and `src/lib/rewind.ts`.
extension Rewind {
    // MARK: Spending

    nonisolated struct Order: Decodable, Equatable, Sendable {
        let id: Int
        let orderedOn: String
        let totalCents: Int
        var subscriptionId: Int? = nil
    }

    nonisolated struct Subscription: Decodable, Equatable, Sendable {
        let id: Int
        var bagsPerBox: Int? = nil
    }

    nonisolated struct PricedBag: Equatable, Sendable {
        let bag: Bag
        let name: String
        let cents: Int
        let per100: Int?
    }

    nonisolated struct Spend: Equatable, Sendable {
        let total: Int
        let orders: Int
        let pricedBags: Int
        let per100: Int
        let best: PricedBag?
        let priciest: PricedBag?
        let topRoaster: String?
        let topRoasterCents: Int
        /// How far the top roaster is above the average one, or nil with only one.
        let aboveAverageCents: Double?
    }

    /// Splits an order's charge by item price when every bag has one, else by weight. Bags still missing keep their share.
    static func split(total: Int, bags: [(amountG: Int, itemCents: Int?)], expected: Int) -> [Int] {
        guard !bags.isEmpty else { return [] }
        let byItems = bags.allSatisfy { $0.itemCents != nil } && bags.contains { ($0.itemCents ?? 0) > 0 }
        var weights = bags.map { Double(byItems ? $0.itemCents ?? 0 : $0.amountG) }
        if weights.allSatisfy({ $0 <= 0 }) { weights = bags.map { _ in 1 } }
        let known = weights.reduce(0, +)
        let missing = Double(max(0, expected - bags.count))
        let denominator = known + missing * (known / Double(bags.count))
        let target = rounded(Double(total) * known / denominator)
        var shares = weights.map { Int((Double(total) * $0 / denominator).rounded(.down)) }
        var largest = 0
        for (index, weight) in weights.enumerated() where weight > weights[largest] { largest = index }
        shares[largest] += target - shares.reduce(0, +)
        return shares
    }

    private static func per100(_ cents: Int, _ grams: Int) -> Int {
        grams > 0 ? rounded(Double(cents) * 100 / Double(grams)) : 0
    }

    /// Nil when no bag has a price.
    static func spend(orders: [Order], subscriptions: [Subscription], bags: [Bag], year: Int, coffeeName: Bool)
        -> Spend?
    {
        let inYear = orders.filter { dateParts($0.orderedOn)?.year == year }.sorted {
            ($1.orderedOn, $1.id) < ($0.orderedOn, $0.id)
        }
        let members = Dictionary(grouping: bags.filter { $0.orderId != nil }.sorted { $0.id < $1.id }) {
            $0.orderId ?? 0
        }
        let boxSizes = Dictionary(subscriptions.map { ($0.id, $0.bagsPerBox ?? 0) }) { first, _ in first }
        let priced: [PricedBag] = inYear.flatMap { order -> [PricedBag] in
            let bags = members[order.id] ?? []
            let expected = max(bags.count, order.subscriptionId.flatMap { boxSizes[$0] } ?? 0)
            let shares = split(
                total: order.totalCents, bags: bags.map { ($0.amountG, $0.itemCents) }, expected: expected)
            return zip(bags, shares).map { bag, cents in
                PricedBag(
                    bag: bag, name: title(of: bag, coffeeName: coffeeName), cents: cents,
                    per100: bag.amountG > 0 ? per100(cents, bag.amountG) : nil)
            }
        }
        guard !priced.isEmpty else { return nil }

        var order: [Int] = []
        var roasters: [Int: (name: String, cents: Int)] = [:]
        for item in priced {
            guard let roaster = item.bag.roaster else { continue }
            if roasters[roaster.id] == nil { order.append(roaster.id) }
            roasters[roaster.id] = (roaster.name, (roasters[roaster.id]?.cents ?? 0) + item.cents)
        }
        let ranked = order.compactMap { roasters[$0] }.sorted { $0.cents > $1.cents }
        let average = ranked.count > 1 ? Double(ranked.reduce(0) { $0 + $1.cents }) / Double(ranked.count) : 0
        let byValue = priced.filter { $0.per100 != nil && $0.cents > 0 }.sorted { ($0.per100 ?? 0) < ($1.per100 ?? 0) }
        let top = ranked.first
        return Spend(
            total: inYear.reduce(0) { $0 + $1.totalCents },
            orders: inYear.count,
            pricedBags: priced.count,
            per100: per100(priced.reduce(0) { $0 + $1.cents }, priced.reduce(0) { $0 + $1.bag.amountG }),
            best: byValue.first,
            priciest: byValue.last,
            topRoaster: top?.name,
            topRoasterCents: top?.cents ?? 0,
            aboveAverageCents: average > 0 ? Double(top?.cents ?? 0) - average : nil
        )
    }

    /// Maps the server's year-scoped `/spend` payload into Rewind's display model, matching bags for navigation.
    nonisolated static func spend(from spend: SpendReport.Spend, bags: [Bag]) -> Spend? {
        guard spend.pricedBags > 0 else { return nil }
        let bagsByID = Dictionary(bags.map { ($0.id, $0) }) { first, _ in first }
        func priced(_ item: SpendReport.Spend.Best?) -> PricedBag? {
            guard let item, let bag = bagsByID[item.id] else { return nil }
            return PricedBag(bag: bag, name: item.name, cents: item.costCents, per100: item.costPer100GCents)
        }
        let ranked = spend.roasterSpend
        let average = ranked.count > 1 ? Double(ranked.reduce(0) { $0 + $1.cents }) / Double(ranked.count) : 0
        let top = ranked.first
        return Spend(
            total: spend.total,
            orders: spend.orders,
            pricedBags: spend.pricedBags,
            per100: spend.per100,
            best: priced(spend.best),
            priciest: priced(spend.priciest),
            topRoaster: top?.name,
            topRoasterCents: top?.cents ?? 0,
            aboveAverageCents: average > 0 ? Double(top?.cents ?? 0) - average : nil
        )
    }

    // MARK: Receipt

    nonisolated struct Line: Hashable, Sendable {
        let label: String
        let value: String
    }

    nonisolated struct Bar: Hashable, Sendable {
        let key: Int
        let weight: Double
    }

    nonisolated struct Receipt: Equatable, Sendable {
        let year: Int
        let lead: String
        let range: String?
        let lot: [Line]
        let notes: [Ranked]
        /// Quantity in `value`, item in `label`.
        let items: [Line]
        let totals: [Line]
        let cups: String
        /// Bars grouped by month, or one group of weeks once there are too many bags to draw.
        let barcode: [[Bar]]
        let barcodeLabel: String
    }

    static func receipt(for report: Report, spendCents: Int? = nil, currency code: String = Money.currency) -> Receipt {
        func present(_ pairs: [(String, String?)]) -> [Line] {
            pairs.compactMap { label, value in value.map { Line(label: label, value: $0) } }
        }
        func item(_ count: Int, _ one: String, _ many: String) -> [Line] {
            count > 0 ? [Line(label: count == 1 ? one : many, value: grouped(count))] : []
        }
        let first = report.firstBag?.date
        let last = report.latestBag?.date
        var range: String?
        if let first, let last, first != last { range = "\(date(first, withYear: false)) to \(date(last))" }

        let months = report.months.filter { !$0.items.isEmpty }
        let busiest = report.peakMonth.map { ", busiest in \($0.fullLabel)" } ?? ""
        let barcode: [[Bar]]
        if months.isEmpty {
            barcode = []
        } else if report.totalBags <= 120 {
            barcode = months.map { month in
                month.items.map {
                    Bar(key: $0.id, weight: min(4, max(0.4, Double($0.bag.amountG == 0 ? 250 : $0.bag.amountG) / 250)))
                }
            }
        } else {
            var weeks = Array(repeating: 0, count: 53)
            for entry in months.flatMap(\.items) { weeks[min(52, dayOfYear(entry.date) / 7)] += 1 }
            barcode = [
                weeks.enumerated().filter { $0.element > 0 }.map { Bar(key: $0.offset, weight: Double($0.element)) }
            ]
        }

        return Receipt(
            year: report.year,
            lead: report.totalBags < 3 ? "Your \(report.year) so far" : "If your \(report.year) were a single bag",
            range: range,
            lot: present([
                ("Origin", report.topOrigins.first?.name), ("Process", report.topProcesses.first?.name),
                ("Variety", report.topVarietals.first?.name), ("Roaster", report.topRoasters.first?.name),
            ]),
            notes: receiptNotes(report.topNotes, limit: 4),
            items: item(report.totalBags, "Bag logged", "Bags logged")
                + item(report.states[.empty] ?? 0, "Bag finished", "Bags finished")
                + item(report.uniqueRoasters, "Roaster", "Roasters")
                + item(report.uniqueOrigins, "Origin", "Origins"),
            totals: present([
                ("Total coffee", weight(report.totalGrams)),
                ("Spent", spendCents.flatMap { $0 != 0 ? dollars($0, currency: code) : nil }),
            ]),
            cups: "~\(grouped(report.estimatedCups))",
            barcode: barcode,
            barcodeLabel: "\(plural(report.totalBags, "bag")) across \(plural(months.count, "month"))\(busiest)"
        )
    }

    /// The most-tasted notes, preferring a new family among equals.
    private static func receiptNotes(_ notes: [Ranked], limit: Int) -> [Ranked] {
        var picked: [Ranked] = []
        var families: Set<NoteFamily?> = []
        var index = 0
        while picked.count < limit, index < notes.count {
            let count = notes[index].bags
            var group: [Ranked] = []
            while index < notes.count, notes[index].bags == count {
                group.append(notes[index])
                index += 1
            }
            while !group.isEmpty, picked.count < limit {
                let note = group.remove(at: group.firstIndex { !families.contains($0.family) } ?? 0)
                picked.append(note)
                families.insert(note.family)
            }
        }
        return picked
    }

    // MARK: Pace and summary

    nonisolated struct Stat: Hashable, Sendable {
        let label: String
        let value: String
        let note: String
    }

    static func pace(for report: Report, spend: Spend?, currency code: String = Money.currency) -> [Stat] {
        guard let first = report.firstBag?.date.flatMap(dayNumber),
            let last = report.latestBag?.date.flatMap(dayNumber),
            report.totalBags >= 3
        else { return [] }
        let days = last - first + 1
        guard days >= 14 else { return [] }
        let cups = Double(report.estimatedCups) / Double(days)
        let every = Double(days) / Double(report.totalBags)
        let cupsText =
            cups >= 10 ? "\(rounded(cups))" : String(format: "%.1f", cups).replacingOccurrences(of: ".0", with: "")
        var stats = [
            Stat(label: "Cups a day", value: "~\(cupsText)", note: "At 15g a cup"),
            Stat(
                label: "A new bag every", value: every < 1.5 ? "Day" : "\(rounded(every)) days",
                note: "\(plural(report.totalBags, "bag")) in \(plural(days, "day"))"),
            Stat(
                label: "Coffee a week", value: grams(rounded(Double(report.totalGrams) / (Double(days) / 7))),
                note: "Averaged over the year"),
        ]
        if let spend, spend.per100 > 0 {
            stats.append(
                Stat(
                    label: "Cost per cup",
                    value: money(rounded(Double(spend.per100 * gramsPerCup) / 100), currency: code),
                    note: spend.pricedBags < report.totalBags
                        ? "From \(plural(spend.pricedBags, "priced bag"))" : "From the prices you logged"))
        }
        return stats
    }

    static func summary(for report: Report, spendCents: Int? = nil, currency code: String = Money.currency) -> String {
        var lines = [
            "Off Roast Rewind \(report.year): \(report.persona.title)",
            "\(plural(report.totalBags, "bag")), \(weight(report.totalGrams)), ~\(grouped(report.estimatedCups)) cups",
        ]
        if let spendCents, spendCents > 0 { lines.append("Spent: \(dollars(spendCents, currency: code))") }
        if let top = report.topRoasters.first { lines.append("Top roaster: \(top.name) (\(plural(top.bags, "bag")))") }
        if let top = report.topOrigins.first { lines.append("Top origin: \(top.name) (\(plural(top.bags, "bag")))") }
        if let top = report.topProcesses.first { lines.append("Top process: \(top.name)") }
        if let top = report.flavorFamilies.first { lines.append("Top flavor family: \(top.family.label)") }
        if !report.topNotes.isEmpty {
            lines.append("Top notes: \(report.topNotes.prefix(5).map(\.name).joined(separator: ", "))")
        }
        return lines.joined(separator: "\n")
    }
}
