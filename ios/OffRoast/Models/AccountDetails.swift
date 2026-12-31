import Foundation

/// `GET /account`.
nonisolated struct AccountDetails: Decodable, Sendable {
    var email: String
    var timeZone: String
    var deletingAt: String?
    var sessions: [DeviceSession]
    let activity: [Event]

    nonisolated struct DeviceSession: Decodable, Identifiable, Equatable, Sendable {
        let id: String
        let label: String?
        let lastUsedAt: String
        let current: Bool
    }

    nonisolated struct Event: Decodable, Sendable {
        let kind: String
        let label: String?
        let at: String

        var title: String {
            switch kind {
            case "signin_passkey": String(localized: "Signed in with a passkey")
            case "signin_email": String(localized: "Signed in by email")
            case "passkey_added": String(localized: "Added a passkey")
            case "passkey_removed": String(localized: "Removed a passkey")
            case "email_changed": String(localized: "Changed email")
            case "deletion_started": String(localized: "Started deleting the account")
            case "deletion_canceled": String(localized: "Kept the account")
            default: String(localized: "Account activity")
            }
        }
    }

    /// A server timestamp written out in the account's time zone, as the website does.
    func formatted(
        _ timestamp: String, date: Date.FormatStyle.DateStyle = .abbreviated,
        time: Date.FormatStyle.TimeStyle = .omitted
    ) -> String {
        Self.formatted(timestamp, timeZone: timeZone, date: date, time: time)
    }

    static func formatted(
        _ timestamp: String, timeZone: String, date: Date.FormatStyle.DateStyle,
        time: Date.FormatStyle.TimeStyle = .omitted
    ) -> String {
        guard let value = parse(timestamp) else { return timestamp }
        var style = Date.FormatStyle(date: date, time: time)
        style.timeZone = TimeZone(identifier: timeZone) ?? .current
        return value.formatted(style)
    }

    static func parse(_ timestamp: String) -> Date? {
        (try? Date(timestamp, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(timestamp, strategy: .iso8601))
    }
}
