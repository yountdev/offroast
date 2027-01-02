import Foundation

/// A bag deleted in the last 30 days, which can still be restored.
nonisolated struct DeletedBag: Codable, Identifiable, Hashable, Sendable {
    static let keptDays = 30

    let id: Int
    let name: String?
    let roaster: String?
    let origin: String?
    let deletedAt: String

    func usesExplicitName(coffeeName: Bool) -> Bool {
        coffeeName && !(name?.trimmed.isEmpty ?? true)
    }

    func title(coffeeName: Bool) -> String {
        let trimmedName = name?.trimmed ?? ""
        if usesExplicitName(coffeeName: coffeeName) { return trimmedName }
        let trimmedOrigin = origin?.trimmed ?? ""
        if !trimmedOrigin.isEmpty { return trimmedOrigin }
        let trimmedRoaster = roaster?.trimmed ?? ""
        if !trimmedRoaster.isEmpty { return trimmedRoaster }
        return trimmedName.isEmpty ? String(localized: "Untitled Bag") : trimmedName
    }

    func fullTitle(coffeeName: Bool) -> String {
        Bag.prefixing(title(coffeeName: coffeeName), roaster: roaster)
    }

    func details(coffeeName: Bool) -> String {
        let trimmedRoaster = roaster?.trimmed ?? ""
        let trimmedOrigin = origin?.trimmed ?? ""
        if usesExplicitName(coffeeName: coffeeName) {
            return [trimmedRoaster, trimmedOrigin].filter { !$0.isEmpty }.joined(separator: ", ")
        }
        if !trimmedOrigin.isEmpty {
            return trimmedRoaster
        }
        return ""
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
