import Foundation

/// Editable draft for rest window settings, keeping cleared fields visually blank while typing.
nonisolated struct RestWindowsDraft: Equatable, Sendable {
    nonisolated struct Window: Equatable, Sendable {
        var ready: Int?
        var peakStart: Int?
        var peakEnd: Int?

        init(ready: Int?, peakStart: Int?, peakEnd: Int?) {
            self.ready = ready
            self.peakStart = peakStart
            self.peakEnd = peakEnd
        }

        init(_ window: RestConfig.Window) {
            ready = window.ready
            peakStart = window.peakStart
            peakEnd = window.peakEnd
        }

        var resolved: RestConfig.Window? {
            guard let ready, let peakStart, let peakEnd else { return nil }
            return RestConfig.Window(ready: ready, peakStart: peakStart, peakEnd: peakEnd)
        }
    }

    var windows: [String: Window]
    var decafStart: Int?

    init(windows: [String: Window] = [:], decafStart: Int? = nil) {
        self.windows = windows
        self.decafStart = decafStart
    }

    init(config: RestConfig) {
        self.init(windows: config.windows, decaf: config.decaf)
    }

    init(windows: [String: RestConfig.Window], decaf: RestConfig.Decaf) {
        self.windows = windows.mapValues(Window.init)
        decafStart = decaf.start
    }

    /// Whether the draft differs from the saved config. Always false while rest windows are disabled.
    func isChanged(from saved: RestConfig?, enabled: Bool) -> Bool {
        guard enabled, let saved else { return false }
        return self != RestWindowsDraft(config: saved)
    }

    /// Converts a complete draft into API payload types, or returns `nil` if any required value is missing.
    var resolved: (windows: [String: RestConfig.Window], decaf: RestConfig.Decaf)? {
        guard let decafStart else { return nil }
        var resolvedWindows: [String: RestConfig.Window] = [:]
        resolvedWindows.reserveCapacity(windows.count)
        for (key, window) in windows {
            guard let resolvedWindow = window.resolved else { return nil }
            resolvedWindows[key] = resolvedWindow
        }
        guard RoastLevel.allCases.allSatisfy({ resolvedWindows[$0.rawValue] != nil }) else { return nil }
        return (resolvedWindows, RestConfig.Decaf(start: decafStart))
    }
}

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
        validate(draft: RestWindowsDraft(windows: windows, decaf: decaf))
    }

    static func validate(draft: RestWindowsDraft) -> RestWindowsValidation {
        var levelErrors: [RoastLevel: String] = [:]
        for level in RoastLevel.allCases {
            guard let window = draft.windows[level.rawValue] else {
                levelErrors[level] = String(localized: "\(level.title) rest window is missing.")
                continue
            }
            if let error = validate(window: window, for: level) {
                levelErrors[level] = error
            }
        }

        let decafError: String?
        if let decafStart = draft.decafStart, decafRange.contains(decafStart) {
            decafError = nil
        } else {
            decafError = String(localized: "Enter a whole percentage from 0 to 90.")
        }

        return RestWindowsValidation(levelErrors: levelErrors, decafError: decafError)
    }

    private static func validate(window: RestWindowsDraft.Window, for level: RoastLevel) -> String? {
        guard let ready = window.ready, daysRange.contains(ready) else {
            return String(localized: "\(level.title) ready needs a whole number of days from 0 to 730.")
        }
        guard let peakStart = window.peakStart, daysRange.contains(peakStart) else {
            return String(localized: "\(level.title) peak from needs a whole number of days from 0 to 730.")
        }
        if peakStart < ready {
            return String(
                localized: "\(level.title) peak must start on or after day \(ready), when the coffee is ready."
            )
        }
        guard let peakEnd = window.peakEnd, daysRange.contains(peakEnd) else {
            return String(localized: "\(level.title) peak to needs a whole number of days from 0 to 730.")
        }
        if peakEnd < peakStart {
            return String(
                localized: "\(level.title) peak must end on or after day \(peakStart), when it starts."
            )
        }
        return nil
    }
}
