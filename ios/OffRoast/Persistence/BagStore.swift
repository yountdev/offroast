import Foundation
import OSLog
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
    /// The local calendar date (`YYYY-MM-DD`) of the last successful `/bags` fetch.
    private(set) var lastHydratedDate: String?
    /// The last sync couldn't reach the server, so everything shown is from the cache.
    private(set) var isOffline = false
    /// The Queue summary and account settings, from the last sync.
    private(set) var stats: QueueStats?
    /// The account's currency code, observed by price and Rewind views.
    private(set) var currency = "USD"
    /// Whether rest windows are enabled for the account, cached for offline use.
    private(set) var restWindowsEnabled = false
    /// Whether bag titles use explicit coffee names rather than composed structured fields.
    var coffeeNameEnabled: Bool { stats?.settings.coffeeNameEnabled ?? true }

    @ObservationIgnored let cache: BagCacheActor
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let persistsCursor: Bool
    @ObservationIgnored private let imageLoader: BagImageLoader
    @ObservationIgnored private let today: () -> String
    @ObservationIgnored private let encodeStats: (QueueStats) throws -> Data
    @ObservationIgnored private var syncTask: Task<Void, Never>?
    @ObservationIgnored private var syncForcesRefresh = false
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
        let finished =
            currentBags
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
    private static let lastHydratedDateKey = "lastHydratedDate"
    private static let statsKey = "stats"
    private static let currencyKey = "currency"
    private static let restWindowsEnabledKey = "restWindowsEnabled"
    private static let pendingClearKey = "pendingCacheClear"

    var hasPendingClear: Bool { defaults.bool(forKey: Self.pendingClearKey) }

    convenience init(
        container: ModelContainer,
        defaults: UserDefaults = .standard,
        persistsCursor: Bool = true,
        saveContext: (@Sendable () throws -> Void)? = nil,
        imageLoader: BagImageLoader = .shared,
        today: @escaping () -> String = { LocalDate.today },
        encodeStats: @escaping (QueueStats) throws -> Data = { try APIClient.encoder.encode($0) }
    ) {
        self.init(
            cache: BagCacheActor(modelContainer: container, saveContext: saveContext),
            defaults: defaults,
            persistsCursor: persistsCursor,
            imageLoader: imageLoader,
            today: today,
            encodeStats: encodeStats
        )
    }

    init(
        cache: BagCacheActor,
        defaults: UserDefaults = .standard,
        persistsCursor: Bool = true,
        imageLoader: BagImageLoader = .shared,
        today: @escaping () -> String = { LocalDate.today },
        encodeStats: @escaping (QueueStats) throws -> Data = { try APIClient.encoder.encode($0) }
    ) {
        self.cache = cache
        self.defaults = defaults
        self.persistsCursor = persistsCursor
        self.imageLoader = imageLoader
        self.today = today
        self.encodeStats = encodeStats
        lastSynced = defaults.object(forKey: Self.lastSyncedKey) as? Date
        lastHydratedDate = defaults.string(forKey: Self.lastHydratedDateKey)
        if let data = defaults.data(forKey: Self.statsKey) {
            do {
                stats = try APIClient.decoder.decode(QueueStats.self, from: data)
            } catch {
                Log.app.error("Decoding cached stats failed: \(error)")
                stats = nil
            }
        }
        currency = defaults.string(forKey: Self.currencyKey) ?? stats?.settings.currency ?? "USD"
        restWindowsEnabled = defaults.bool(forKey: Self.restWindowsEnabledKey)
        let initialGeneration = generation
        hydrationTask = Task { [weak self] in
            guard let self else { return }
            await self.hydrate(generation: initialGeneration)
        }
    }

    private func hydrate(generation: Int) async {
        if defaults.bool(forKey: Self.pendingClearKey) {
            let cleared = await enqueuePersistenceReturning { await $0.clear(generation: generation) }
            guard generation == self.generation else { return }
            guard cleared else { return }
            finishClear(generation: generation)
        }
        let cached = await cache.loadBags()
        guard generation == self.generation, !hasMutatedBags else { return }
        bags = cached
        hasLoaded = !cached.isEmpty
    }

    @discardableResult
    func refresh(using client: APIClient) async throws(APIError) -> Bool {
        let generation = generation
        let requestDate = today()
        do {
            let fresh = try await client.bags()
            guard generation == self.generation else { return false }
            bags = fresh
            hasLoaded = true
            hasMutatedBags = true
            isOffline = false
            let saved = await enqueuePersistenceReturning { await $0.syncBags(fresh, generation: generation) }
            guard generation == self.generation else { return false }
            if saved {
                // The full list has replaced whatever a failed sign-out clear left behind.
                defaults.removeObject(forKey: Self.pendingClearKey)
                lastHydratedDate = requestDate
                defaults.set(requestDate, forKey: Self.lastHydratedDateKey)
                lastError = nil
            }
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
    func sync(with session: SessionStore, forceRefresh: Bool = false) async {
        await sync(in: session, forceRefresh: forceRefresh)
    }

    /// Pulls what changed since the last sync. Notes are mirrored row by row; bags are refetched
    /// from `/bags` when a table behind them changed, the local calendar day rolled over, or a
    /// forced refresh is requested, since rest stage and status are computed on the server.
    /// Calls made while a sync is running wait for that one instead of starting another.
    func sync(using client: APIClient, forceRefresh: Bool = false) async throws(APIError) {
        let generation = generation
        while let running = syncTask {
            let alreadyForcing = syncForcesRefresh
            await running.value
            guard generation == self.generation else { return }
            if !forceRefresh || alreadyForcing {
                if let lastError { throw lastError }
                return
            }
        }
        var failure: APIError?
        let task = Task {
            defer {
                // After a `clear()` this may be a newer sync's task.
                if generation == self.generation {
                    self.syncTask = nil
                    self.syncForcesRefresh = false
                }
            }
            do throws(APIError) {
                try await self.performSync(using: client, forceRefresh: forceRefresh)
            } catch {
                failure = error
            }
        }
        syncTask = task
        syncForcesRefresh = forceRefresh
        await task.value
        if let failure { throw failure }
    }

    private func performSync(using client: APIClient, forceRefresh: Bool) async throws(APIError) {
        let generation = generation
        await hydrationTask?.value
        guard generation == self.generation else { return }
        if defaults.bool(forKey: Self.pendingClearKey) {
            let cleared = await enqueuePersistenceReturning { await $0.clear(generation: generation) }
            guard generation == self.generation else { return }
            if cleared { finishClear(generation: generation) }
        }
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
        let needsRefresh =
            forceRefresh || changes.touchesBags || !hasLoaded || bags.isEmpty || lastHydratedDate != today()
        var persisted = true
        // Totals and settings are cheap, and any change can move them.
        let statsResult: Result<QueueStats, APIError>
        if needsRefresh {
            async let pendingStats = Self.fetchStats(using: client)
            persisted = try await refresh(using: client)
            statsResult = await pendingStats
        } else {
            statsResult = await Self.fetchStats(using: client)
        }
        guard generation == self.generation else { return }
        let applied = await apply(changes)
        persisted = persisted && applied
        guard generation == self.generation else { return }
        switch statsResult {
        case .success(let fresh):
            setStats(fresh)
        case .failure(let error):
            if error.isUnauthorized {
                lastError = error
                hasLoaded = true
                isOffline = error.isOffline
                throw error
            }
            if !error.isCancelled {
                Log.app.error("Loading stats during sync failed: \(error)")
            }
        }
        guard generation == self.generation else { return }
        do throws(APIError) {
            let enabled = try await client.restWindowsEnabled()
            guard generation == self.generation else { return }
            setRestWindowsEnabled(enabled)
        } catch {
            guard generation == self.generation else { return }
            if error.isUnauthorized {
                lastError = error
                hasLoaded = true
                isOffline = error.isOffline
                throw error
            }
            if !error.isCancelled {
                Log.app.error("Loading rest settings during sync failed: \(error)")
            }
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

    private nonisolated static func fetchStats(using client: APIClient) async -> Result<QueueStats, APIError> {
        do throws(APIError) {
            return .success(try await client.stats())
        } catch {
            return .failure(error)
        }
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

    private func setCurrency(_ code: String) {
        currency = code
        defaults.set(code, forKey: Self.currencyKey)
        if defaults === UserDefaults.standard {
            Money.currency = code
        }
    }

    private func setStats(_ fresh: QueueStats) {
        stats = fresh
        setCurrency(fresh.settings.currency ?? "USD")
        do {
            defaults.set(try encodeStats(fresh), forKey: Self.statsKey)
        } catch {
            Log.app.error("Encoding cached stats failed: \(error)")
        }
    }

    /// Updates the cached rest-windows setting right away when toggled in Settings or refreshed during sync.
    func setRestWindowsEnabled(_ enabled: Bool) {
        restWindowsEnabled = enabled
        defaults.set(enabled, forKey: Self.restWindowsEnabledKey)
    }

    /// Settings just saved from the Settings tab, so the Queue reflects them before the next sync.
    func settingsChanged(_ settings: AccountSettings) {
        if let code = settings.currency {
            setCurrency(code)
        }
        guard let stats else { return }
        setStats(
            QueueStats(
                gramsOnHand: stats.gramsOnHand, bagsOnHand: stats.bagsOnHand, weeklyGrams: settings.weeklyGrams,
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
        var pendingFreezeID: Freeze.ID? = nil
        func message(coffeeName: Bool) -> String { action.confirmation(for: before, coffeeName: coffeeName) }
    }

    private(set) var lastChange: Change?
    private(set) var pendingActions: [Bag.ID: BagAction] = [:]
    private(set) var undoingChangeID: UUID?

    func perform(_ action: BagAction, on bag: Bag, using client: APIClient) async throws(APIError) {
        guard pendingActions[bag.id] == nil else { return }
        let generation = generation
        pendingActions[bag.id] = action
        defer {
            if generation == self.generation { pendingActions.removeValue(forKey: bag.id) }
        }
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
        guard change.action.canUndo, undoingChangeID == nil else { return }
        let generation = generation
        undoingChangeID = change.id
        defer {
            if generation == self.generation, undoingChangeID == change.id {
                undoingChangeID = nil
            }
        }
        if change.action == .freeze || change.action == .freezeDoses {
            let pendingFreezeID =
                change.pendingFreezeID ?? (lastChange?.id == change.id ? lastChange?.pendingFreezeID : nil)
            if let pendingFreezeID {
                let cleaned = try await client.deleteFreeze(pendingFreezeID)
                guard generation == self.generation else { return }
                replace(cleaned)
            } else {
                let previous = Set(change.before.freezes?.map(\.id) ?? [])
                if let thawed = try await client.perform(.thaw, on: change.before.id) {
                    guard generation == self.generation else { return }
                    replace(thawed)
                    if let added = thawed.freezes?.first(where: { !previous.contains($0.id) }) {
                        if lastChange?.id == change.id {
                            lastChange?.pendingFreezeID = added.id
                        }
                        let cleaned = try await client.deleteFreeze(added.id)
                        guard generation == self.generation else { return }
                        replace(cleaned)
                    }
                }
            }
        } else if change.action == .thaw || change.action == .thawDoses {
            let again: BagAction = change.action == .thaw ? .freeze : .freezeDoses
            if let refrozen = try await client.perform(again, on: change.before.id) {
                guard generation == self.generation else { return }
                replace(refrozen)
            }
        } else {
            let restored = try await client.update(change.before.id, StatePatch(restoring: change.before))
            guard generation == self.generation else { return }
            replace(restored)
        }
        guard generation == self.generation else { return }
        dismiss(change)
    }

    func dismiss(_ change: Change) {
        if lastChange?.id == change.id { lastChange = nil }
    }

    func reload(_ id: Bag.ID, using client: APIClient) async throws(APIError) {
        let generation = generation
        let bag = try await client.bag(id)
        guard generation == self.generation else { return }
        replace(bag)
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
        let generation = generation
        try await client.setImage(from: url, for: id)
        guard generation == self.generation else { return }
        try await reload(id, using: client)
    }

    func setTastingNotes(_ names: [String], for id: Bag.ID, using client: APIClient) async throws(APIError) {
        let generation = generation
        let updated = try await client.setTastingNotes(names, for: id)
        guard generation == self.generation else { return }
        replace(updated)
    }

    func removePhoto(for id: Bag.ID, using client: APIClient) async throws(APIError) {
        let generation = generation
        try await client.removeImage(for: id)
        guard generation == self.generation else { return }
        await imageLoader.remove(bagID: id)
        guard generation == self.generation else { return }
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
        syncForcesRefresh = false
        hydrationTask?.cancel()
        hydrationTask = nil
        hasMutatedBags = false
        lastChange = nil
        pendingActions = [:]
        undoingChangeID = nil
        lastError = nil
        bags = []
        priceLists = nil
        lastSynced = nil
        lastHydratedDate = nil
        isOffline = false
        hasLoaded = false
        defaults.removeObject(forKey: Self.cursorKey)
        defaults.removeObject(forKey: Self.lastSyncedKey)
        defaults.removeObject(forKey: Self.lastHydratedDateKey)
        defaults.removeObject(forKey: Self.statsKey)
        defaults.removeObject(forKey: Self.restWindowsEnabledKey)
        stats = nil
        restWindowsEnabled = false
        setCurrency("USD")
        defaults.set(true, forKey: Self.pendingClearKey)
        enqueuePersistence { [weak self] cache in
            let cleared = await cache.clear(generation: generation)
            guard cleared else { return }
            await self?.finishClear(generation: generation)
        }
    }

    /// Retries a pending sign-out cache clear on foreground activation.
    func retryPendingClearIfNeeded() {
        // A running sync handles the clear itself, and a clear here could wipe what it just saved.
        guard defaults.bool(forKey: Self.pendingClearKey), syncTask == nil else { return }
        let generation = generation
        enqueuePersistence { [weak self] cache in
            let cleared = await cache.clear(generation: generation)
            guard cleared else { return }
            await self?.finishClear(generation: generation)
        }
    }

    private func finishClear(generation: Int) {
        guard generation == self.generation else { return }
        // A retried clear can run after a later sync saved a cursor, which would leave the cache empty.
        defaults.removeObject(forKey: Self.cursorKey)
        defaults.removeObject(forKey: Self.lastHydratedDateKey)
        lastHydratedDate = nil
        defaults.removeObject(forKey: Self.pendingClearKey)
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

extension BagStore {
    /// Syncs using the active session and routes unauthorized responses back through `SessionStore`.
    func sync(in session: SessionStore, using client: APIClient? = nil, forceRefresh: Bool = false) async {
        guard session.isSignedIn else { return }
        do throws(APIError) {
            try await sync(using: client ?? session.client, forceRefresh: forceRefresh)
        } catch {
            if error.isCancelled { return }
            Log.app.error("Sync failed: \(error)")
            session.handle(error)
        }
    }

    /// Refreshes bags after a mutation, routing auth failures through `SessionStore` and returning
    /// non-cancellation errors so callers can surface feedback instead of swallowing them.
    @discardableResult
    func refreshAfterMutation(with session: SessionStore, using client: APIClient? = nil) async -> APIError? {
        guard session.isSignedIn else { return nil }
        do throws(APIError) {
            try await refresh(using: client ?? session.client)
            return nil
        } catch {
            if error.isCancelled { return nil }
            Log.app.error("Post-mutation refresh failed: \(error)")
            session.handle(error)
            return error
        }
    }
}
