import Foundation

/// The account's currency, formatted and read as the website does (`src/shared/cost.ts`).
/// Amounts are in the currency's smallest unit: cents for dollars, whole yen for yen.
nonisolated enum Money {
    static let currencies: [(code: String, name: String)] = [
        ("USD", "US Dollar"), ("EUR", "Euro"), ("GBP", "British Pound"), ("CAD", "Canadian Dollar"),
        ("AUD", "Australian Dollar"), ("JPY", "Japanese Yen"), ("CHF", "Swiss Franc"), ("SEK", "Swedish Krona"),
        ("NOK", "Norwegian Krone"), ("DKK", "Danish Krone"), ("NZD", "New Zealand Dollar"), ("SGD", "Singapore Dollar"),
        ("KRW", "South Korean Won"), ("HKD", "Hong Kong Dollar"), ("MXN", "Mexican Peso"), ("BRL", "Brazilian Real"),
        ("PLN", "Polish Zloty"),
    ]

    /// Kept between launches, so amounts read right before the settings arrive.
    static var currency: String {
        get { UserDefaults.standard.string(forKey: "currency") ?? "USD" }
        set { UserDefaults.standard.set(newValue, forKey: "currency") }
    }

    static func decimals(_ code: String = currency) -> Int { ["JPY", "KRW"].contains(code) ? 0 : 2 }

    static func crossesDecimalBoundary(from previous: String, to next: String) -> Bool {
        decimals(previous) != decimals(next)
    }

    /// Smallest units in one of the currency: 100 cents to the dollar, 1 yen to the yen.
    static func factor(_ code: String = currency) -> Int { decimals(code) == 0 ? 1 : 100 }

    private static func style(_ code: String, digits: Int) -> Decimal.FormatStyle.Currency {
        Decimal.FormatStyle.Currency(code: code, locale: Locale(identifier: "en_US")).precision(.fractionLength(digits))
    }

    static func format(_ cents: Int, whole: Bool = false, currency code: String = currency) -> String {
        let factor = factor(code)
        let digits = whole && cents % factor == 0 ? 0 : decimals(code)
        return (Decimal(cents) / Decimal(factor)).formatted(style(code, digits: digits))
    }

    /// "$", "€", "CA$" and so on.
    static func symbol(_ code: String = currency) -> String {
        Decimal(0).formatted(style(code, digits: 0)).filter { !$0.isNumber }.trimmed
    }

    enum Entry: Equatable {
        case empty, invalid
        case cents(Int)

        var value: Int? { if case .cents(let value) = self { value } else { nil } }
    }

    /// "6,50" means 6.50 and "1,250" means 1250.
    static func parse(_ text: String, currency code: String = currency) -> Entry {
        var t = text.trimmed
        for mark in [code, symbol(code), "$", "¥", "￥", "₩"] {
            if t.hasPrefix(mark) { t = String(t.dropFirst(mark.count)).trimmed }
            if t.hasSuffix(mark) { t = String(t.dropLast(mark.count)).trimmed }
        }
        if t.wholeMatch(of: /\d{1,3}(,\d{3})+(\.\d{1,2})?/) != nil {
            t = t.replacing(",", with: "")
        } else if decimals(code) > 0, t.wholeMatch(of: /\d*,\d{1,2}/) != nil {
            t = t.replacing(",", with: ".")
        }
        if t.isEmpty { return .empty }
        let pattern = decimals(code) == 0 ? /\d+()?/ : /\d+(\.\d{0,2})?|\.\d{1,2}/
        guard t.wholeMatch(of: pattern) != nil, let number = Double(t) else { return .invalid }
        let cents = (number * Double(factor(code))).rounded()
        return cents <= 10_000_000 ? .cents(Int(cents)) : .invalid
    }

    static func input(_ cents: Int?, currency code: String = currency) -> String {
        guard let cents else { return "" }
        let factor = factor(code)
        return cents % factor == 0 ? String(cents / factor) : String(format: "%d.%02d", cents / factor, cents % factor)
    }

    static func partsProblem(total: Int, shipping: Int, tax: Int, discount: Int) -> String? {
        shipping + tax > total + discount
            ? String(localized: "Shipping and tax come to more than the total charged.") : nil
    }

    static func itemPriceProblem(currency code: String = currency) -> String {
        if decimals(code) == 0 {
            String(localized: "Item price needs to be a whole number like 2200.")
        } else {
            String(localized: "Item price needs to be an amount like 22 or 22.50.")
        }
    }

    static func amountProblem(example whole: Int = 6, currency code: String = currency) -> String {
        if decimals(code) == 0 {
            String(localized: "Amounts need to be whole numbers like \(String(whole * 100)), with no minus sign.")
        } else {
            String(localized: "Amounts look like \(whole) or \(whole).50, with no minus sign.")
        }
    }

    static func grams(_ value: Int) -> String {
        Rewind.grams(value)
    }

    static func date(_ value: Date) -> String {
        value.formatted(.dateTime.month().day().year())
    }

    static func date(_ value: String) -> String {
        LocalDate.parse(value).map { date($0) } ?? value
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

    var billing: String { billing(currency: Money.currency) }

    func billing(currency code: String) -> String {
        let bags =
            bagsPerBox == 1 ? String(localized: "1 bag per box") : String(localized: "\(bagsPerBox) bags per box")
        var extras: [String] = []
        if shippingCents > 0 {
            extras.append(String(localized: "\(Money.format(shippingCents, whole: true, currency: code)) shipping"))
        }
        if taxCents > 0 {
            extras.append(String(localized: "\(Money.format(taxCents, whole: true, currency: code)) tax"))
        }
        let price = Money.format(priceCents, whole: true, currency: code)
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

    var summary: String { summary(currency: Money.currency) }

    func summary(currency code: String) -> String {
        let count =
            if bags.isEmpty {
                String(localized: "No bags")
            } else if missing > 0 {
                String(localized: "\(bags.count) of \(expected) bags added")
            } else {
                bags.count == 1 ? String(localized: "1 bag") : String(localized: "\(bags.count) bags")
            }
        return "\(count), \(Money.format(totalCents, whole: true, currency: code))"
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

    private enum CodingKeys: CodingKey {
        case seller, orderedOn, totalCents, itemsCents, shippingCents, taxCents, discountCents, note
    }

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

    init(orderID: Int? = nil, itemCents: Int? = nil, currency code: String = Money.currency) {
        selection = orderID.map(Selection.existing) ?? .none
        itemPrice = Money.input(itemCents, currency: code)
    }

    var startsOrder: Bool {
        switch selection {
        case .new, .subscription: true
        case .none, .existing: false
        }
    }

    var itemCents: Int? { itemCents(currency: Money.currency) }

    func itemCents(currency code: String) -> Int? {
        selection == .none ? nil : Money.parse(itemPrice, currency: code).value
    }

    var problem: String? { problem(currency: Money.currency) }

    func problem(currency code: String) -> String? {
        if selection != .none, Money.parse(itemPrice, currency: code) == .invalid {
            return Money.itemPriceProblem(currency: code)
        }
        guard startsOrder else { return nil }
        if selection == .new, seller.trimmed.isEmpty { return String(localized: "Name the seller you paid.") }
        if Money.parse(total, currency: code) == .empty {
            return String(localized: "Enter what the order cost in total.")
        }
        let entries = [total, shipping, tax, discount].map { Money.parse($0, currency: code) }
        if entries.contains(.invalid) { return Money.amountProblem(example: 6, currency: code) }
        return Money.partsProblem(
            total: entries[0].value ?? 0, shipping: entries[1].value ?? 0, tax: entries[2].value ?? 0,
            discount: entries[3].value ?? 0
        )
    }

    var choice: OrderChoice { choice(currency: Money.currency) }

    func choice(currency code: String) -> OrderChoice {
        switch selection {
        case .none: .none
        case .existing(let id): .existing(id)
        case .new, .subscription:
            OrderChoice(
                kind: "new",
                seller: selection == .new ? seller.trimmed : nil,
                subscriptionId: { if case .subscription(let id) = selection { id } else { nil } }(),
                orderedOn: LocalDate.string(from: date),
                totalCents: Money.parse(total, currency: code).value ?? 0,
                shippingCents: Money.parse(shipping, currency: code).value ?? 0,
                taxCents: Money.parse(tax, currency: code).value ?? 0,
                discountCents: Money.parse(discount, currency: code).value ?? 0
            )
        }
    }

    /// Picking a subscription fills in its box's price.
    mutating func select(
        _ selection: Selection, from subscriptions: [Subscription], currency code: String = Money.currency
    ) {
        self.selection = selection
        date = .now
        total = ""
        shipping = ""
        tax = ""
        discount = ""
        if case .subscription(let id) = selection, let sub = subscriptions.first(where: { $0.id == id }) {
            total = Money.input(sub.boxCents, currency: code)
            shipping = Money.input(sub.shippingCents > 0 ? sub.shippingCents : nil, currency: code)
            tax = Money.input(sub.taxCents > 0 ? sub.taxCents : nil, currency: code)
        }
    }
}

/// What the bag form's Order picker offers, chosen as `orderChoices` does on the server.
nonisolated struct OrderChoices: Sendable {
    let orders: [OrderSummary]
    let subscriptions: [Subscription]
    let sellers: [String]

    init(orders all: [OrderSummary], subscriptions: [Subscription], current: Int?, today: String = LocalDate.today) {
        let since =
            LocalDate.parse(today)
            .flatMap { Calendar.current.date(byAdding: .day, value: -60, to: $0) }
            .map { LocalDate.string(from: $0) } ?? today
        orders =
            all
            .filter { $0.id == current || ($0.orderedOn >= since && ($0.open || !$0.box)) }
            .sorted { ($0.open ? 1 : 0, $0.orderedOn) > ($1.open ? 1 : 0, $1.orderedOn) }
        // An open box this month is offered as that box, so it isn't started twice.
        let started = Set(
            all.filter { $0.open && $0.orderedOn.prefix(7) == today.prefix(7) }.compactMap(\.subscriptionId))
        self.subscriptions = subscriptions.filter { $0.active && !started.contains($0.id) }
        sellers = Set(all.compactMap(\.seller) + subscriptions.map(\.seller))
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }
}

/// `GET /spend`.
nonisolated struct SpendReport: Decodable, Sendable {
    nonisolated struct Spend: Decodable, Equatable, Sendable {
        nonisolated struct Month: Decodable, Equatable, Identifiable, Sendable {
            let key: String
            let label: String
            let cents: Int
            var id: String { key }
        }
        nonisolated struct Seller: Decodable, Equatable, Sendable {
            let name: String
            let cents: Int
        }
        nonisolated struct Roaster: Decodable, Equatable, Sendable {
            let name: String
            let cents: Int
            let per100: Int
            let bags: Int
        }
        nonisolated struct Kind: Decodable, Equatable, Sendable {
            let orders: Int
            let bags: Int
            let per100: Int
            let extrasShare: Double
        }
        nonisolated struct Best: Decodable, Equatable, Sendable {
            let id: Int
            let name: String
            let costCents: Int
            let costPer100GCents: Int?
        }

        let year: String
        let total: Int
        let orders: Int
        let pricedBags: Int
        let per100: Int
        let months: [Month]
        let sellers: [Seller]
        let roasterSpend: [Roaster]
        let roasters: [Roaster]
        let box: Kind
        let oneOff: Kind
        let best: Best?
        let priciest: Best?
    }

    let years: [String]
    let spend: Spend
}
