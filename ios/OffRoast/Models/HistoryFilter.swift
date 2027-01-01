import Foundation

/// The website's History filters. Choices come from the bags being filtered, so each one finds something.
nonisolated struct HistoryFilter: Equatable, Sendable {
    enum Kind: CaseIterable, Sendable {
        case roaster, origin, family, process, variety, tastingNote, region, producer, caffeine, roastLevel

        var title: LocalizedStringResource {
            switch self {
            case .roaster: "Roaster"
            case .origin: "Origin"
            case .family: "Flavor Family"
            case .process: "Process"
            case .variety: "Variety"
            case .tastingNote: "Tasting Note"
            case .region: "Region"
            case .producer: "Producer"
            case .caffeine: "Caffeine"
            case .roastLevel: "Roast Level"
            }
        }

        /// What a bag has of this kind.
        func values(of bag: Bag) -> [String] {
            switch self {
            case .roaster: [bag.roaster?.name].compactMap(\.self)
            case .origin: [bag.origin?.name].compactMap(\.self)
            case .family:
                bag.tastingNotes.compactMap { $0.family.flatMap(NoteFamily.init(rawValue:)) }.map {
                    String(localized: $0.title)
                }
            case .process: bag.processing.map(\.name)
            case .variety: bag.varietals.map(\.name)
            case .tastingNote: bag.tastingNotes.map(\.name)
            case .region: [bag.region].compactMap(\.self).filter { !$0.isEmpty }
            case .producer: [bag.producer].compactMap(\.self).filter { !$0.isEmpty }
            case .caffeine: [bag.caffeine.title]
            case .roastLevel: [bag.roastLevel.flatMap(RoastLevel.init(rawValue:))?.title].compactMap(\.self)
            }
        }

        /// One of each value, ignoring case, in reading order.
        func choices(in bags: [Bag]) -> [String] {
            var seen: [String: String] = [:]
            for value in bags.flatMap(values(of:)) where seen[value.lowercased()] == nil {
                seen[value.lowercased()] = value
            }
            return seen.values.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        }
    }

    /// One of each value per filter kind, ignoring case, in reading order, indexed in one pass.
    static func choicesByKind(in bags: [Bag]) -> [Kind: [String]] {
        var seenByKind: [Kind: [String: String]] = Dictionary(
            uniqueKeysWithValues: Kind.allCases.map { ($0, [:]) }
        )
        for bag in bags {
            for kind in Kind.allCases {
                let values = kind.values(of: bag)
                guard !values.isEmpty else { continue }
                for value in values {
                    let key = value.lowercased()
                    if seenByKind[kind]?[key] == nil {
                        seenByKind[kind]?[key] = value
                    }
                }
            }
        }
        return seenByKind.mapValues { seen in
            seen.values.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        }
    }

    var selected: [Kind: String] = [:]

    var isEmpty: Bool { selected.isEmpty }

    func includes(_ bag: Bag) -> Bool {
        selected.allSatisfy { kind, value in
            kind.values(of: bag).contains { $0.caseInsensitiveCompare(value) == .orderedSame }
        }
    }
}
