import Foundation

/// What `GET /export` should include, as the website's export form picks it.
nonisolated struct ExportRequest: Equatable, Sendable {
    enum Part: String, CaseIterable, Sendable { case bags, places, tags, settings, prices }

    enum Roasted: String, CaseIterable, Identifiable, Sendable {
        case any, last90, thisYear, custom
        var id: Self { self }
    }

    var parts = Set(Part.allCases)
    var states = Set(BagState.allCases)
    var roasted = Roasted.any
    var from = Date.now
    var to = Date.now

    /// The roast dates asked for, as `YYYY-MM-DD`.
    func range(today: Date = .now) -> (from: String?, to: String?) {
        switch roasted {
        case .any:
            return (nil, nil)
        case .last90:
            let start = Calendar.current.date(byAdding: .day, value: -90, to: today) ?? today
            return (LocalDate.string(from: start), nil)
        case .thisYear:
            return (LocalDate.string(from: today).prefix(4) + "-01-01", nil)
        case .custom:
            return (LocalDate.string(from: from), LocalDate.string(from: to))
        }
    }

    var isRangeBackwards: Bool {
        let range = range()
        guard parts.contains(.bags), let start = range.from, let end = range.to else { return false }
        return start > end
    }

    /// Why nothing can be exported yet.
    var problem: String? {
        if parts.isEmpty { return String(localized: "Pick at least one section.") }
        if parts.contains(.bags), states.isEmpty { return String(localized: "Pick at least one bag state.") }
        if isRangeBackwards { return String(localized: "The start date is after the end date.") }
        return nil
    }

    var queryItems: [URLQueryItem] {
        // `scoped` marks a picked export, so an empty group means none rather than all.
        var items = [URLQueryItem(name: "scoped", value: "1")]
        items += Part.allCases.filter(parts.contains).map { URLQueryItem(name: "include", value: $0.rawValue) }
        if parts.contains(.bags) {
            items += BagState.allCases.filter(states.contains).map { URLQueryItem(name: "state", value: $0.rawValue) }
            let range = range()
            if let from = range.from { items.append(URLQueryItem(name: "from", value: from)) }
            if let to = range.to { items.append(URLQueryItem(name: "to", value: to)) }
        }
        return items
    }

    /// The bags the dates and states leave in, and how many in a picked state have no roast date to match.
    func matching(_ bags: [Bag]) -> (count: Int, undated: Int) {
        let range = range()
        let hasRange = range.from != nil || range.to != nil
        var count = 0
        var undated = 0
        for bag in bags where states.contains(bag.state) {
            if !hasRange {
                count += 1
            } else if let date = bag.roastDate {
                if date >= range.from ?? "", date <= range.to ?? "9999-99-99" { count += 1 }
            } else {
                undated += 1
            }
        }
        return (count, undated)
    }
}
