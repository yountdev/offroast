import Foundation

/// A bag deleted in the last 30 days, which can still be restored.
nonisolated struct DeletedBag: Codable, Identifiable, Hashable, Sendable {
    static let keptDays = 30

    let id: Int
    let name: String?
    let roaster: String?
    let origin: String?
    let deletedAt: String

    var title: String {
        if let name, !name.isEmpty { return name }
        return details.isEmpty ? String(localized: "Untitled Bag") : details
    }

    var fullTitle: String {
        if let name, !name.isEmpty { return Bag.prefixing(name, roaster: roaster) }
        return title
    }

    var details: String {
        [roaster, origin].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
    }

    var deleted: Date? {
        (try? Date(deletedAt, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(deletedAt, strategy: .iso8601))
    }

    /// Whole days until it's gone for good, counting from when it was deleted.
    func daysLeft(now: Date = .now) -> Int? {
        guard let deleted else { return nil }
        let elapsed = Calendar.current.dateComponents([.day], from: deleted, to: now).day ?? 0
        return max(0, Self.keptDays - elapsed)
    }
}
