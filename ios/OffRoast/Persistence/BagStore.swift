import Foundation
import Observation
import OSLog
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

    @ObservationIgnored let cache: BagCacheActor
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let persistsCursor: Bool
    @ObservationIgnored private let imageLoader: BagImageLoader
    @ObservationIgnored private var syncTask: Task<Void, Never>?
    @ObservationIgnored private var hydrationTask: Task<Void, Never>?
    @ObservationIgnored private var persistenceTask: Task<Void, Never>?
    @ObservationIgnored private var hasMutatedBags = false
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

    convenience init(
        container: ModelContainer,
        defaults: UserDefaults = .standard,
        persistsCursor: Bool = true,
        saveContext: (@Sendable () throws -> Void)? = nil,
        imageLoader: BagImageLoader = .shared
    ) {
        self.init(
            cache: BagCacheActor(modelContainer: container, saveContext: saveContext),
            defaults: defaults,
            persistsCursor: persistsCursor,
            imageLoader: imageLoader
        )
    }

    init(
        cache: BagCacheActor,
        defaults: UserDefaults = .standard,
        persistsCursor: Bool = true,
        imageLoader: BagImageLoader = .shared
    ) {
        self.cache = cache
        self.defaults = defaults
        self.persistsCursor = persistsCursor
        self.imageLoader = imageLoader
        lastSynced = defaults.object(forKey: Self.lastSyncedKey) as? Date
        stats = defaults.data(forKey: Self.statsKey).flatMap { try? APIClient.decoder.decode(QueueStats.self, from: $0) }
        let initialGeneration = generation
        hydrationTask = Task { [weak self] in
            guard let self else { return }
            await self.hydrate(generation: initialGeneration)
        }
    }

    private func hydrate(generation: Int) async {
        let cached = await cache.loadBags()
        guard generation == self.generation, !hasMutatedBags else { return }
        bags = cached
        hasLoaded = !cached.isEmpty
    }

    @discardableResult
    func refresh(using client: APIClient) async throws(APIError) -> Bool {
        let generation = generation
        do {
            let fresh = try await client.bags()
            guard generation == self.generation else { return false }
            bags = fresh
            hasLoaded = true
            hasMutatedBags = true
            isOffline = false
            let saved = await enqueuePersistenceReturning { await $0.syncBags(fresh, generation: generation) }
            guard generation == self.generation else { return false }
            if saved { lastError = nil }
            return saved
        } catch {
            guard generation == self.generation else { return false }
            if error.isCancelled { throw error }
            lastError = error
            hasLoaded = true
            isOffline = error.isOffline
            throw error
        }
    }

    /// Syncs when signed in, logging failures and signing out if the server rejects the session.
    func sync(with session: SessionStore) async {
        guard session.isSignedIn else { return }
        do throws(APIError) {
            try await sync(using: session.client)
        } catch {
            if error.isCancelled { return }
            Log.app.error("Sync failed: \(error)")
            session.handle(error)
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
        await hydrationTask?.value
        guard generation == self.generation else { return }
        let cursor = persistsCursor ? defaults.string(forKey: Self.cursorKey) : nil
        let changes: ChangeSet
        do {
            changes = try await client.changes(since: cursor)
        } catch {
            guard generation == self.generation else { return }
            if error.isCancelled { throw error }
            lastError = error
            hasLoaded = true
            isOffline = error.isOffline
            throw error
        }
        guard generation == self.generation else { return }
        var persisted = true
        if changes.touchesBags || !hasLoaded || bags.isEmpty {
            persisted = try await refresh(using: client)
        }
        guard generation == self.generation else { return }
        let applied = await apply(changes)
        persisted = persisted && applied
        // Totals and settings are cheap, and any change can move them.
        do throws(APIError) {
            let fresh = try await client.stats()
            guard generation == self.generation else { return }
            setStats(fresh)
        } catch {
            guard generation == self.generation else { return }
            if error.isUnauthorized {
                lastError = error
                hasLoaded = true
                isOffline = error.isOffline
                throw error
            }
            Log.app.error("Loading stats during sync failed: \(error)")
        }
        guard generation == self.generation else { return }
        await waitForPersistence()
        guard generation == self.generation else { return }
        if persisted {
            if persistsCursor {
                defaults.set(changes.cursor, forKey: Self.cursorKey)
            }
            let now = Date.now
            defaults.set(now, forKey: Self.lastSyncedKey)
            lastSynced = now
            lastError = nil
        }
        isOffline = false
    }

    @discardableResult
    func apply(_ changes: ChangeSet) async -> Bool {
        let generation = generation
        let knownBagIDs = Set(bags.map(\.id))
        let pruneOrphans = hasLoaded || !bags.isEmpty
        return await enqueuePersistenceReturning {
            await $0.apply(changes, knownBagIDs: knownBagIDs, pruneOrphans: pruneOrphans, generation: generation)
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
    func cachedNotes(for bagID: Bag.ID) async -> [BagNote] {
        await waitForPersistence()
        return await cache.cachedNotes(for: bagID)
    }

    /// Replaces a bag's saved notes with what the server just returned or the member just changed.
    func cacheNotes(_ notes: [BagNote], for bagID: Bag.ID) {
        let generation = generation
        enqueuePersistence { await $0.cacheNotes(notes, for: bagID, generation: generation) }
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
        let generation = generation
        let cache = await imageLoader.generation
        if let key = try await client.uploadImage(jpeg, for: id) {
            guard generation == self.generation else { return }
            await imageLoader.store(jpeg, for: key, bagID: id, generation: cache)
        }
        guard generation == self.generation else { return }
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
        await imageLoader.remove(bagID: id)
        try await reload(id, using: client)
    }

    func remove(_ id: Bag.ID) {
        guard let index = bags.firstIndex(where: { $0.id == id }) else { return }
        bags.remove(at: index)
        hasMutatedBags = true
        let generation = generation
        enqueuePersistence { await $0.removeBag(id: id, removedPosition: index, generation: generation) }
    }

    /// Adds a new bag, or updates it if a sync already brought it in. A bag listed twice crashes the list.
    func insert(_ bag: Bag) {
        hasMutatedBags = true
        let generation = generation
        if let index = bags.firstIndex(where: { $0.id == bag.id }) {
            guard bags[index] != bag else { return }
            bags[index] = bag
            enqueuePersistence { await $0.replaceBag(bag, at: index, generation: generation) }
        } else {
            bags.insert(bag, at: 0)
            let orderedIDs = bags.map(\.id)
            enqueuePersistence { await $0.insertBag(bag, orderedIDs: orderedIDs, generation: generation) }
        }
    }

    func replace(_ bag: Bag) {
        guard let index = bags.firstIndex(where: { $0.id == bag.id }) else { return }
        guard bags[index] != bag else { return }
        bags[index] = bag
        hasMutatedBags = true
        let generation = generation
        enqueuePersistence { await $0.replaceBag(bag, at: index, generation: generation) }
    }

    func clear() {
        generation += 1
        let generation = generation
        syncTask = nil
        hydrationTask?.cancel()
        hydrationTask = nil
        hasMutatedBags = false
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
        enqueuePersistence { await $0.clear(generation: generation) }
    }

    /// Waits for startup hydration and all queued background persistence operations to complete.
    func waitForPersistence() async {
        if let hydrationTask {
            await hydrationTask.value
        }
        while let task = persistenceTask {
            await task.value
            if persistenceTask == task { break }
        }
    }

    func cacheMetrics() async -> BagCacheActor.Metrics {
        await waitForPersistence()
        return await cache.metrics
    }

    func resetCacheMetrics() async {
        await waitForPersistence()
        await cache.resetMetrics()
    }

    private func enqueuePersistence(_ operation: @escaping @Sendable (BagCacheActor) async -> Void) {
        let previous = persistenceTask
        let cache = cache
        persistenceTask = Task.detached {
            await previous?.value
            await operation(cache)
        }
    }

    private func enqueuePersistenceReturning<T: Sendable>(
        _ operation: @escaping @Sendable (BagCacheActor) async -> T
    ) async -> T {
        let previous = persistenceTask
        let cache = cache
        let task = Task.detached { () -> T in
            await previous?.value
            return await operation(cache)
        }
        persistenceTask = Task.detached {
            _ = await task.value
        }
        return await task.value
    }
}
