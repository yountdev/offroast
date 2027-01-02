import Foundation

nonisolated enum RestStage: String, Codable, Hashable, Sendable {
    case resting, ready, peak, fading
}

nonisolated struct RestWindow: Codable, Hashable, Sendable {
    let ready: Int
    let peakStart: Int
    let peakEnd: Int
    /// `bag`, `roaster` or `level`.
    var source: String?
}

nonisolated struct RestStatus: Codable, Hashable, Sendable {
    let stage: RestStage
    /// Days until the next stage, or nil once fading.
    let daysToNext: Int?
    let window: RestWindow
    var agtronAdjustment: Int?
    var decafAdjustment: Bool?
}

nonisolated struct UpNextReason: Equatable, Sendable {
    let text: String
    let urgency: Urgency?

    enum Urgency: Sendable {
        case peak, fading
    }
}

/// Ordering and labels for the bag queue, ported from `src/lib/rest-ui.ts`.
nonisolated enum RestQueue {
    /// Lower number = higher morning triage priority. Nil means the bag is not in the Action list.
    static func actionRank(_ bag: Bag) -> Int? {
        guard let status = bag.rest, let days = bag.daysRested, !bag.dosesFrozen else { return nil }
        guard bag.state == .open || bag.state == .sealed else { return nil }
        let stage = status.stage
        let peakEndingSoon = stage == .peak && status.window.peakEnd + 1 - days <= 7
        if bag.state == .open && stage == .fading { return 1 }
        if bag.state == .sealed && stage == .fading { return 2 }
        if bag.state == .sealed && peakEndingSoon { return 3 }
        if bag.state == .open && peakEndingSoon { return 4 }
        if bag.state == .sealed && stage == .peak { return 5 }
        return nil
    }

    /// Readiness sort rank for the Sealed view: fading, freeze soon, peak, ready, resting, unknown.
    static func sealedReadinessRank(_ bag: Bag) -> Int {
        guard let status = bag.rest, let days = bag.daysRested else { return 6 }
        switch status.stage {
        case .fading: return 1
        case .peak: return status.window.peakEnd + 1 - days <= 7 ? 2 : 3
        case .ready: return 4
        case .resting: return 5
        }
    }

    static func compareSealedByReadiness(_ a: Bag, _ b: Bag) -> Bool {
        let rankA = sealedReadinessRank(a)
        let rankB = sealedReadinessRank(b)
        if rankA != rankB { return rankA < rankB }
        // For resting bags, closest to ready first; otherwise most rested first.
        if a.rest?.stage == .resting && b.rest?.stage == .resting {
            return (a.rest?.daysToNext ?? Int.max) < (b.rest?.daysToNext ?? Int.max)
        }
        return (a.daysRested ?? -1) > (b.daysRested ?? -1)
    }

    /// Queue "All" order: open bags by urgency, then sealed by readiness, then frozen, most rested first.
    static func compareQueue(_ a: Bag, _ b: Bag) -> Bool {
        let stateA = queueStateOrder(a.state)
        let stateB = queueStateOrder(b.state)
        if stateA != stateB { return stateA < stateB }
        if a.state == .sealed { return compareSealedByReadiness(a, b) }
        if a.state == .open {
            let rankA = actionRank(a) ?? 9
            let rankB = actionRank(b) ?? 9
            if rankA != rankB { return rankA < rankB }
        }
        return (a.daysRested ?? -1) > (b.daysRested ?? -1)
    }

    static func upNextReason(for bag: Bag) -> UpNextReason? {
        guard let status = bag.rest else { return nil }
        let stage = status.stage
        let left = status.daysToNext
        if bag.state == .frozen {
            return UpNextReason(text: frozenLabel(stage), urgency: nil)
        }
        if bag.dosesFrozen {
            return UpNextReason(text: String(localized: "Doses frozen"), urgency: nil)
        }
        if stage == .fading {
            return UpNextReason(text: String(localized: "Past peak, drink soon"), urgency: .fading)
        }
        if stage == .peak {
            if let left, left <= 7 {
                return UpNextReason(text: String(localized: "In peak, \(inDays(left)) left"), urgency: .peak)
            }
            return UpNextReason(text: String(localized: "In peak window"), urgency: nil)
        }
        if stage == .ready {
            let text =
                if let left {
                    String(localized: "Ready, peak in \(inDays(left))")
                } else {
                    String(localized: "Ready")
                }
            return UpNextReason(text: text, urgency: nil)
        }
        let text =
            if let left {
                String(localized: "Ready in \(inDays(left))")
            } else {
                String(localized: "Resting")
            }
        return UpNextReason(text: text, urgency: nil)
    }

    /// The one sealed or frozen bag to open next: past peak, then at peak, then ready, then closest to ready.
    static func nextToOpen(_ bags: [Bag]) -> Bag? {
        let candidates = bags.filter { $0.state == .sealed || $0.state == .frozen }
        return candidates.min { a, b in
            let rankA = openRank(a)
            let rankB = openRank(b)
            if rankA != rankB { return rankA < rankB }
            if rankA == 1 || rankA == 5 {
                return (a.rest?.daysToNext ?? Int.max) < (b.rest?.daysToNext ?? Int.max)
            }
            return (a.daysRested ?? -1) > (b.daysRested ?? -1)
        }
    }

    private static func queueStateOrder(_ state: BagState) -> Int {
        switch state {
        case .open: return 0
        case .sealed: return 1
        case .frozen: return 2
        case .empty: return 3
        }
    }

    private static func openRank(_ bag: Bag) -> Int {
        guard let stage = bag.rest?.stage else { return 6 }
        let sealed = bag.state == .sealed
        switch stage {
        case .fading: return sealed ? 0 : 2
        case .peak: return sealed ? 1 : 2
        case .ready: return sealed ? 3 : 4
        case .resting: return 5
        }
    }

    private static func frozenLabel(_ stage: RestStage) -> String {
        switch stage {
        case .resting: return String(localized: "Frozen, resting")
        case .ready: return String(localized: "Frozen, ready")
        case .peak: return String(localized: "Frozen, in peak")
        case .fading: return String(localized: "Frozen, past peak")
        }
    }

    private static func inDays(_ n: Int) -> String {
        if n <= 7 {
            return n == 1 ? String(localized: "1 day") : String(localized: "\(n) days")
        }
        let weeks = Int((Double(n) / 7).rounded())
        return weeks == 1 ? String(localized: "about 1 week") : String(localized: "about \(weeks) weeks")
    }
}
