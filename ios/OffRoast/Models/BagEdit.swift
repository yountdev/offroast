import Foundation

nonisolated enum RoastLevel: String, Codable, CaseIterable, Identifiable, Sendable {
    case ultralight, extralight, light
    case mediumLight = "medium_light"
    case medium
    case mediumDark = "medium_dark"
    case dark

    var id: Self { self }

    var title: String {
        switch self {
        case .ultralight: String(localized: "Ultralight")
        case .extralight: String(localized: "Extralight")
        case .light: String(localized: "Light")
        case .mediumLight: String(localized: "Medium-light")
        case .medium: String(localized: "Medium")
        case .mediumDark: String(localized: "Medium-dark")
        case .dark: String(localized: "Dark")
        }
    }
}

extension RoastLevel {
    /// The lowest ground Agtron reading for the level, from the website's `AGTRON_RANGE`.
    private var agtronFloor: Int {
        switch self {
        case .ultralight: 120
        case .extralight: 108
        case .light: 95
        case .mediumLight: 80
        case .medium: 65
        case .mediumDark: 50
        case .dark: 0
        }
    }

    static func reading(agtron: Int) -> RoastLevel {
        allCases.first { agtron >= $0.agtronFloor } ?? .dark
    }
}

/// Everything the Edit Bag form changes, as plain values a form can bind to.
nonisolated struct BagEdit: Equatable, Sendable {
    var name: String
    var roaster: String
    var origin: String
    var region: String
    var producer: String
    var farm: String
    var amountG: Int?
    var roastDate: Date?
    var roastLevel: RoastLevel?
    var agtron: Int?
    var restDays: Int?
    var caffeine: Caffeine
    var decafMethod: String
    var productUrl: String
    var processing: [String]
    var varietals: [String]
    var openedOn: Date?
    var emptiedOn: Date?
    var tastingNotes: [String] = []

    /// A blank form for a new bag.
    init() {
        name = ""
        roaster = ""
        origin = ""
        region = ""
        producer = ""
        farm = ""
        amountG = 250
        roastDate = nil
        roastLevel = nil
        caffeine = .regular
        decafMethod = ""
        productUrl = ""
        processing = []
        varietals = []
        openedOn = nil
        emptiedOn = nil
    }

    /// The create request for this form. Frozen bags are created sealed and frozen, as on the website.
    func newBag(state: AddBagState) -> NewBag {
        func value(_ s: String) -> String? { s.trimmed.isEmpty ? nil : s.trimmed }
        var bag = NewBag()
        bag.name = name.trimmed
        bag.roaster = value(roaster)
        bag.origin = value(origin)
        bag.region = value(region)
        bag.producer = value(producer)
        bag.farm = value(farm)
        bag.productUrl = value(productUrl)
        bag.amountG = amountG ?? 0
        bag.roastDate = roastDate.map { LocalDate.string(from: $0) }
        bag.roastLevel = roastLevel?.rawValue
        bag.agtron = agtron
        bag.restDays = restDays
        bag.caffeine = caffeine
        bag.decafMethod = caffeine == .decaf ? value(decafMethod) : nil
        bag.processing = processing
        bag.varietals = varietals
        bag.tastingNotes = tastingNotes
        switch state {
        case .sealed: bag.state = .sealed
        case .open: bag.state = .open
        case .frozen:
            bag.state = .sealed
            bag.frozen = true
        }
        return bag
    }

    init(_ bag: Bag) {
        name = bag.name
        roaster = bag.roaster?.name ?? ""
        origin = bag.origin?.name ?? ""
        region = bag.region ?? ""
        producer = bag.producer ?? ""
        farm = bag.farm ?? ""
        amountG = bag.amountG
        roastDate = bag.roastDate.flatMap(LocalDate.parse)
        roastLevel = bag.roastLevel.flatMap(RoastLevel.init(rawValue:))
        agtron = bag.agtron
        restDays = bag.restDays
        caffeine = bag.caffeine
        decafMethod = bag.decafMethod ?? ""
        productUrl = bag.productUrl ?? ""
        processing = bag.processing.map(\.name)
        varietals = bag.varietals.map(\.name)
        openedOn = bag.openedOn.flatMap(LocalDate.parse)
        emptiedOn = bag.emptiedOn.flatMap(LocalDate.parse)
        tastingNotes = bag.tastingNotes.map(\.name)
    }

    /// Mirrors `hasBagIdentity` on the website: any identifying field lets the bag be saved.
    var isIdentifiable: Bool {
        [name, roaster, origin, region, producer, farm].contains { !$0.trimmed.isEmpty }
            || processing.contains { !$0.trimmed.isEmpty }
            || varietals.contains { !$0.trimmed.isEmpty }
    }

    /// Something the server will reject before it's sent.
    var problem: String? {
        guard let amountG, amountG > 0 else {
            return String(localized: "Weight needs to be a whole number of grams.")
        }
        if amountG > 100_000 {
            return String(localized: "Weight can be at most 100,000g.")
        }
        let url = productUrl.trimmed
        if !url.isEmpty, !(url.lowercased().hasPrefix("http://") || url.lowercased().hasPrefix("https://")) {
            return String(localized: "The product link needs to start with http:// or https://.")
        }
        if let agtron, !(0...150).contains(agtron) {
            return String(localized: "Agtron needs to be a whole number from 0 to 150.")
        }
        if let restDays, !(0...365).contains(restDays) {
            return String(localized: "Rest needs to be a whole number of days, up to 365.")
        }
        if let roastDate, let openedOn, openedOn < Calendar.current.startOfDay(for: roastDate) {
            return String(localized: "The bag can't be opened before it was roasted.")
        }
        if let openedOn, let emptiedOn, emptiedOn < Calendar.current.startOfDay(for: openedOn) {
            return String(localized: "The bag can't be finished before it was opened.")
        }
        return nil
    }

    /// Only what changed from `original`, with cleared fields sent as null.
    func patch(from original: BagEdit) -> BagPatch {
        var patch = BagPatch()
        func text(_ new: String, _ old: String, _ key: BagPatch.Key) {
            if new.trimmed != old.trimmed { patch.values[key] = new.trimmed.isEmpty ? .null : .string(new.trimmed) }
        }
        func date(_ new: Date?, _ old: Date?, _ key: BagPatch.Key) {
            let a = new.map { LocalDate.string(from: $0) }
            let b = old.map { LocalDate.string(from: $0) }
            if a != b { patch.values[key] = a.map(BagPatch.Value.string) ?? .null }
        }
        if name.trimmed != original.name.trimmed { patch.values[.name] = .string(name.trimmed) }
        text(roaster, original.roaster, .roaster)
        text(origin, original.origin, .origin)
        text(region, original.region, .region)
        text(producer, original.producer, .producer)
        text(farm, original.farm, .farm)
        text(productUrl, original.productUrl, .productUrl)
        if amountG != original.amountG, let amountG { patch.values[.amountG] = .int(amountG) }
        date(roastDate, original.roastDate, .roastDate)
        date(openedOn, original.openedOn, .openedOn)
        date(emptiedOn, original.emptiedOn, .emptiedOn)
        if roastLevel != original.roastLevel {
            patch.values[.roastLevel] = roastLevel.map { .string($0.rawValue) } ?? .null
        }
        if agtron != original.agtron { patch.values[.agtron] = agtron.map(BagPatch.Value.int) ?? .null }
        if restDays != original.restDays { patch.values[.restDays] = restDays.map(BagPatch.Value.int) ?? .null }
        if caffeine != original.caffeine { patch.values[.caffeine] = .string(caffeine.rawValue) }
        let method = caffeine == .decaf ? decafMethod : ""
        text(method, original.caffeine == .decaf ? original.decafMethod : "", .decafMethod)
        if processing != original.processing { patch.values[.processing] = .list(processing) }
        if varietals != original.varietals { patch.values[.varietals] = .list(varietals) }
        if tastingNotes != original.tastingNotes { patch.values[.tastingNotes] = .list(tastingNotes) }
        return patch
    }
}

/// A `PATCH /bags/:id` body: only the keys present are changed, and `.null` clears one.
nonisolated struct BagPatch: Encodable, Sendable {
    enum Key: String, CodingKey, Sendable {
        case name, roaster, origin, region, producer, farm, caffeine, processing, varietals, agtron
        case amountG = "amount_g"
        case roastDate = "roast_date"
        case roastLevel = "roast_level"
        case restDays = "rest_days"
        case decafMethod = "decaf_method"
        case productUrl = "product_url"
        case openedOn = "opened_on"
        case emptiedOn = "emptied_on"
        case today
        case tastingNotes = "tasting_notes"
    }

    enum Value: Equatable, Sendable {
        case string(String)
        case int(Int)
        case list([String])
        case null
    }

    var values: [Key: Value] = [:]
    var isEmpty: Bool { values.isEmpty }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: Key.self)
        for (key, value) in values {
            switch value {
            case .string(let s): try container.encode(s, forKey: key)
            case .int(let i): try container.encode(i, forKey: key)
            case .list(let l): try container.encode(l, forKey: key)
            case .null: try container.encodeNil(forKey: key)
            }
        }
        try container.encode(LocalDate.today, forKey: .today)
    }
}

extension String {
    nonisolated var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// `GET /options`, reduced to the names each picker offers, most used first.
nonisolated struct SavedNames: Decodable, Sendable {
    nonisolated struct Named: Decodable, Sendable {
        let name: String
        let bags: Int?
        var restMinDays: Int? = nil
    }
    nonisolated struct TagOption: Decodable, Sendable {
        let kind: String
        let name: String
        let bags: Int?
    }

    let roasters: [Named]
    let origins: [Named]
    let regions: [Named]
    let producers: [Named]
    let farms: [Named]
    let tags: [TagOption]
    /// The sizes the website offers for this member.
    var weightPresets: [Int]?

    static let empty = SavedNames(roasters: [], origins: [], regions: [], producers: [], farms: [], tags: [])

    static func names(_ list: [Named]) -> [String] {
        list.sorted { ($0.bags ?? 0) > ($1.bags ?? 0) }.map(\.name)
    }

    func tags(_ kind: String) -> [String] {
        tags.filter { $0.kind == kind }.sorted { ($0.bags ?? 0) > ($1.bags ?? 0) }.map(\.name)
    }

    func roasterRestDays(for roasterName: String) -> Int? {
        let trimmed = roasterName.trimmed
        guard !trimmed.isEmpty else { return nil }
        return roasters.first { $0.name.localizedCaseInsensitiveCompare(trimmed) == .orderedSame }?.restMinDays
    }
}

/// What a new bag starts as.
nonisolated enum AddBagState: String, CaseIterable, Identifiable, Sendable {
    case sealed, open, frozen
    var id: Self { self }
    var title: String {
        switch self {
        case .sealed: String(localized: "Sealed")
        case .open: String(localized: "Open")
        case .frozen: String(localized: "Frozen")
        }
    }
}

extension BagEdit {
    /// The size on the most bags, ties going to the newest, as the website ranks its presets.
    nonisolated static func usualWeight(in bags: [Bag]) -> Int? {
        Dictionary(grouping: bags, by: \.amountG)
            .filter { $0.value.count >= 2 }
            .max { a, b in
                (a.value.count, a.value.map(\.id).max() ?? 0) < (b.value.count, b.value.map(\.id).max() ?? 0)
            }?.key
    }
}
