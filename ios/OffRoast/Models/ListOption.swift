import Foundation

/// The lists the website manages under Settings.
nonisolated enum OptionList: String, CaseIterable, Identifiable, Sendable {
    case roasters, origins, processing, varietal
    case tastingNotes = "tasting_note"

    var id: Self { self }

    var systemImage: String {
        switch self {
        case .roasters: "flame"
        case .origins: "globe"
        case .processing: "drop"
        case .varietal: "leaf"
        case .tastingNotes: "tag"
        }
    }

    var table: String {
        switch self {
        case .roasters: "roasters"
        case .origins: "origins"
        default: "tags"
        }
    }

    var title: LocalizedStringResource {
        switch self {
        case .roasters: "Roasters"
        case .origins: "Origins"
        case .processing: "Processes"
        case .varietal: "Varieties"
        case .tastingNotes: "Tasting Notes"
        }
    }
}

/// One saved name from `GET /options`, with how many bags use it.
nonisolated struct ListOption: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let kind: String?
    let family: String?
    let bags: Int
    let restMinDays: Int?
}

nonisolated struct ListOptions: Decodable, Sendable {
    let roasters: [ListOption]
    let origins: [ListOption]
    let tags: [ListOption]

    func options(in list: OptionList) -> [ListOption] {
        switch list {
        case .roasters: roasters
        case .origins: origins
        default: tags.filter { $0.kind == list.rawValue }
        }
    }
}

/// What a merge hands back so it can be undone. Sent back to the server as it arrived.
nonisolated struct MergeUndo: Codable, Sendable {
    nonisolated struct Removed: Codable, Sendable {
        let id: Int
        let name: String
        let kind: String?
        let family: String?
        let restMinDays: Int?
    }

    let table: String
    let into: Int
    let from: Removed
    let bags: [Int]
    let added: [Int]
    let positions: [[Int?]]?
}

/// The website's flavor families, in its order.
nonisolated enum NoteFamily: String, CaseIterable, Identifiable, Sendable {
    case pink, red, yellow, stone, tropical
    case greenFruit = "green_fruit"
    case green, purple, brown, sweet

    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .pink: "Floral"
        case .red: "Red Fruit"
        case .yellow: "Citrus"
        case .stone: "Stone Fruit"
        case .tropical: "Tropical Fruit"
        case .greenFruit: "Green Fruit"
        case .green: "Tea & Herbal"
        case .purple: "Dark Fruit"
        case .brown: "Cocoa & Spice"
        case .sweet: "Sugar"
        }
    }
}

/// `GET /settings/rest`, without the roaster list.
nonisolated struct RestConfig: Decodable, Sendable {
    nonisolated struct Window: Codable, Equatable, Sendable {
        var ready: Int
        var peakStart: Int
        var peakEnd: Int
    }

    nonisolated struct Decaf: Codable, Equatable, Sendable { var start: Int }

    nonisolated struct Defaults: Decodable, Sendable {
        let windows: [String: Window]
        let decaf: Decaf
    }

    let enabled: Bool
    let windows: [String: Window]
    let decaf: Decaf
    let defaults: Defaults
}
