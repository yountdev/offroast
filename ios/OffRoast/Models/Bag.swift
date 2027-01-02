import Foundation

nonisolated enum BagState: String, Codable, CaseIterable, Sendable {
    case sealed, frozen, open, empty
}

nonisolated enum Caffeine: String, Codable, CaseIterable, Sendable {
    case regular
    case lowCaf = "low_caf"
    case decaf
}

nonisolated struct NamedRef: Codable, Hashable, Sendable {
    let id: Int
    let name: String
}

nonisolated struct Tag: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    let name: String
    /// An identifier such as `stone`, not a color. Unknown values mean no family.
    let family: String?
}

nonisolated struct Freeze: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    let startedOn: String
    let endedOn: String?
    /// Optional so bags cached before the app read these still decode.
    var stateBefore: BagState? = nil
    var mode: String? = nil
}

/// A bag as `/bags` returns it. New fields can appear at any time, so everything not always sent is optional.
nonisolated struct Bag: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    let name: String
    let state: BagState
    let caffeine: Caffeine
    let decafMethod: String?
    let productUrl: String?
    let imageKey: String?
    /// Why the server couldn't take a photo from the product page, until it gets one.
    var imageScrapeError: String? = nil
    let roaster: NamedRef?
    let origin: NamedRef?
    let region: String?
    let producer: String?
    let farm: String?
    let amountG: Int
    let roastDate: String?
    let roastLevel: String?
    /// Ground Agtron reading. Sent whether or not the member shows it.
    var agtron: Int? = nil
    let restDays: Int?
    let roasterRestDays: Int?
    let openedOn: String?
    let emptiedOn: String?
    let processing: [Tag]
    let varietals: [Tag]
    let tastingNotes: [Tag]
    let freezes: [Freeze]?
    let daysRested: Int?
    let daysOpen: Int?
    let daysFrozen: Int?
    /// Days rested when the bag was opened, without the time it was frozen.
    let restAtOpen: Int?
    /// Where the bag is in its rest window. Nil when rest windows are off or the roast date is unknown.
    let rest: RestStatus?
    var createdAt: String? = nil
    var orderId: Int? = nil
    var itemCents: Int? = nil

    /// The day some of an open bag went into the freezer as single doses, while they're still there.
    var dosesSince: String? { freezes?.first { $0.mode == "doses" && $0.endedOn == nil }?.startedOn }
    var dosesFrozen: Bool { dosesSince != nil }

    /// True when this bag renders its stored explicit name rather than a composed title.
    func usesExplicitName(coffeeName: Bool) -> Bool {
        coffeeName && !name.trimmed.isEmpty
    }

    /// Structured-field composition matching `composeTitle` in `src/shared/bag-title.ts`.
    func composeTitle() -> (text: String, usedExtra: Bool, usedRoaster: Bool) {
        let trimmedName = name.trimmed
        let origin = origin?.name.trimmed ?? ""
        let processPart = processing.map { $0.name.trimmed }.filter { !$0.isEmpty }.joined(separator: ", ")
        let varietyPart = varietals.map { $0.name.trimmed }.filter { !$0.isEmpty }.joined(separator: ", ")
        let extra = [region, farm, producer].compactMap { $0?.trimmed }.first { !$0.isEmpty } ?? ""

        if processPart.isEmpty, varietyPart.isEmpty, !origin.isEmpty, !extra.isEmpty {
            return ("\(origin), \(extra)", true, false)
        }

        let core = [processPart, origin, varietyPart].filter { !$0.isEmpty }.joined(separator: " ")
        if !core.isEmpty { return (core, false, false) }

        if !extra.isEmpty { return (extra, true, false) }

        let roaster = roaster?.name.trimmed ?? ""
        if !roaster.isEmpty { return (roaster, false, true) }

        return (trimmedName.isEmpty ? String(localized: "Untitled bag") : trimmedName, false, false)
    }

    /// Composed title from structured fields: "[Process] [Origin] [Variety]", with clean fallbacks.
    var composedTitle: String { composeTitle().text }

    /// Mirrors the website's `bagTitle`: the explicit name when Coffee Name is on, else the composed title.
    func title(coffeeName: Bool) -> String {
        usesExplicitName(coffeeName: coffeeName) ? name.trimmed : composedTitle
    }

    /// The title with its roaster, for messages that don't show the roaster separately.
    func fullTitle(coffeeName: Bool) -> String {
        Self.prefixing(title(coffeeName: coffeeName), roaster: roaster?.name)
    }

    /// The website's `bagFullTitle`.
    static func prefixing(_ title: String, roaster: String?) -> String {
        guard let roaster = roaster?.trimmingCharacters(in: .whitespacesAndNewlines), !roaster.isEmpty else {
            return title
        }
        let lowerTitle = title.localizedLowercase
        let lowerRoaster = roaster.localizedLowercase
        if lowerTitle == lowerRoaster || lowerTitle.hasPrefix(lowerRoaster + " ") { return title }
        return "\(roaster) \(title)"
    }

    var isOnHand: Bool { state != .empty }
}

nonisolated struct BagNote: Codable, Hashable, Identifiable, Sendable {
    static let maxLength = 5_000
    static let maxPerBag = 100

    let id: Int
    let body: String
    let createdAt: String

    /// `created_at` is ISO 8601 in UTC, with milliseconds (`2026-12-27T16:28:00.063Z`). Older rows may lack them.
    var created: Date? {
        (try? Date(createdAt, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(createdAt, strategy: .iso8601))
    }
}

/// A `POST /bags` body. Empty text is left out, so the server applies its defaults.
nonisolated struct NewBag: Encodable, Sendable {
    var name = ""
    var roaster: String?
    var origin: String?
    var region: String?
    var producer: String?
    var farm: String?
    var productUrl: String?
    /// Set when a photo is coming from the phone, so the server doesn't fetch the shop's.
    var skipImageScrape: Bool?
    var amountG = 250
    var roastDate: String?
    var roastLevel: String?
    var agtron: Int?
    var restDays: Int?
    var state: BagState = .sealed
    var frozen: Bool?
    var caffeine: Caffeine = .regular
    var decafMethod: String?
    var processing: [String] = []
    var varietals: [String] = []
    var tastingNotes: [String] = []
    var order: OrderChoice?
    var itemCents: Int?
    var today: String = LocalDate.today

    /// The server refuses a bag with nothing to identify it; mirrors `hasBagIdentity` on the website.
    var isIdentifiable: Bool {
        [name, roaster ?? "", origin ?? "", region ?? "", producer ?? "", farm ?? ""].contains { !$0.trimmed.isEmpty }
            || processing.contains { !$0.trimmed.isEmpty }
            || varietals.contains { !$0.trimmed.isEmpty }
    }
}

extension Bag {
    /// Whether a search matches the bag's active title, roaster, origin, region, producer, farm, process, variety or tasting notes.
    nonisolated func matches(_ query: String, coffeeName: Bool) -> Bool {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return true }
        let fields: [String?] = [title(coffeeName: coffeeName), roaster?.name, origin?.name, region, producer, farm]
        let tags = (processing + varietals + tastingNotes).map(\.name)
        return (fields.compactMap(\.self) + tags).contains { $0.localizedStandardContains(query) }
    }
}
