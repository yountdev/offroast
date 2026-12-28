import Foundation

/// US dollars, formatted and read as the website does (`src/shared/cost.ts`).
nonisolated enum Money {
    static func format(_ cents: Int, whole: Bool = false) -> String {
        (Double(cents) / 100).formatted(
            .currency(code: "USD")
                .precision(.fractionLength(whole && cents % 100 == 0 ? 0 : 2))
                .locale(Locale(identifier: "en_US"))
        )
    }

    enum Entry: Equatable {
        case empty, invalid
        case cents(Int)

        var value: Int? { if case .cents(let value) = self { value } else { nil } }
    }

    /// "6,50" means 6.50 and "1,250" means 1250.
    static func parse(_ text: String) -> Entry {
        var t = text.trimmed
        if t.hasPrefix("$") { t.removeFirst() }
        if t.wholeMatch(of: /\d{1,3}(,\d{3})+(\.\d{1,2})?/) != nil {
            t = t.replacing(",", with: "")
        } else if t.wholeMatch(of: /\d*,\d{1,2}/) != nil {
            t = t.replacing(",", with: ".")
        }
        if t.isEmpty { return .empty }
        guard t.wholeMatch(of: /\d+(\.\d{0,2})?|\.\d{1,2}/) != nil, let number = Double(t), number <= 100_000 else { return .invalid }
        return .cents(Int((number * 100).rounded()))
    }

    static func input(_ cents: Int?) -> String {
        guard let cents else { return "" }
        return cents % 100 == 0 ? String(cents / 100) : String(format: "%d.%02d", cents / 100, cents % 100)
    }

    static func partsProblem(total: Int, shipping: Int, tax: Int, discount: Int) -> String? {
        shipping + tax > total + discount ? String(localized: "Shipping and tax come to more than the total charged.") : nil
    }

    static func grams(_ value: Int) -> String {
        Measurement(value: Double(value), unit: UnitMass.grams).formatted(.measurement(width: .abbreviated, usage: .asProvided))
    }

    static func date(_ value: String) -> String {
        LocalDate.parse(value)?.formatted(.dateTime.month().day().year()) ?? value
    }
}

/// A row of `GET /orders`.
nonisolated struct OrderSummary: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let seller: String?
    let label: String
    let summary: String
    let box: Bool
    let subscriptionId: Int?
    let orderedOn: String
    let bags: Int
    let open: Bool
}

nonisolated struct Subscription: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let seller: String
    let name: String?
    let bagsPerBox: Int
    let priceCents: Int
    let shippingCents: Int
    let taxCents: Int
    let active: Bool
    let ended: Bool
    let boxCents: Int
    let boxes: [OrderSummary]?

    var title: String { [seller, name].compactMap(\.self).joined(separator: " ") }

    var boxTitle: String { title.lowercased().hasSuffix("box") ? title : String(localized: "\(title) box") }

    var billing: String {
        let bags = bagsPerBox == 1 ? String(localized: "1 bag per box") : String(localized: "\(bagsPerBox) bags per box")
        var extras: [String] = []
        if shippingCents > 0 { extras.append(String(localized: "\(Money.format(shippingCents, whole: true)) shipping")) }
        if taxCents > 0 { extras.append(String(localized: "\(Money.format(taxCents, whole: true)) tax")) }
        let price = Money.format(priceCents, whole: true)
        return extras.isEmpty
            ? String(localized: "\(bags), \(price) all-in")
            : String(localized: "\(bags), \(price) plus \(extras.formatted(.list(type: .and)))")
    }
}

/// `GET /orders/:id`.
nonisolated struct OrderDetail: Decodable, Sendable {
    nonisolated struct PricedBag: Decodable, Identifiable, Sendable {
        let id: Int
        let name: String
        let amountG: Int
        let roaster: String?
        let itemCents: Int?
        let costCents: Int
        /// The snake-case decoder capitalizes the G in `cost_per_100g_cents`.
        let costPer100GCents: Int?
    }

    nonisolated struct Line: Decodable, Sendable {
        let label: String
        let cents: Int
        let muted: Bool?
    }

    let id: Int
    let title: String
    let seller: String?
    let box: Bool
    let orderedOn: String
    let note: String?
    let itemsCents: Int?
    let shippingCents: Int
    let taxCents: Int
    let discountCents: Int
    let totalCents: Int
    let split: String
    let bags: [PricedBag]
    let expected: Int
    let missing: Int
    let missingCents: Int
    let lines: [Line]

    /// A one-off order's title has no date, so it's added where the order stands alone.
    var label: String { box || seller == nil ? title : "\(title), \(Money.date(orderedOn))" }

    var summary: String {
        let count = if bags.isEmpty {
            String(localized: "No bags")
        } else if missing > 0 {
            String(localized: "\(bags.count) of \(expected) bags added")
        } else {
            bags.count == 1 ? String(localized: "1 bag") : String(localized: "\(bags.count) bags")
        }
        return "\(count), \(Money.format(totalCents, whole: true))"
    }
}

/// A `POST /orders` or `PATCH /orders/:id` body. Cleared fields are sent as null.
nonisolated struct OrderBody: Encodable, Sendable {
    var seller: String?
    /// A box's seller is its subscription's, so an edit leaves it out.
    var keepsSeller = false
    var orderedOn: String
    var totalCents: Int
    var itemsCents: Int?
    var shippingCents = 0
    var taxCents = 0
    var discountCents = 0
    var note = ""

    private enum CodingKeys: CodingKey { case seller, orderedOn, totalCents, itemsCents, shippingCents, taxCents, discountCents, note }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if !keepsSeller { try container.encode(seller, forKey: .seller) }
        try container.encode(orderedOn, forKey: .orderedOn)
        try container.encode(totalCents, forKey: .totalCents)
        try container.encode(itemsCents, forKey: .itemsCents)
        try container.encode(shippingCents, forKey: .shippingCents)
        try container.encode(taxCents, forKey: .taxCents)
        try container.encode(discountCents, forKey: .discountCents)
        try container.encode(note, forKey: .note)
    }
}

nonisolated struct SubscriptionBody: Encodable, Sendable {
    var seller: String?
    var name: String?
    var bagsPerBox: Int?
    var priceCents: Int?
    var shippingCents: Int?
    var taxCents: Int?
    var active: Bool?
    var ended: Bool?
}

/// Which order a bag belongs to, as `POST` and `PATCH /bags` take it.
nonisolated struct OrderChoice: Encodable, Equatable, Sendable {
    var kind: String
    var id: Int?
    var seller: String?
    var subscriptionId: Int?
    var orderedOn: String?
    var totalCents: Int?
    var shippingCents: Int?
    var taxCents: Int?
    var discountCents: Int?

    static let none = OrderChoice(kind: "none")
    static func existing(_ id: Int) -> OrderChoice { OrderChoice(kind: "existing", id: id) }
}

/// The bag form's Order fields.
nonisolated struct OrderDraft: Equatable, Sendable {
    enum Selection: Hashable, Sendable {
        case none, new
        case existing(Int)
        case subscription(Int)
    }

    var selection = Selection.none
    var seller = ""
    var date = Date.now
    var total = ""
    var shipping = ""
    var tax = ""
    var discount = ""
    var itemPrice = ""

    init(orderID: Int? = nil, itemCents: Int? = nil) {
        selection = orderID.map(Selection.existing) ?? .none
        itemPrice = Money.input(itemCents)
    }

    var startsOrder: Bool {
        switch selection {
        case .new, .subscription: true
        case .none, .existing: false
        }
    }

    var itemCents: Int? { selection == .none ? nil : Money.parse(itemPrice).value }

    var problem: String? {
        if selection != .none, Money.parse(itemPrice) == .invalid {
            return String(localized: "Item price needs to be an amount like 22 or 22.50.")
        }
        guard startsOrder else { return nil }
        if selection == .new, seller.trimmed.isEmpty { return String(localized: "Name the seller you paid.") }
        if Money.parse(total) == .empty { return String(localized: "Enter what the order cost in total.") }
        let entries = [total, shipping, tax, discount].map(Money.parse)
        if entries.contains(.invalid) { return String(localized: "Amounts look like 6 or 6.50, with no minus sign.") }
        return Money.partsProblem(
            total: entries[0].value ?? 0, shipping: entries[1].value ?? 0, tax: entries[2].value ?? 0, discount: entries[3].value ?? 0
        )
    }

    var choice: OrderChoice {
        switch selection {
        case .none: .none
        case .existing(let id): .existing(id)
        case .new, .subscription:
            OrderChoice(
                kind: "new",
                seller: selection == .new ? seller.trimmed : nil,
                subscriptionId: { if case .subscription(let id) = selection { id } else { nil } }(),
                orderedOn: LocalDate.string(from: date),
                totalCents: Money.parse(total).value ?? 0,
                shippingCents: Money.parse(shipping).value ?? 0,
                taxCents: Money.parse(tax).value ?? 0,
                discountCents: Money.parse(discount).value ?? 0
            )
        }
    }

    /// Picking a subscription fills in its box's price.
    mutating func select(_ selection: Selection, from subscriptions: [Subscription]) {
        self.selection = selection
        date = .now
        total = ""; shipping = ""; tax = ""; discount = ""
        if case .subscription(let id) = selection, let sub = subscriptions.first(where: { $0.id == id }) {
            total = Money.input(sub.boxCents)
            shipping = Money.input(sub.shippingCents > 0 ? sub.shippingCents : nil)
            tax = Money.input(sub.taxCents > 0 ? sub.taxCents : nil)
        }
    }
}

/// What the bag form's Order picker offers, chosen as `orderChoices` does on the server.
nonisolated struct OrderChoices: Sendable {
    let orders: [OrderSummary]
    let subscriptions: [Subscription]
    let sellers: [String]

    init(orders all: [OrderSummary], subscriptions: [Subscription], current: Int?, today: String = LocalDate.today) {
        let since = LocalDate.parse(today)
            .flatMap { Calendar.current.date(byAdding: .day, value: -60, to: $0) }
            .map { LocalDate.string(from: $0) } ?? today
        orders = all
            .filter { $0.id == current || ($0.orderedOn >= since && ($0.open || !$0.box)) }
            .sorted { ($0.open ? 1 : 0, $0.orderedOn) > ($1.open ? 1 : 0, $1.orderedOn) }
        // An open box this month is offered as that box, so it isn't started twice.
        let started = Set(all.filter { $0.open && $0.orderedOn.prefix(7) == today.prefix(7) }.compactMap(\.subscriptionId))
        self.subscriptions = subscriptions.filter { $0.active && !started.contains($0.id) }
        sellers = Set(all.compactMap(\.seller) + subscriptions.map(\.seller))
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }
}

/// `GET /spend`.
nonisolated struct SpendReport: Decodable, Sendable {
    nonisolated struct Spend: Decodable, Sendable {
        nonisolated struct Month: Decodable, Identifiable, Sendable {
            let key: String
            let label: String
            let cents: Int
            var id: String { key }
        }
        nonisolated struct Seller: Decodable, Sendable { let name: String; let cents: Int }
        nonisolated struct Roaster: Decodable, Sendable { let name: String; let per100: Int; let bags: Int }
        nonisolated struct Kind: Decodable, Sendable { let orders: Int; let bags: Int; let per100: Int; let extrasShare: Double }
        nonisolated struct Best: Decodable, Sendable { let id: Int; let name: String; let costPer100GCents: Int? }

        let year: String
        let total: Int
        let orders: Int
        let pricedBags: Int
        let per100: Int
        let months: [Month]
        let sellers: [Seller]
        let roasters: [Roaster]
        let box: Kind
        let oneOff: Kind
        let best: Best?
    }

    let years: [String]
    let spend: Spend
}
