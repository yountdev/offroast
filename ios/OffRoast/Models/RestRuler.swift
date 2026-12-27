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
        guard let status = bag.rest, let daysRested = bag.daysRested, bag.state != .empty else { return nil }
        let window = status.window
        let stage = status.stage
        // Doses frozen (mode `doses`) are not in the bag payload, so only a fully frozen bag pauses the ruler.
        let frozen = bag.state == .frozen
        let peakDaysLeft = window.peakEnd + 1 - daysRested
        let peakEndingSoon = stage == .peak && !frozen && peakDaysLeft <= 7

        let line = frozen
            ? Self.frozenLabel(stage)
            : Self.sealedLine(stage: stage, daysToNext: status.daysToNext ?? 0, peakEndingSoon: peakEndingSoon)

        let urgency: UpNextReason.Urgency? = frozen ? nil : stage == .fading ? .fading : peakEndingSoon ? .peak : nil
        let fadingTail = max(14, Int((Double(window.peakEnd) * 0.35).rounded()))
        let scale = Double(max(window.peakEnd + fadingTail, daysRested, 1))
        let pct = { (day: Int) -> Double in min(1, max(0, Double(day) / scale)) }

        let nowText = frozen
            ? String(localized: "Paused at \(daysRested) days in freezer.")
            : String(localized: "Rested \(daysRested) days.")
        let label = "\(Self.stageText(stage)). Ready \(Self.approxMark(window.ready)), peak \(Self.approxRange(window.peakStart, window.peakEnd)). \(nowText)"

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

        self.line = line
        self.urgency = urgency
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

    static func approxMark(_ days: Int) -> String {
        if days <= 0 { return String(localized: "Day 0") }
        if days < 7 { return "~\(days)d" }
        return "~\(roundedWeeks(days))wk"
    }

    static func approxRange(_ start: Int, _ end: Int) -> String {
        if start < 7 && end < 7 {
            return start == end ? approxMark(start) : "~\(start)–\(end)d"
        }
        if start < 7 { return "~\(start)d–\(roundedWeeks(end))wk" }
        let a = roundedWeeks(start)
        let b = roundedWeeks(end)
        return a == b ? "~\(a)wk" : "~\(a)–\(b)wk"
    }

    private static func roundedWeeks(_ days: Int) -> Int {
        Int((Double(days) / 7).rounded())
    }

    private static func approxWeeks(_ days: Int) -> Int {
        max(1, roundedWeeks(days))
    }

    /// "about 2 weeks", matching the Up Next and list wording.
    private static func spelledWeeks(_ days: Int) -> String {
        let weeks = approxWeeks(days)
        return weeks == 1 ? String(localized: "about 1 week") : String(localized: "about \(weeks) weeks")
    }

    private static func stageText(_ stage: RestStage) -> String {
        switch stage {
        case .resting: String(localized: "Resting")
        case .ready: String(localized: "Ready")
        case .peak: String(localized: "In peak window")
        case .fading: String(localized: "Past peak window")
        }
    }

    private static func frozenLabel(_ stage: RestStage) -> String {
        switch stage {
        case .resting: String(localized: "Frozen, resting")
        case .ready: String(localized: "Frozen, ready")
        case .peak: String(localized: "Frozen, in peak")
        case .fading: String(localized: "Frozen, past peak")
        }
    }

    private static func sealedLine(stage: RestStage, daysToNext: Int, peakEndingSoon: Bool) -> String {
        switch stage {
        case .resting:
            daysToNext <= 7
                ? String(localized: "Ready this week")
                : String(localized: "Ready in \(spelledWeeks(daysToNext))")
        case .ready:
            daysToNext <= 7
                ? String(localized: "Peak this week")
                : String(localized: "Peak in \(spelledWeeks(daysToNext))")
        case .peak:
            peakEndingSoon ? String(localized: "Late in peak") : String(localized: "In peak window")
        case .fading:
            String(localized: "Past peak")
        }
    }

    private static func possessive(_ name: String) -> String {
        name.hasSuffix("s") || name.hasSuffix("S") ? "\(name)’" : "\(name)’s"
    }
}
