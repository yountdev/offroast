import Foundation

/// The account settings the app shows, from `GET /settings`. Unknown keys are ignored.
nonisolated struct AccountSettings: Codable, Equatable, Sendable {
    var weeklyGrams: Int
    var upNextEnabled: Bool
    var showRoastLevel: Bool
    var coffeeNameEnabled: Bool

    static let weeklyGramsRange = 1...10_000
}

/// One changed setting for `PATCH /settings`; nil fields are left out of the request.
nonisolated struct AccountSettingsChange: Encodable, Sendable {
    var weeklyGrams: Int?
    var upNextEnabled: Bool?
    var showRoastLevel: Bool?
    var coffeeNameEnabled: Bool?
}

nonisolated struct Account: Decodable, Sendable {
    let email: String
    let timeZone: String
}
