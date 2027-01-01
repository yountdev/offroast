import OSLog
import Foundation
import Observation
import SwiftData

@Observable
final class BagStore {
    /// The last orders and subscriptions loaded, so Prices opens with them while it refreshes.
    var priceLists: (orders: [OrderSummary], subscriptions: [Subscription])?
    private(set) var bags: [Bag] = []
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

    @ObservationIgnored private let context: ModelContext
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let persistsCursor: Bool
    @ObservationIgnored private let saveContext: () throws -> Void
    @ObservationIgnored private let imageLoader: BagImageLoader
    @ObservationIgnored private let today: () -> String
    @ObservationIgnored private var syncTask: Task<Void, Never>?
    @ObservationIgnored private var syncForcesRefresh = false
    /// Moves on every `clear()`, so a response that was already on its way can't refill the cache.
    @ObservationIgnored private(set) var generation = 0

    private static let cursorKey = "syncCursor"
    private static let lastSyncedKey = "lastSynced"
    private static let lastHydratedDateKey = "lastHydratedDate"
    private static let statsKey = "stats"
    private static let currencyKey = "currency"

    init(
        context: ModelContext,
        defaults: UserDefaults = .standard,
        persistsCursor: Bool = true,
        saveContext: (() throws -> Void)? = nil,
        imageLoader: BagImageLoader = .shared,
        today: @escaping () -> String = { LocalDate.today }
    ) {
        self.context = context
        self.defaults = defaults
        self.persistsCursor = persistsCursor
        self.saveContext = saveContext ?? { try context.save() }
        self.imageLoader = imageLoader
        self.today = today
        lastSynced = defaults.object(forKey: Self.lastSyncedKey) as? Date
        lastHydratedDate = defaults.string(forKey: Self.lastHydratedDateKey)
        stats = defaults.data(forKey: Self.statsKey).flatMap { try? APIClient.decoder.decode(QueueStats.self, from: $0) }
        currency = defaults.string(forKey: Self.currencyKey) ?? stats?.settings.currency ?? "USD"
        let cached = (try? context.fetch(FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)]))) ?? []
        bags = cached.compactMap(\.bag)
        hasLoaded = !bags.isEmpty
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
            isOffline = false
            let saved = save(fresh)
            if saved {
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
        if forceRefresh || changes.touchesBags || !hasLoaded || bags.isEmpty || lastHydratedDate != today() {
            persisted = try await refresh(using: client)
        }
        guard generation == self.generation else { return }
        let applied = apply(changes)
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
    func apply(_ changes: ChangeSet) -> Bool {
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
            if hasLoaded || !bags.isEmpty {
                let known = Set(bags.map(\.id))
                for note in try context.fetch(FetchDescriptor<CachedNote>()) where !known.contains(note.bagID) {
                    context.delete(note)
                }
            }
            try saveContext()
            return true
        } catch {
            Log.app.error("Applying changes failed: \(error)")
            return false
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
        defaults.set(try? APIClient.encoder.encode(fresh), forKey: Self.statsKey)
    }

    /// Settings just saved from the Settings tab, so the Queue reflects them before the next sync.
    func settingsChanged(_ settings: AccountSettings) {
        if let code = settings.currency {
            setCurrency(code)
        }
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
            let previous = Set(change.before.freezes?.map(\.id) ?? [])
            if let thawed = try await client.perform(.thaw, on: change.before.id) {
                guard generation == self.generation else { return }
                replace(thawed)
                if let added = thawed.freezes?.first(where: { !previous.contains($0.id) }) {
                    let cleaned = try await client.deleteFreeze(added.id)
                    guard generation == self.generation else { return }
                    replace(cleaned)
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
        syncForcesRefresh = false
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
        stats = nil
        setCurrency("USD")
        do {
            try context.delete(model: CachedBag.self)
            try context.delete(model: CachedNote.self)
            try context.save()
        } catch {
            Log.app.error("Clearing the bag cache failed: \(error)")
        }
    }

    @discardableResult
    private func save(_ bags: [Bag]) -> Bool {
        do {
            try context.delete(model: CachedBag.self)
            for (position, bag) in bags.enumerated() {
                context.insert(CachedBag(id: bag.id, position: position, payload: try APIClient.encoder.encode(bag)))
            }
            try saveContext()
            return true
        } catch {
            Log.app.error("Saving the bag cache failed: \(error)")
            return false
        }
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
}
