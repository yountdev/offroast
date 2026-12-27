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

/// Everything the Edit Bag form changes, as plain values a form can bind to.
nonisolated struct BagEdit: Equatable, Sendable {
    var name: String
    var roaster: String
    var origin: String
    var region: String
    var producer: String
    var farm: String
    var amountG: Int
    var roastDate: Date?
    var roastLevel: RoastLevel?
    var caffeine: Caffeine
    var decafMethod: String
    var productUrl: String
    var processing: [String]
    var varietals: [String]
    var openedOn: Date?
    var emptiedOn: Date?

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
        caffeine = bag.caffeine
        decafMethod = bag.decafMethod ?? ""
        productUrl = bag.productUrl ?? ""
        processing = bag.processing.map(\.name)
        varietals = bag.varietals.map(\.name)
        openedOn = bag.openedOn.flatMap(LocalDate.parse)
        emptiedOn = bag.emptiedOn.flatMap(LocalDate.parse)
    }

    /// Mirrors the server: a bag needs a name, origin, process, variety or roaster.
    var isIdentifiable: Bool {
        [name, roaster, origin].contains { !$0.trimmed.isEmpty } || !processing.isEmpty || !varietals.isEmpty
    }

    /// Something the server will reject before it's sent.
    var problem: String? {
        let url = productUrl.trimmed
        if !url.isEmpty, !(url.lowercased().hasPrefix("http://") || url.lowercased().hasPrefix("https://")) {
            return String(localized: "The product link needs to start with http:// or https://.")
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
            let a = new.map { LocalDate.string(from: $0) }, b = old.map { LocalDate.string(from: $0) }
            if a != b { patch.values[key] = a.map(BagPatch.Value.string) ?? .null }
        }
        if name.trimmed != original.name.trimmed { patch.values[.name] = .string(name.trimmed) }
        text(roaster, original.roaster, .roaster)
        text(origin, original.origin, .origin)
        text(region, original.region, .region)
        text(producer, original.producer, .producer)
        text(farm, original.farm, .farm)
        text(productUrl, original.productUrl, .productUrl)
        if amountG != original.amountG { patch.values[.amountG] = .int(amountG) }
        date(roastDate, original.roastDate, .roastDate)
        date(openedOn, original.openedOn, .openedOn)
        date(emptiedOn, original.emptiedOn, .emptiedOn)
        if roastLevel != original.roastLevel { patch.values[.roastLevel] = roastLevel.map { .string($0.rawValue) } ?? .null }
        if caffeine != original.caffeine { patch.values[.caffeine] = .string(caffeine.rawValue) }
        let method = caffeine == .decaf ? decafMethod : ""
        text(method, original.caffeine == .decaf ? original.decafMethod : "", .decafMethod)
        if processing != original.processing { patch.values[.processing] = .list(processing) }
        if varietals != original.varietals { patch.values[.varietals] = .list(varietals) }
        return patch
    }
}

/// A `PATCH /bags/:id` body: only the keys present are changed, and `.null` clears one.
nonisolated struct BagPatch: Encodable, Sendable {
    enum Key: String, CodingKey, Sendable {
        case name, roaster, origin, region, producer, farm, caffeine, processing, varietals
        case amountG = "amount_g", roastDate = "roast_date", roastLevel = "roast_level"
        case decafMethod = "decaf_method", productUrl = "product_url"
        case openedOn = "opened_on", emptiedOn = "emptied_on", today
    }

    enum Value: Equatable, Sendable {
        case string(String), int(Int), list([String]), null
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
    nonisolated struct Named: Decodable, Sendable { let name: String; let bags: Int? }
    nonisolated struct TagOption: Decodable, Sendable { let kind: String; let name: String; let bags: Int? }

    let roasters: [Named]
    let origins: [Named]
    let regions: [Named]
    let producers: [Named]
    let farms: [Named]
    let tags: [TagOption]

    static let empty = SavedNames(roasters: [], origins: [], regions: [], producers: [], farms: [], tags: [])

    static func names(_ list: [Named]) -> [String] {
        list.sorted { ($0.bags ?? 0) > ($1.bags ?? 0) }.map(\.name)
    }

    func tags(_ kind: String) -> [String] {
        tags.filter { $0.kind == kind }.sorted { ($0.bags ?? 0) > ($1.bags ?? 0) }.map(\.name)
    }
}
