import Foundation

/// Short status lines for a bag, kept apart from views so they can be tested.
nonisolated enum BagStatus {
    /// The line under a bag in a list, only when it says more than the bag's section and days do. An open bag past
    /// or near the end of its peak is the one to finish.
    static func listLine(for bag: Bag) -> String? {
        switch bag.state {
        case .open:
            return switch RestQueue.upNextReason(for: bag)?.urgency {
            case .fading: String(localized: "Past peak")
            case .peak: String(localized: "Late in peak")
            case nil: nil
            }
        case .frozen:
            return nil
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
