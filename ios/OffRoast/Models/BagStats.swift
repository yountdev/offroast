import Foundation

/// The website's Stats page figures (`src/lib/db/stats.ts`), computed from the synced bags.
nonisolated struct BagStats: Equatable, Sendable {
    nonisolated struct Item: Equatable, Identifiable, Sendable {
        let label: String
        let bags: Int
        let filter: BagFilter
        var id: BagFilter { filter }
    }

    nonisolated struct Roaster: Equatable, Identifiable, Sendable {
        /// Nil for bags without a roaster.
        let roasterID: Int?
        let name: String
        var counts: [BagState: Int] = [:]
        var total: Int { counts.values.reduce(0, +) }
        var id: Int { roasterID ?? -1 }
    }

    nonisolated struct Spread: Equatable, Sendable {
        let count: Int
        let average: Int
        let median: Int

        /// Nil with fewer than two values, too few to say anything.
        init?(_ values: [Int]) {
            guard values.count >= 2 else { return nil }
            let sorted = values.sorted()
            let middle = sorted.count / 2
            let median = sorted.count.isMultiple(of: 2) ? Double(sorted[middle - 1] + sorted[middle]) / 2 : Double(sorted[middle])
            count = sorted.count
            average = Int((Double(sorted.reduce(0, +)) / Double(sorted.count)).rounded())
            self.median = Int(median.rounded())
        }
    }

    nonisolated struct Note: Equatable, Identifiable, Sendable {
        let id: Int
        let name: String
        let bags: Int
    }

    nonisolated struct Family: Equatable, Identifiable, Sendable {
        let family: NoteFamily
        /// Bags with at least one note in the family.
        let bags: Int
        let notes: [Note]
        var id: NoteFamily { family }
    }

    let totalBags: Int
    let stateCounts: [BagState: Int]
    let roastLevelCounts: [RoastLevel: Int]
    let unleveledCount: Int
    let restAtOpening: Spread?
    let daysToFinish: Spread?
    /// Most bags first.
    let roasters: [Roaster]
    let origins: [Item]
    let processes: [Item]
    /// Bags with any process, since one bag can count under two.
    let processingBagCount: Int
    let varieties: [Item]
    let regions: [Item]
    let producers: [Item]
    /// In the website's order, leaving out families with no bags.
    let families: [Family]
    let unassignedNotes: [Note]

    var noteCount: Int { families.reduce(unassignedNotes.count) { $0 + $1.notes.count } }

    init(bags: [Bag]) {
        totalBags = bags.count
        stateCounts = bags.reduce(into: [:]) { $0[$1.state, default: 0] += 1 }
        roastLevelCounts = bags.reduce(into: [:]) { counts, bag in
            if let level = bag.roastLevel.flatMap(RoastLevel.init(rawValue:)) { counts[level, default: 0] += 1 }
        }
        unleveledCount = bags.count { ($0.roastLevel ?? "").isEmpty }

        restAtOpening = Spread(bags.compactMap { $0.openedOn == nil ? nil : $0.restAtOpen }.filter { $0 >= 0 })
        daysToFinish = Spread(bags.compactMap { bag in
            guard bag.openedOn != nil, bag.emptiedOn != nil, let days = bag.daysOpen, days > 0 else { return nil }
            return days
        })

        var byRoaster: [Int?: Roaster] = [:]
        for bag in bags {
            let id = bag.roaster?.id
            byRoaster[id, default: Roaster(roasterID: id, name: bag.roaster?.name ?? String(localized: "No roaster"))]
                .counts[bag.state, default: 0] += 1
        }
        roasters = byRoaster.values.sorted {
            $0.total != $1.total ? $0.total > $1.total : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }

        origins = Self.counted(bags.compactMap(\.origin)).map { Item(label: $0.name, bags: $0.bags, filter: .origin($0.id)) }
        processes = Self.counted(bags.flatMap(\.processing).map { NamedRef(id: $0.id, name: $0.name) }).map { Item(label: $0.name, bags: $0.bags, filter: .processing($0.id)) }
        processingBagCount = bags.count { !$0.processing.isEmpty }
        varieties = Self.counted(bags.flatMap(\.varietals).map { NamedRef(id: $0.id, name: $0.name) }).map { Item(label: $0.name, bags: $0.bags, filter: .varietal($0.id)) }

        let places = bags.compactMap { bag in bag.region.map { Spelling(name: $0, origin: bag.origin) } }.filter { !$0.name.isEmpty }
        let merged = Self.merged(places)
        regions = merged.map { region in
            let shared = merged.contains { $0.spelling != region.spelling && $0.spelling.name.lowercased() == region.spelling.name.lowercased() }
            let label = shared ? [region.spelling.name, region.spelling.origin?.name].compactMap(\.self).joined(separator: ", ") : region.spelling.name
            return Item(label: label, bags: region.bags, filter: .region(region.spelling.name, origin: region.spelling.origin?.id))
        }
        producers = Self.merged(bags.compactMap(\.producer).filter { !$0.isEmpty }.map { Spelling(name: $0, origin: nil) })
            .map { Item(label: $0.spelling.name, bags: $0.bags, filter: .producer($0.spelling.name)) }

        var notesByFamily: [NoteFamily?: [NamedRef]] = [:]
        var bagsByFamily: [NoteFamily: Set<Int>] = [:]
        for bag in bags {
            for tag in bag.tastingNotes {
                let family = tag.family.flatMap(NoteFamily.init(rawValue:))
                notesByFamily[family, default: []].append(NamedRef(id: tag.id, name: tag.name))
                if let family { bagsByFamily[family, default: []].insert(bag.id) }
            }
        }
        let notes = { (refs: [NamedRef]) in Self.counted(refs).map { Note(id: $0.id, name: $0.name, bags: $0.bags) } }
        families = NoteFamily.allCases.compactMap { family in
            notesByFamily[family].map { Family(family: family, bags: bagsByFamily[family]?.count ?? 0, notes: notes($0)) }
        }
        unassignedNotes = notes(notesByFamily[nil] ?? [])
    }

    /// Each saved name with how often it appears, most first, then by name.
    private static func counted(_ refs: [NamedRef]) -> [(id: Int, name: String, bags: Int)] {
        Dictionary(grouping: refs, by: \.id)
            .map { id, group in (id, group[0].name, group.count) }
            .sorted { $0.2 != $1.2 ? $0.2 > $1.2 : $0.1.lowercased() < $1.1.lowercased() }
    }

    private struct Spelling: Hashable {
        let name: String
        let origin: NamedRef?
    }

    /// Regions and producers are free text: spellings that differ only by case count together under the most
    /// common one, the capitalized one on a tie.
    private static func merged(_ values: [Spelling]) -> [(spelling: Spelling, bags: Int)] {
        let exact = values.reduce(into: [Spelling: Int]()) { $0[$1, default: 0] += 1 }
        let groups = Dictionary(grouping: exact) { Spelling(name: $0.key.name.lowercased(), origin: $0.key.origin) }
        return groups.values.map { group in
            let ordered = group.sorted { $0.key.name < $1.key.name }
            let best = ordered.dropFirst().reduce(ordered[0]) { $1.value > $0.value ? $1 : $0 }
            return (best.key, group.reduce(0) { $0 + $1.value })
        }
        .sorted {
            if $0.bags != $1.bags { return $0.bags > $1.bags }
            let order = $0.spelling.name.localizedStandardCompare($1.spelling.name)
            return order != .orderedSame ? order == .orderedAscending : $0.spelling.name < $1.spelling.name
        }
    }
}

/// The bags behind one figure on the Stats tab, as the website's filtered list of all bags.
nonisolated enum BagFilter: Hashable, Sendable {
    case state(BagState)
    case level(RoastLevel)
    case roaster(Int)
    case origin(Int)
    case processing(Int)
    case varietal(Int)
    case region(String, origin: Int?)
    case producer(String)
    case family(NoteFamily)
    case note(Int)

    func matches(_ bag: Bag) -> Bool {
        switch self {
        case .state(let state): bag.state == state
        case .level(let level): bag.roastLevel == level.rawValue
        case .roaster(let id): bag.roaster?.id == id
        case .origin(let id): bag.origin?.id == id
        case .processing(let id): bag.processing.contains { $0.id == id }
        case .varietal(let id): bag.varietals.contains { $0.id == id }
        case .region(let name, let origin):
            bag.region?.lowercased() == name.lowercased() && (origin == nil || bag.origin?.id == origin)
        case .producer(let name): bag.producer?.lowercased() == name.lowercased()
        case .family(let family): bag.tastingNotes.contains { $0.family == family.rawValue }
        case .note(let id): bag.tastingNotes.contains { $0.id == id }
        }
    }
}
