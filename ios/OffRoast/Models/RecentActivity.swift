import Foundation

/// What happened to bags in the last 30 days, for the Stats tab.
nonisolated struct RecentActivity: Equatable, Sendable {
    let opened: Int
    let finished: Int
    /// Average days rested when the bags were opened. Nil when none of them has a known rest.
    let averageRestAtOpen: Int?

    init(bags: [Bag], today: Date = .now, days: Int = 30) {
        // API dates are YYYY-MM-DD, so they sort as text.
        let first = LocalDate.string(from: Calendar.current.date(byAdding: .day, value: 1 - days, to: today) ?? today)
        let last = LocalDate.string(from: today)
        let isRecent = { (date: String?) in date.map { $0 >= first && $0 <= last } ?? false }

        let openedBags = bags.filter { isRecent($0.openedOn) }
        opened = openedBags.count
        finished = bags.count { isRecent($0.emptiedOn) }
        let rests = openedBags.compactMap(\.restAtOpen)
        averageRestAtOpen = rests.isEmpty ? nil : Int((Double(rests.reduce(0, +)) / Double(rests.count)).rounded())
    }
}
