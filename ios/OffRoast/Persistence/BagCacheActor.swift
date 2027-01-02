import Foundation
import OSLog
import SwiftData

/// Background SwiftData persistence coordinator for cached bags and notes.
/// Keeps JSON coding, fetches, incremental row updates, and saves off `@MainActor`.
actor BagCacheActor: ModelActor {
    nonisolated struct Metrics: Sendable, Equatable {
        var bagEncodes = 0
        var bagSaves = 0
        var noteExistenceQueries = 0
        var noteSaves = 0
    }

    private static let predicateBatchSize = 500

    nonisolated let modelExecutor: any ModelExecutor
    nonisolated let modelContainer: ModelContainer

    /// Lowest generation accepted for writes. Advanced by `clear(generation:)` so stale writes
    /// queued before sign-out can never refill the cache.
    private var minGeneration = 0
    /// In-memory mirror of persisted `Bag` values so full-refresh diffing avoids re-decoding unchanged rows.
    private var lastPersistedBags: [Int: Bag] = [:]
    private let saveHook: (@Sendable () throws -> Void)?
    private let beforeFetchHook: (@Sendable () throws -> Void)?
    private(set) var metrics = Metrics()

    init(
        modelContainer: ModelContainer,
        saveContext: (@Sendable () throws -> Void)? = nil,
        beforeFetch: (@Sendable () throws -> Void)? = nil
    ) {
        let modelContext = ModelContext(modelContainer)
        self.modelExecutor = DefaultSerialModelExecutor(modelContext: modelContext)
        self.modelContainer = modelContainer
        self.saveHook = saveContext
        self.beforeFetchHook = beforeFetch
    }

    private func saveModelContext() throws {
        try saveHook?()
        try modelContext.save()
    }

    func resetMetrics() {
        metrics = Metrics()
    }

    /// Loads and decodes all cached bags off `@MainActor`, ordered by `position`.
    func loadBags() -> [Bag] {
        let descriptor = FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)])
        let cached: [CachedBag]
        do {
            try beforeFetchHook?()
            cached = try modelContext.fetch(descriptor)
        } catch {
            Log.app.error("Loading cached bags failed: \(error)")
            return []
        }
        var decoded: [Bag] = []
        decoded.reserveCapacity(cached.count)
        var mirror: [Int: Bag] = [:]
        mirror.reserveCapacity(cached.count)
        for row in cached {
            if let bag = row.bag {
                decoded.append(bag)
                mirror[bag.id] = bag
            }
        }
        lastPersistedBags = mirror
        return decoded
    }

    /// Updates a single bag's payload (and position if needed) without rewriting other rows.
    func replaceBag(_ bag: Bag, at position: Int, generation: Int) {
        guard generation >= minGeneration else { return }
        do {
            let payload = try encodeBag(bag)
            let id = bag.id
            let descriptor = FetchDescriptor<CachedBag>(predicate: #Predicate { $0.id == id })
            if let existing = try modelContext.fetch(descriptor).first {
                existing.payload = payload
                if existing.position != position {
                    existing.position = position
                }
            } else {
                modelContext.insert(CachedBag(id: bag.id, position: position, payload: payload))
            }
            try saveModelContext()
            lastPersistedBags[bag.id] = bag
            metrics.bagSaves += 1
        } catch {
            modelContext.rollback()
            Log.app.error("Replacing cached bag \(bag.id) failed: \(error)")
        }
    }

    /// Inserts a single new bag and shifts existing row positions in place without re-encoding other bags.
    func insertBag(_ bag: Bag, orderedIDs: [Int], generation: Int) {
        guard generation >= minGeneration else { return }
        do {
            let payload = try encodeBag(bag)
            let positions = Dictionary(uniqueKeysWithValues: orderedIDs.enumerated().map { ($1, $0) })
            let existing = try modelContext.fetch(FetchDescriptor<CachedBag>())
            var updatedExisting = false
            for row in existing {
                if row.id == bag.id {
                    row.position = positions[row.id] ?? 0
                    row.payload = payload
                    updatedExisting = true
                } else if let newPosition = positions[row.id], row.position != newPosition {
                    row.position = newPosition
                }
            }
            if !updatedExisting {
                modelContext.insert(CachedBag(id: bag.id, position: positions[bag.id] ?? 0, payload: payload))
            }
            try saveModelContext()
            lastPersistedBags[bag.id] = bag
            metrics.bagSaves += 1
        } catch {
            modelContext.rollback()
            Log.app.error("Inserting cached bag \(bag.id) failed: \(error)")
        }
    }

    /// Deletes a single bag row and compacts positions for rows after it without encoding any bags.
    func removeBag(id: Int, removedPosition: Int, generation: Int) {
        guard generation >= minGeneration else { return }
        do {
            try modelContext.delete(model: CachedBag.self, where: #Predicate { $0.id == id })
            let shifted = try modelContext.fetch(
                FetchDescriptor<CachedBag>(predicate: #Predicate { $0.position > removedPosition })
            )
            for row in shifted {
                row.position -= 1
            }
            try saveModelContext()
            lastPersistedBags.removeValue(forKey: id)
            metrics.bagSaves += 1
        } catch {
            modelContext.rollback()
            Log.app.error("Removing cached bag \(id) failed: \(error)")
        }
    }

    /// Diffs a full `/bags` refresh against persisted rows, touching only added, changed, moved, or removed rows.
    @discardableResult
    func syncBags(_ fresh: [Bag], generation: Int) -> Bool {
        guard generation >= minGeneration else { return false }
        do {
            let existing = try modelContext.fetch(FetchDescriptor<CachedBag>())
            var existingByID = Dictionary(existing.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            var nextPersistedBags = lastPersistedBags
            var didChange = false

            for (position, bag) in fresh.enumerated() {
                if let row = existingByID.removeValue(forKey: bag.id) {
                    if row.position != position {
                        row.position = position
                        didChange = true
                    }
                    let unchanged =
                        if let cached = lastPersistedBags[bag.id] {
                            cached == bag
                        } else {
                            row.bag == bag
                        }
                    if !unchanged {
                        row.payload = try encodeBag(bag)
                        didChange = true
                    }
                    nextPersistedBags[bag.id] = bag
                } else {
                    let payload = try encodeBag(bag)
                    modelContext.insert(CachedBag(id: bag.id, position: position, payload: payload))
                    nextPersistedBags[bag.id] = bag
                    didChange = true
                }
            }

            for removed in existingByID.values {
                modelContext.delete(removed)
                nextPersistedBags.removeValue(forKey: removed.id)
                didChange = true
            }

            if didChange {
                try saveModelContext()
                metrics.bagSaves += 1
            }
            lastPersistedBags = nextPersistedBags
            return true
        } catch {
            modelContext.rollback()
            Log.app.error("Syncing the bag cache failed: \(error)")
            return false
        }
    }

    /// Applies note changes from `/changes`. Full syncs skip existence queries; incremental syncs
    /// batch-fetch matching note IDs and prune orphan notes in one pass.
    @discardableResult
    func apply(_ changes: ChangeSet, knownBagIDs: Set<Int>, pruneOrphans: Bool = false, generation: Int) -> Bool {
        guard generation >= minGeneration else { return false }
        let shouldPruneOrphans = pruneOrphans || !knownBagIDs.isEmpty
        do {
            if changes.full {
                try modelContext.delete(model: CachedNote.self)
                let deletedIDs = Set(changes.deletedNoteIDs)
                var latestByID: [Int: ChangeSet.NoteRow] = [:]
                latestByID.reserveCapacity(changes.notes.count)
                for row in changes.notes where !deletedIDs.contains(row.id) {
                    if !shouldPruneOrphans || knownBagIDs.contains(row.bagId) {
                        latestByID[row.id] = row
                    }
                }
                for row in latestByID.values {
                    modelContext.insert(CachedNote(row.note, bagID: row.bagId))
                }
                try saveModelContext()
                metrics.noteSaves += 1
                return true
            }

            let deletedIDs = changes.deletedNoteIDs
            if !deletedIDs.isEmpty {
                for start in stride(from: 0, to: deletedIDs.count, by: Self.predicateBatchSize) {
                    let batch = Array(deletedIDs[start..<min(start + Self.predicateBatchSize, deletedIDs.count)])
                    try modelContext.delete(model: CachedNote.self, where: #Predicate { batch.contains($0.id) })
                }
            }

            // A deleted bag's notes go with it. Prune persisted orphans in one pass before upserting.
            if shouldPruneOrphans {
                if knownBagIDs.isEmpty {
                    try modelContext.delete(model: CachedNote.self)
                } else {
                    let knownList = Array(knownBagIDs)
                    if knownList.count <= Self.predicateBatchSize {
                        try modelContext.delete(
                            model: CachedNote.self, where: #Predicate { !knownList.contains($0.bagID) })
                    } else {
                        for note in try modelContext.fetch(FetchDescriptor<CachedNote>())
                        where !knownBagIDs.contains(note.bagID) {
                            modelContext.delete(note)
                        }
                    }
                }
            }

            let eligibleNotes =
                shouldPruneOrphans
                ? changes.notes.filter { knownBagIDs.contains($0.bagId) }
                : changes.notes

            if !eligibleNotes.isEmpty {
                let incomingIDs = Array(Set(eligibleNotes.map(\.id)))
                var existingByID: [Int: CachedNote] = [:]
                existingByID.reserveCapacity(incomingIDs.count)
                for start in stride(from: 0, to: incomingIDs.count, by: Self.predicateBatchSize) {
                    let batch = Array(incomingIDs[start..<min(start + Self.predicateBatchSize, incomingIDs.count)])
                    let descriptor = FetchDescriptor<CachedNote>(predicate: #Predicate { batch.contains($0.id) })
                    metrics.noteExistenceQueries += 1
                    for note in try modelContext.fetch(descriptor) {
                        existingByID[note.id] = note
                    }
                }

                for row in eligibleNotes {
                    if let existing = existingByID[row.id] {
                        existing.bagID = row.bagId
                        existing.body = row.body
                        existing.createdAt = row.createdAt
                    } else {
                        let inserted = CachedNote(row.note, bagID: row.bagId)
                        modelContext.insert(inserted)
                        existingByID[row.id] = inserted
                    }
                }
            }

            try saveModelContext()
            metrics.noteSaves += 1
            return true
        } catch {
            modelContext.rollback()
            Log.app.error("Applying changes failed: \(error)")
            return false
        }
    }

    /// Saved notes for a bag, newest first.
    func cachedNotes(for bagID: Bag.ID) -> [BagNote] {
        let descriptor = FetchDescriptor<CachedNote>(
            predicate: #Predicate { $0.bagID == bagID },
            sortBy: [SortDescriptor(\.createdAt, order: .reverse), SortDescriptor(\.id, order: .reverse)]
        )
        do {
            try beforeFetchHook?()
            return try modelContext.fetch(descriptor).map(\.note)
        } catch {
            Log.app.error("Loading cached notes for bag \(bagID, privacy: .public) failed: \(error)")
            return []
        }
    }

    /// Replaces a bag's saved notes, skipping the disk write when they are unchanged.
    func cacheNotes(_ notes: [BagNote], for bagID: Bag.ID, generation: Int) {
        guard generation >= minGeneration else { return }
        do {
            let existing = try modelContext.fetch(
                FetchDescriptor<CachedNote>(predicate: #Predicate { $0.bagID == bagID })
            )
            if existing.count == notes.count && Set(existing.map(\.note)) == Set(notes) {
                return
            }
            for row in existing {
                modelContext.delete(row)
            }
            for note in notes {
                modelContext.insert(CachedNote(note, bagID: bagID))
            }
            try saveModelContext()
            metrics.noteSaves += 1
        } catch {
            modelContext.rollback()
            Log.app.error("Caching notes for bag \(bagID) failed: \(error)")
        }
    }

    /// Wipes all cached bags and notes and advances `minGeneration` so earlier writes are ignored.
    @discardableResult
    func clear(generation: Int) -> Bool {
        guard generation >= minGeneration else { return true }
        minGeneration = generation
        do {
            // Row by row, since a batch delete reaches the store before the save and can't be rolled back.
            for row in try modelContext.fetch(FetchDescriptor<CachedBag>()) { modelContext.delete(row) }
            for row in try modelContext.fetch(FetchDescriptor<CachedNote>()) { modelContext.delete(row) }
            try saveModelContext()
            lastPersistedBags.removeAll()
            return true
        } catch {
            modelContext.rollback()
            lastPersistedBags.removeAll()
            Log.app.error("Clearing the bag cache failed: \(error)")
            return false
        }
    }

    private func encodeBag(_ bag: Bag) throws -> Data {
        metrics.bagEncodes += 1
        return try APIClient.encoder.encode(bag)
    }
}
