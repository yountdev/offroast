import Foundation

/// The rest ruler for one bag, ported from `rulerView` in `src/lib/rest-ui.ts`. Fractions run 0...1 along the bar.
nonisolated struct RestRuler: Equatable, Sendable {
    let line: String
    let urgency: UpNextReason.Urgency?
    let isPaused: Bool
    let isFading: Bool
    let scale: Double
    let readyStart: Double
    let peakStart: Double
    let peakEnd: Double
    let now: Double
    let label: String
    let source: String
    /// Days rested when the bag is ready, and when its peak starts and ends, for the ruler's legend.
    let readyDay: Int
    let peakStartDay: Int
    let peakEndDay: Int

    var isUrgent: Bool { urgency != nil }

    init?(bag: Bag, showLevel: Bool = true) {
        guard let status = bag.rest, let daysRested = bag.daysRested, bag.state != .empty,
            let reason = RestQueue.upNextReason(for: bag)
        else { return nil }
        let window = status.window
        let stage = status.stage
        // Frozen doses don't pause the ruler; only a fully frozen bag does.
        let frozen = bag.state == .frozen
        let fadingTail = max(14, Int((Double(window.peakEnd) * 0.35).rounded()))
        let scale = Double(max(window.peakEnd + fadingTail, daysRested, 1))
        let pct = { (day: Int) -> Double in min(1, max(0, Double(day) / scale)) }

        let peak =
            window.peakStart == window.peakEnd
            ? String(localized: "peak day \(window.peakStart)")
            : String(localized: "peak days \(window.peakStart) to \(window.peakEnd)")
        let nowText =
            frozen
            ? String(localized: "Paused at \(BagStatus.days(daysRested)) in the freezer.")
            : String(localized: "Rested \(BagStatus.days(daysRested)).")
        let label = String(localized: "Ready from day \(window.ready), \(peak). \(nowText)")

        let roasterName = bag.roaster?.name ?? String(localized: "the roaster")
        var source: String
        if window.source == "bag" {
            source = String(localized: "From this bag’s \(window.ready)-day rest")
        } else if window.source == "roaster" {
            if let roasterRestDays = bag.roasterRestDays {
                source = String(localized: "From \(Self.possessive(roasterName)) \(roasterRestDays)-day rest")
            } else {
                source = String(localized: "From \(Self.possessive(roasterName)) minimum rest")
            }
        } else if showLevel {
            let level = bag.roastLevel.flatMap(RoastLevel.init(rawValue:))?.title.lowercased() ?? ""
            source = String(localized: "From the \(level) window")
        } else {
            source = String(localized: "From your rest window settings")
        }
        if let agtron = status.agtronAdjustment {
            source += String(localized: ", adjusted for Agtron \(agtron)")
        }
        if status.decafAdjustment == true {
            source += String(localized: ", shortened for decaf")
        }

        // The list and Up Next say it the same way.
        line = reason.text
        urgency = reason.urgency
        self.isPaused = frozen
        self.isFading = stage == .fading
        self.scale = scale
        self.readyStart = pct(window.ready)
        self.peakStart = pct(window.peakStart)
        self.peakEnd = pct(window.peakEnd + 1)
        self.now = pct(daysRested)
        self.label = label
        self.source = source
        self.readyDay = window.ready
        self.peakStartDay = window.peakStart
        self.peakEndDay = window.peakEnd
    }

    /// Guidance shown when a rested bag can't display a rest ruler because it has no roast level.
    static func missingRoastLevelGuidance(for bag: Bag, restWindowsEnabled: Bool) -> String? {
        guard restWindowsEnabled, bag.state != .empty, bag.daysRested != nil, bag.roastLevel == nil else {
            return nil
        }
        return String(localized: "Add a roast level in Edit to show a rest window.")
    }

    private static func possessive(_ name: String) -> String {
        name.hasSuffix("s") || name.hasSuffix("S") ? "\(name)’" : "\(name)’s"
    }
}
