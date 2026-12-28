import Foundation

/// Short status lines for a bag, kept apart from views so they can be tested.
nonisolated enum BagStatus {
    static func summary(for bag: Bag) -> String? {
        switch bag.state {
        case .open:
            bag.daysOpen.map { $0 == 0 ? String(localized: "Opened today") : String(localized: "Opened \(days($0)) ago") }
        case .sealed:
            bag.daysRested.map { $0 == 0 ? String(localized: "Roasted today") : String(localized: "\(days($0)) rested") }
        case .frozen:
            // All its time frozen, not only the current freeze.
            bag.daysFrozen.map { String(localized: "\(days($0)) in the freezer") }
        case .empty:
            nil
        }
    }

    /// What follows the state label on a bag's page, without repeating the state.
    static func chipDetail(for bag: Bag) -> String? {
        switch bag.state {
        case .open: bag.daysOpen.map { $0 == 0 ? String(localized: "since today") : String(localized: "for \(days($0))") }
        case .frozen: bag.daysFrozen.map { String(localized: "for \(days($0))") }
        case .sealed, .empty: nil
        }
    }

    /// The line under a bag in a list. An open bag past or near the end of its peak says so, since that's the one to finish.
    static func listLine(for bag: Bag) -> String? {
        switch bag.state {
        case .open:
            let summary = summary(for: bag)
            return switch RestQueue.upNextReason(for: bag)?.urgency {
            case .fading: summary.map { String(localized: "\($0), past peak") } ?? String(localized: "Past peak")
            case .peak: summary.map { String(localized: "\($0), late in peak") } ?? String(localized: "Late in peak")
            case nil: summary
            }
        case .frozen:
            return summary(for: bag)
        case .sealed:
            return RestQueue.upNextReason(for: bag)?.text
        case .empty:
            guard let finished = bag.emptiedOn.flatMap(LocalDate.parse)?.formatted(.dateTime.month().day()) else { return nil }
            guard let rest = bag.restAtOpen else { return String(localized: "Finished \(finished)") }
            return String(localized: "Opened at \(days(rest)), finished \(finished)")
        }
    }

    static func days(_ count: Int) -> String {
        count == 1 ? String(localized: "1 day") : String(localized: "\(count) days")
    }

    static func subtitle(for bag: Bag) -> String {
        // Slashes, like the website's "Roaster / Origin" line.
        [bag.roaster?.name, bag.origin?.name, bag.caffeine == .regular ? nil : bag.caffeine.title]
            .compactMap(\.self)
            .joined(separator: " / ")
    }
}

extension BagState {
    nonisolated var title: String {
        switch self {
        case .sealed: String(localized: "Sealed")
        case .frozen: String(localized: "Frozen")
        case .open: String(localized: "Open")
        case .empty: String(localized: "Finished")
        }
    }
}

extension Caffeine {
    nonisolated var title: String {
        switch self {
        case .regular: String(localized: "Regular")
        case .lowCaf: String(localized: "Low caf")
        case .decaf: String(localized: "Decaf")
        }
    }
}
