import OSLog
import Foundation
import Observation
import SwiftData

@Observable
final class BagStore {
    /// The last orders and subscriptions loaded, so Prices opens with them while it refreshes.
    var priceLists: (orders: [OrderSummary], subscriptions: [Subscription])?
    private(set) var bags: [Bag] = [] {
        didSet { invalidateDerivedCaches() }
    }
    private(set) var lastError: APIError?
    private(set) var hasLoaded = false
    /// When the app last heard from the server. Nil until the first sync.
    private(set) var lastSynced: Date?
    /// The last sync couldn't reach the server, so everything shown is from the cache.
    private(set) var isOffline = false
    /// The Queue summary and account settings, from the last sync.
    private(set) var stats: QueueStats?

    @ObservationIgnored private let context: ModelContext
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var syncTask: Task<Void, Never>?
    /// Moves on every `clear()`, so a response that was already on its way can't refill the cache.
    @ObservationIgnored private(set) var generation = 0
    @ObservationIgnored private var cachedFinishedBags: [Bag]?
    @ObservationIgnored private var cachedHistoryFilterChoices: [HistoryFilter.Kind: [String]]?
    @ObservationIgnored private var cachedBagStats: BagStats?

    /// Finished bags, most recently finished first. Bags without a date come last.
    var finishedBags: [Bag] {
        let currentBags = bags
        if let cachedFinishedBags { return cachedFinishedBags }
        let finished = currentBags
            .filter { $0.state == .empty }
            .sorted { ($0.emptiedOn ?? "") > ($1.emptiedOn ?? "") }
        cachedFinishedBags = finished
        return finished
    }

    /// Distinct History filter choices for every filter kind, derived from `finishedBags`.
    var historyFilterChoices: [HistoryFilter.Kind: [String]] {
        _ = bags
        if let cachedHistoryFilterChoices { return cachedHistoryFilterChoices }
        let choices = HistoryFilter.choicesByKind(in: finishedBags)
        cachedHistoryFilterChoices = choices
        return choices
    }

    /// All-time bag statistics for the Stats tab.
    var bagStats: BagStats {
        let currentBags = bags
        if let cachedBagStats { return cachedBagStats }
        let computed = BagStats(bags: currentBags)
        cachedBagStats = computed
        return computed
    }

    private func invalidateDerivedCaches() {
        cachedFinishedBags = nil
        cachedHistoryFilterChoices = nil
        cachedBagStats = nil
    }

    private static let cursorKey = "syncCursor"
    private static let lastSyncedKey = "lastSynced"
    private static let statsKey = "stats"

    init(context: ModelContext, defaults: UserDefaults = .standard) {
        self.context = context
        self.defaults = defaults
        lastSynced = defaults.object(forKey: Self.lastSyncedKey) as? Date
        stats = defaults.data(forKey: Self.statsKey).flatMap { try? APIClient.decoder.decode(QueueStats.self, from: $0) }
        let cached = (try? context.fetch(FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)]))) ?? []
        bags = cached.compactMap(\.bag)
        hasLoaded = !bags.isEmpty
    }

    func refresh(using client: APIClient) async throws(APIError) {
        let generation = generation
        do {
            let fresh = try await client.bags()
            guard generation == self.generation else { return }
            bags = fresh
            lastError = nil
            hasLoaded = true
            isOffline = false
            save(fresh)
        } catch {
            guard generation == self.generation else { return }
            lastError = error
            hasLoaded = true
            isOffline = error.isOffline
            throw error
        }
    }

    /// Pulls what changed since the last sync. Notes are mirrored row by row; bags are refetched
    /// from `/bags` only when a table behind them changed, since rest stage and status are computed there.
    /// Calls made while a sync is running wait for that one instead of starting another.
    func sync(using client: APIClient) async throws(APIError) {
        if let syncTask {
            await syncTask.value
            if let lastError { throw lastError }
            return
        }
        var failure: APIError?
        let task = Task {
            do throws(APIError) {
                try await self.performSync(using: client)
            } catch {
                failure = error
            }
        }
        let generation = generation
        syncTask = task
        await task.value
        // After a `clear()` this may be a newer sync's task.
        if generation == self.generation { syncTask = nil }
        if let failure { throw failure }
    }

    private func performSync(using client: APIClient) async throws(APIError) {
        let generation = generation
        let cursor = defaults.string(forKey: Self.cursorKey)
        let changes: ChangeSet
        do {
            changes = try await client.changes(since: cursor)
        } catch {
            guard generation == self.generation else { return }
            lastError = error
            hasLoaded = true
            isOffline = error.isOffline
            throw error
        }
        guard generation == self.generation else { return }
        if changes.touchesBags || !hasLoaded || bags.isEmpty {
            try await refresh(using: client)
        }
        guard generation == self.generation else { return }
        apply(changes)
        // Totals and settings are cheap, and any change can move them.
        let fresh = try? await client.stats()
        guard generation == self.generation else { return }
        if let fresh { setStats(fresh) }
        defaults.set(changes.cursor, forKey: Self.cursorKey)
        let now = Date.now
        defaults.set(now, forKey: Self.lastSyncedKey)
        lastSynced = now
        lastError = nil
        isOffline = false
    }

    func apply(_ changes: ChangeSet) {
        do {
            if changes.full {
                try context.delete(model: CachedNote.self)
            }
            for id in changes.deletedNoteIDs {
                try context.delete(model: CachedNote.self, where: #Predicate { $0.id == id })
            }
            for row in changes.notes {
                let id = row.id
                if let existing = try context.fetch(FetchDescriptor<CachedNote>(predicate: #Predicate { $0.id == id })).first {
                    existing.bagID = row.bagId
                    existing.body = row.body
                    existing.createdAt = row.createdAt
                } else {
                    context.insert(CachedNote(row.note, bagID: row.bagId))
                }
            }
            // A deleted bag's notes go with it.
            let known = Set(bags.map(\.id))
            if !known.isEmpty {
                for note in try context.fetch(FetchDescriptor<CachedNote>()) where !known.contains(note.bagID) {
                    context.delete(note)
                }
            }
            try context.save()
        } catch {
            Log.app.error("Applying changes failed: \(error)")
        }
    }

    private func setStats(_ fresh: QueueStats) {
        stats = fresh
        Money.currency = fresh.settings.currency ?? "USD"
        defaults.set(try? APIClient.encoder.encode(fresh), forKey: Self.statsKey)
    }

    /// Settings just saved from the Settings tab, so the Queue reflects them before the next sync.
    func settingsChanged(_ settings: AccountSettings) {
        guard let stats else { return }
        setStats(QueueStats(gramsOnHand: stats.gramsOnHand, bagsOnHand: stats.bagsOnHand, weeklyGrams: settings.weeklyGrams,
                            runwayWeeks: settings.weeklyGrams > 0 ? Double(stats.gramsOnHand) / Double(settings.weeklyGrams) : nil,
                            roasters: stats.roasters, settings: settings))
    }

    /// Saved notes for a bag, newest first, for showing before the network answers.
    func cachedNotes(for bagID: Bag.ID) -> [BagNote] {
        let descriptor = FetchDescriptor<CachedNote>(
            predicate: #Predicate { $0.bagID == bagID },
            sortBy: [SortDescriptor(\.createdAt, order: .reverse), SortDescriptor(\.id, order: .reverse)]
        )
        return ((try? context.fetch(descriptor)) ?? []).map(\.note)
    }

    /// Replaces a bag's saved notes with what the server just returned or the member just changed.
    func cacheNotes(_ notes: [BagNote], for bagID: Bag.ID) {
        do {
            try context.delete(model: CachedNote.self, where: #Predicate { $0.bagID == bagID })
            for note in notes { context.insert(CachedNote(note, bagID: bagID)) }
            try context.save()
        } catch {
            Log.app.error("Caching notes for bag \(bagID) failed: \(error)")
        }
    }

    /// The last action, so the list can say what happened and offer an undo.
    struct Change: Identifiable, Equatable {
        let id = UUID()
        let action: BagAction
        let before: Bag
        var message: String { action.confirmation(for: before) }
    }

    private(set) var lastChange: Change?

    func perform(_ action: BagAction, on bag: Bag, using client: APIClient) async throws(APIError) {
        let generation = generation
        let changed = try await client.perform(action, on: bag.id)
        guard generation == self.generation else { return }
        if let changed {
            replace(changed)
        } else {
            remove(bag.id)
        }
        lastChange = Change(action: action, before: bag)
    }

    func undo(_ change: Change, using client: APIClient) async throws(APIError) {
        guard change.action.canUndo else { return }
        dismiss(change)
        if change.action == .freeze || change.action == .freezeDoses {
            let previous = Set(change.before.freezes?.map(\.id) ?? [])
            guard let thawed = try await client.perform(.thaw, on: change.before.id) else { return }
            replace(thawed)
            if let added = thawed.freezes?.first(where: { !previous.contains($0.id) }) {
                replace(try await client.deleteFreeze(added.id))
            }
        } else if change.action == .thaw || change.action == .thawDoses {
            let again: BagAction = change.action == .thaw ? .freeze : .freezeDoses
            if let refrozen = try await client.perform(again, on: change.before.id) { replace(refrozen) }
        } else {
            replace(try await client.update(change.before.id, StatePatch(restoring: change.before)))
        }
    }

    func dismiss(_ change: Change) {
        if lastChange == change { lastChange = nil }
    }

    func reload(_ id: Bag.ID, using client: APIClient) async throws(APIError) {
        replace(try await client.bag(id))
    }

    /// Uploads a prepared JPEG. The bytes go straight into the image cache, so the new photo shows without a download.
    func setPhoto(_ jpeg: Data, for id: Bag.ID, using client: APIClient) async throws(APIError) {
        // Read before the upload, so signing out meanwhile keeps the photo off the phone.
        let cache = await BagImageLoader.shared.generation
        if let key = try await client.uploadImage(jpeg, for: id) {
            await BagImageLoader.shared.store(jpeg, for: key, bagID: id, generation: cache)
        }
        try await reload(id, using: client)
    }

    func setPhoto(from url: URL, for id: Bag.ID, using client: APIClient) async throws(APIError) {
        try await client.setImage(from: url, for: id)
        try await reload(id, using: client)
    }

    func setTastingNotes(_ names: [String], for id: Bag.ID, using client: APIClient) async throws(APIError) {
        replace(try await client.setTastingNotes(names, for: id))
    }

    func removePhoto(for id: Bag.ID, using client: APIClient) async throws(APIError) {
        try await client.removeImage(for: id)
        await BagImageLoader.shared.remove(bagID: id)
        try await reload(id, using: client)
    }

    func remove(_ id: Bag.ID) {
        bags.removeAll { $0.id == id }
        save(bags)
    }

    /// Adds a new bag, or updates it if a sync already brought it in. A bag listed twice crashes the list.
    func insert(_ bag: Bag) {
        if let index = bags.firstIndex(where: { $0.id == bag.id }) {
            bags[index] = bag
        } else {
            bags.insert(bag, at: 0)
        }
        save(bags)
    }

    func replace(_ bag: Bag) {
        guard let index = bags.firstIndex(where: { $0.id == bag.id }) else { return }
        bags[index] = bag
        save(bags)
    }

    func clear() {
        generation += 1
        syncTask = nil
        lastChange = nil
        lastError = nil
        bags = []
        priceLists = nil
        lastSynced = nil
        isOffline = false
        hasLoaded = false
        defaults.removeObject(forKey: Self.cursorKey)
        defaults.removeObject(forKey: Self.lastSyncedKey)
        defaults.removeObject(forKey: Self.statsKey)
        stats = nil
        Money.currency = "USD"
        do {
            try context.delete(model: CachedBag.self)
            try context.delete(model: CachedNote.self)
            try context.save()
        } catch {
            Log.app.error("Clearing the bag cache failed: \(error)")
        }
    }

    private func save(_ bags: [Bag]) {
        do {
            try context.delete(model: CachedBag.self)
            for (position, bag) in bags.enumerated() {
                context.insert(CachedBag(id: bag.id, position: position, payload: try APIClient.encoder.encode(bag)))
            }
            try context.save()
        } catch {
            Log.app.error("Saving the bag cache failed: \(error)")
        }
    }
}
