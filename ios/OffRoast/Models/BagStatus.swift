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
            return nil
        }
    }

    static func days(_ count: Int) -> String {
        count == 1 ? String(localized: "1 day") : String(localized: "\(count) days")
    }

    /// Where the coffee is from and how it was processed, as in "Honduras, Washed".
    /// Omits origin and process when the title is composed from those fields, showing only an unused region or farm.
    static func place(for bag: Bag, coffeeName: Bool) -> String {
        if bag.usesExplicitName(coffeeName: coffeeName) {
            return
                ([bag.origin?.name.trimmed].compactMap { $0?.isEmpty == false ? $0 : nil }
                + bag.processing.map { $0.name.trimmed }.filter { !$0.isEmpty })
                .joined(separator: ", ")
        }
        let composed = bag.composeTitle()
        guard !composed.usedExtra else { return "" }
        return [bag.region, bag.farm].compactMap { $0?.trimmed }.first { !$0.isEmpty } ?? ""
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
