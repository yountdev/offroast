import Foundation

enum BagState: String, Codable, CaseIterable, Sendable {
    case sealed, frozen, open, empty

    var title: String {
        switch self {
        case .sealed: "Sealed"
        case .frozen: "Frozen"
        case .open: "Open"
        case .empty: "Finished"
        }
    }
}

enum Caffeine: String, Codable, CaseIterable, Sendable {
    case regular, lowCaf = "low_caf", decaf

    var title: String {
        switch self {
        case .regular: "Regular"
        case .lowCaf: "Low caf"
        case .decaf: "Decaf"
        }
    }
}

struct NamedRef: Codable, Hashable, Sendable {
    let id: Int
    let name: String
}

struct Tag: Codable, Hashable, Sendable, Identifiable {
    let id: Int
    let name: String
    let family: String?
}

struct Bag: Codable, Hashable, Sendable, Identifiable {
    let id: Int
    let name: String
    let state: BagState
    let caffeine: Caffeine
    let decafMethod: String?
    let productUrl: String?
    let imageKey: String?
    let roaster: NamedRef?
    let origin: NamedRef?
    let region: String?
    let producer: String?
    let farm: String?
    let amountG: Int
    let roastDate: String?
    let roastLevel: String?
    let restDays: Int?
    let roasterRestDays: Int?
    let openedOn: String?
    let emptiedOn: String?
    let processing: [Tag]
    let varietals: [Tag]
    let tastingNotes: [Tag]
    let daysRested: Int?
    let daysOpen: Int?
    let daysFrozen: Int?

    /// Mirrors the web app: the name, else what identifies the coffee.
    var title: String {
        if !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
        let parts = [origin?.name, processing.first?.name, varietals.first?.name].compactMap { $0 }
        if !parts.isEmpty { return parts.joined(separator: " ") }
        return roaster?.name ?? "Untitled bag"
    }
}

struct BagNote: Codable, Hashable, Sendable, Identifiable {
    let id: Int
    let body: String
    let createdAt: String
}

struct NewBag: Encodable, Sendable {
    var name = ""
    var roaster: String?
    var origin: String?
    var amountG = 250
    var roastDate: String?
    var state = "sealed"
    var caffeine = "regular"
    var tastingNotes: [String] = []
}

struct TokenResponse: Decodable, Sendable {
    let token: String
    let expiresAt: String
}

struct EmailRequest: Decodable, Sendable {
    let request: String
}

struct APIErrorBody: Decodable, Sendable {
    struct Inner: Decodable, Sendable {
        let code: String
        let message: String
    }
    let error: Inner
}
