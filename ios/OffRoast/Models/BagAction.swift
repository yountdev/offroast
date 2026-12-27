import Foundation

/// What can be done to a bag from its row or its detail screen.
nonisolated enum BagAction: String, CaseIterable, Identifiable, Sendable {
    case open, freeze, thaw, finish, putBack, delete

    var id: Self { self }

    /// In the order they're offered. The first is the bag's main next step.
    static func available(for state: BagState) -> [BagAction] {
        switch state {
        case .sealed: [.open, .freeze, .finish, .delete]
        case .open: [.finish, .freeze, .delete]
        case .frozen: [.thaw, .delete]
        case .empty: [.putBack, .delete]
        }
    }

    var title: String {
        switch self {
        case .open: String(localized: "Open")
        case .freeze: String(localized: "Freeze")
        case .thaw: String(localized: "Thaw")
        case .finish: String(localized: "Finish")
        case .putBack: String(localized: "Put Back")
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
        case .delete: "trash"
        }
    }

    var isDestructive: Bool { self == .delete }

    /// Said after the action, with an undo when it can be reversed cleanly.
    func confirmation(for bag: Bag) -> String {
        switch self {
        case .open: String(localized: "Opened \(bag.title)")
        case .freeze: String(localized: "Froze \(bag.title)")
        case .thaw: String(localized: "Thawed \(bag.title)")
        case .finish: String(localized: "Finished \(bag.title)")
        case .putBack: String(localized: "Put back \(bag.title)")
        case .delete: String(localized: "Deleted \(bag.title)")
        }
    }

    /// Open, finish and put back undo by restoring the state and its dates, and freeze by thawing and removing that freeze.
    /// Thaw can't be undone: the server won't reopen a freeze that has ended.
    var canUndo: Bool { [.open, .finish, .putBack, .freeze].contains(self) }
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
