import Foundation

/// What can be done to a bag from its row or its detail screen.
nonisolated enum BagAction: String, CaseIterable, Identifiable, Sendable {
    case open, freeze, thaw, finish, putBack, seal, freezeDoses, thawDoses, delete

    var id: Self { self }

    /// In the website's order. The first is the bag's main next step.
    static func available(for state: BagState, dosesFrozen: Bool = false) -> [BagAction] {
        switch state {
        case .sealed: [.open, .freeze, .finish, .delete]
        case .open where dosesFrozen: [.finish, .thawDoses, .delete]
        case .open: [.finish, .freeze, .freezeDoses, .seal, .delete]
        case .frozen: [.thaw, .delete]
        case .empty: [.putBack, .seal, .delete]
        }
    }

    static func available(for bag: Bag) -> [BagAction] {
        available(for: bag.state, dosesFrozen: bag.dosesFrozen)
    }

    /// Delete first, so it sits at the edge as it does across iOS.
    static func trailingSwipes(_ actions: [BagAction]) -> [BagAction] {
        return [.delete, .freeze].filter { actions.dropFirst().contains($0) }
    }

    var title: String {
        switch self {
        case .open: String(localized: "Open")
        case .freeze: String(localized: "Freeze")
        case .thaw: String(localized: "Thaw")
        case .finish: String(localized: "Finish")
        case .putBack: String(localized: "Reopen")
        case .seal: String(localized: "Mark Sealed")
        case .freezeDoses: String(localized: "Freeze Doses")
        case .thawDoses: String(localized: "Thaw Doses")
        case .delete: String(localized: "Delete")
        }
    }

    var systemImage: String {
        switch self {
        case .open: "scissors"
        case .freeze: "snowflake"
        case .thaw: "sun.max"
        case .finish: "checkmark.circle"
        case .putBack: "arrow.uturn.backward.circle"
        case .seal: "shippingbox"
        case .freezeDoses: "testtube.2"
        case .thawDoses: "sun.max"
        case .delete: "trash"
        }
    }

    var isDestructive: Bool { self == .delete }

    /// Said after the action, with an undo when it can be reversed cleanly.
    func confirmation(for bag: Bag, coffeeName: Bool) -> String {
        let title = bag.fullTitle(coffeeName: coffeeName)
        switch self {
        case .open: return String(localized: "Opened \(title)")
        case .freeze: return String(localized: "Froze \(title)")
        case .thaw: return String(localized: "Thawed \(title)")
        case .finish: return String(localized: "Finished \(title)")
        case .putBack: return String(localized: "Reopened \(title)")
        case .seal: return String(localized: "Sealed \(title)")
        case .freezeDoses: return String(localized: "Froze doses of \(title)")
        case .thawDoses: return String(localized: "Thawed doses of \(title)")
        case .delete: return String(localized: "Deleted \(title)")
        }
    }

    /// Open, finish and put back undo by restoring the state and its dates, and freeze by thawing and removing that freeze.
    /// Thaw undoes by freezing again: on the same day, the server resumes the freeze that just ended.
    var canUndo: Bool { self != .delete }
}

/// A PATCH that puts a bag's state and dates back the way they were.
nonisolated struct StatePatch: Encodable, Sendable {
    var state: BagState
    var openedOn: String??
    var emptiedOn: String??

    init(state: BagState) {
        self.state = state
    }

    init(restoring bag: Bag) {
        state = bag.state
        openedOn = .some(bag.openedOn)
        emptiedOn = .some(bag.emptiedOn)
    }

    enum CodingKeys: String, CodingKey { case state, openedOn, emptiedOn }

    /// Encodes a restored date as null when it was empty, and leaves it out when it isn't being restored.
    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(state, forKey: .state)
        if let openedOn { try container.encode(openedOn, forKey: .openedOn) }
        if let emptiedOn { try container.encode(emptiedOn, forKey: .emptiedOn) }
    }
}
