import Foundation

/// The account settings the app shows, from `GET /settings`. Unknown keys are ignored.
nonisolated struct AccountSettings: Codable, Equatable, Sendable {
    var weeklyGrams: Int
    var upNextEnabled: Bool
    var showRoastLevel: Bool
    var coffeeNameEnabled: Bool
    /// Roasters with this many bags or fewer are folded away on the Stats tab.
    var otherThreshold: Int? = nil
    var rewindEnabled: Bool? = nil
    /// Optional so settings cached before the app read it still decode.
    var priceTracking: Bool? = nil
    /// Optional so stats cached before the app read it still decode.
    var agtronEnabled: Bool? = nil
    var currency: String? = nil

    var showsAgtron: Bool {
        get { agtronEnabled ?? false }
        set { agtronEnabled = newValue }
    }

    /// The website's default is 2.
    var roasterCutoff: Int {
        get { otherThreshold ?? 2 }
        set { otherThreshold = newValue }
    }

    var showsRewind: Bool {
        get { rewindEnabled ?? true }
        set { rewindEnabled = newValue }
    }

    static let weeklyGramsRange = 1...10_000
}

/// One changed setting for `PATCH /settings`; nil fields are left out of the request.
nonisolated struct AccountSettingsChange: Encodable, Sendable {
    var weeklyGrams: Int?
    var upNextEnabled: Bool?
    var showRoastLevel: Bool?
    var rewindEnabled: Bool?
    var otherThreshold: Int?
    var coffeeNameEnabled: Bool?
    var priceTracking: Bool?
    var agtronEnabled: Bool?
    var currency: String?
}

nonisolated struct Account: Decodable, Sendable {
    let email: String
    let timeZone: String
}

/// `GET /stats`: what's on hand, how long it lasts, and the account settings.
nonisolated struct QueueStats: Codable, Equatable, Sendable {
    let gramsOnHand: Int
    let bagsOnHand: Int
    let weeklyGrams: Int
    let runwayWeeks: Double?
    let roasters: [RoasterCount]
    let settings: AccountSettings

    nonisolated struct RoasterCount: Codable, Equatable, Identifiable, Sendable {
        /// Nil for bags without a roaster.
        let id: Int?
        let name: String
        let counts: [String: Int]
        let total: Int
    }
}
