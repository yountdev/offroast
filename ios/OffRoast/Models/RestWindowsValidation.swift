import Foundation

/// Pure validation for rest window settings, matching `restSettingsUpdate` in `src/shared/schemas.ts`.
nonisolated struct RestWindowsValidation: Equatable, Sendable {
    static let daysRange = 0...730
    static let decafRange = 0...90

    let levelErrors: [RoastLevel: String]
    let decafError: String?

    var isValid: Bool { levelErrors.isEmpty && decafError == nil }

    /// First validation message in display order, for VoiceOver announcements.
    var firstError: String? {
        for level in RoastLevel.allCases {
            if let message = levelErrors[level] { return message }
        }
        return decafError
    }

    func error(for level: RoastLevel) -> String? { levelErrors[level] }

    static func validate(
        windows: [String: RestConfig.Window],
        decaf: RestConfig.Decaf
    ) -> RestWindowsValidation {
        var levelErrors: [RoastLevel: String] = [:]
        for level in RoastLevel.allCases {
            guard let window = windows[level.rawValue] else {
                levelErrors[level] = String(localized: "\(level.title) rest window is missing.")
                continue
            }
            if let error = validate(window: window, for: level) {
                levelErrors[level] = error
            }
        }

        let decafError: String?
        if decafRange.contains(decaf.start) {
            decafError = nil
        } else {
            decafError = String(localized: "Enter a whole percentage from 0 to 90.")
        }

        return RestWindowsValidation(levelErrors: levelErrors, decafError: decafError)
    }

    private static func validate(window: RestConfig.Window, for level: RoastLevel) -> String? {
        if !daysRange.contains(window.ready) {
            return String(localized: "\(level.title) ready needs a whole number of days from 0 to 730.")
        }
        if !daysRange.contains(window.peakStart) {
            return String(localized: "\(level.title) peak from needs a whole number of days from 0 to 730.")
        }
        if window.peakStart < window.ready {
            return String(
                localized: "\(level.title) peak must start on or after day \(window.ready), when the coffee is ready."
            )
        }
        if !daysRange.contains(window.peakEnd) {
            return String(localized: "\(level.title) peak to needs a whole number of days from 0 to 730.")
        }
        if window.peakEnd < window.peakStart {
            return String(
                localized: "\(level.title) peak must end on or after day \(window.peakStart), when it starts."
            )
        }
        return nil
    }
}
