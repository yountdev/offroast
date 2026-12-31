import Foundation
import Observation
import SwiftData
import Synchronization
import Testing
@testable import OffRoast

@MainActor
@Suite("BagStore")
struct BagStoreTests {
    // Swift Testing makes a new suite instance per test, so each test gets its own store.
    // The container has to outlive the store: SwiftData crashes if a context outlives its container.
    private let container: ModelContainer
    private let defaults: UserDefaults

    init() throws {
        container = try ModelContainer(for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "BagStoreTests-\(UUID())"))
    }

    private func makeStore() -> (store: BagStore, container: ModelContainer, defaults: UserDefaults) {
        (BagStore(container: container, defaults: defaults), container, defaults)
    }

    private func makeBag(
        id: Int,
        name: String = "Kamwangi",
        state: BagState = .sealed,
        emptiedOn: String? = nil,
        roaster: String? = nil
    ) throws -> Bag {
        var object: [String: Any] = [
            "id": id, "name": name, "state": state.rawValue, "caffeine": "regular", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
        ]
        if let emptiedOn { object["emptied_on"] = emptiedOn }
        if let roaster { object["roaster"] = ["id": id, "name": roaster] }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private func decode(_ json: String) throws -> ChangeSet {
        try APIClient.decoder.decode(ChangeSet.self, from: Data(json.utf8))
    }

    private func cachedBagCount(_ container: ModelContainer) throws -> Int {
        try ModelContext(container).fetchCount(FetchDescriptor<CachedBag>())
    }

    @Test func insertAddsABagOnce() async throws {
        let (store, container, _) = makeStore()
        let bag = try makeBag(id: 42)
        store.insert(bag)
        store.insert(bag)
        await store.waitForPersistence()
        #expect(store.bags.map(\.id) == [42])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func insertUpdatesABagWithTheSameID() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 42, name: "Old"))
        store.insert(try makeBag(id: 42, name: "New"))
        await store.waitForPersistence()
        #expect(store.bags.count == 1)
        #expect(store.bags.first?.name == "New")
    }

    @Test func insertedBagsSurviveANewStoreOnTheSameContainer() async throws {
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 7, name: "Cached"))
        await store.waitForPersistence()
        let reloaded = BagStore(container: container, defaults: defaults)
        await reloaded.waitForPersistence()
        #expect(reloaded.bags.map(\.name) == ["Cached"])
        #expect(reloaded.hasLoaded)
    }

    @Test func replaceSwapsTheBagWithTheSameID() async throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Before"))
        store.replace(try makeBag(id: 1, name: "After"))
        await store.waitForPersistence()
        #expect(store.bags.map(\.name) == ["After"])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func replaceIgnoresAnUnknownBag() async throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.replace(try makeBag(id: 2, name: "Stranger"))
        await store.waitForPersistence()
        #expect(store.bags.map(\.id) == [1])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func removeDropsTheBag() async throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.insert(try makeBag(id: 2))
        store.remove(1)
        await store.waitForPersistence()
        #expect(store.bags.map(\.id) == [2])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func clearEmptiesBagsAndTheSyncCursor() async throws {
        let (store, container, defaults) = makeStore()
        defaults.set("abc", forKey: "syncCursor")
        store.insert(try makeBag(id: 1))
        store.clear()
        await store.waitForPersistence()
        #expect(store.bags.isEmpty)
        #expect(store.hasLoaded == false)
        #expect(try cachedBagCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == nil)
    }

    @Test func applyDropsNotesForBagsThatAreNotKnown() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.apply(try decode(#"{"cursor":"c1","changes":{"bag_notes":[{"id":5,"bag_id":1,"body":"Known","created_at":"2026-12-27T16:28:00.063Z"},{"id":6,"bag_id":2,"body":"Orphan","created_at":"2026-12-27T16:28:00.063Z"}]}}"#))
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Known"])
        #expect(await store.cachedNotes(for: 2).isEmpty)
    }

    @Test func applyLeavesBagsAlone() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Kept"))
        store.apply(try decode(#"{"cursor":"c1","full":true,"changes":{"bag_notes":[]}}"#))
        await store.waitForPersistence()
        #expect(store.bags.map(\.name) == ["Kept"])
    }

    @Test func cachedNotesRoundTrip() async throws {
        let (store, _, _) = makeStore()
        let notes = [
            BagNote(id: 1, body: "Older", createdAt: "2026-12-01T00:00:00.000Z"),
            BagNote(id: 2, body: "Newer", createdAt: "2026-12-20T00:00:00.000Z"),
        ]
        store.cacheNotes(notes, for: 3)
        #expect(await store.cachedNotes(for: 3) == Array(notes.reversed()))
        #expect(await store.cachedNotes(for: 4).isEmpty)
    }

    @Test func cacheNotesReplacesThePreviousNotesForThatBag() async throws {
        let (store, _, _) = makeStore()
        store.cacheNotes([BagNote(id: 1, body: "Gone", createdAt: "2026-12-01T00:00:00.000Z")], for: 3)
        store.cacheNotes([BagNote(id: 2, body: "Kept", createdAt: "2026-12-02T00:00:00.000Z")], for: 3)
        #expect(await store.cachedNotes(for: 3).map(\.body) == ["Kept"])
    }

    @Test func settingsChangedUpdatesTheStats() throws {
        let (_, _, defaults) = makeStore()
        let stats = QueueStats(gramsOnHand: 500, bagsOnHand: 2, weeklyGrams: 250, runwayWeeks: 2, roasters: [],
                               settings: AccountSettings(weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true))
        defaults.set(try APIClient.encoder.encode(stats), forKey: "stats")
        let reloaded = BagStore(container: container, defaults: defaults)

        let settings = AccountSettings(weeklyGrams: 100, upNextEnabled: false, showRoastLevel: true, coffeeNameEnabled: false)
        reloaded.settingsChanged(settings)

        #expect(reloaded.stats?.settings == settings)
        #expect(reloaded.stats?.weeklyGrams == 100)
        #expect(reloaded.stats?.gramsOnHand == 500)
        #expect(reloaded.stats?.bagsOnHand == 2)
        #expect(reloaded.stats?.runwayWeeks == 5)
    }

    @Test func settingsChangedDoesNothingWithoutStats() throws {
        let (store, _, _) = makeStore()
        store.settingsChanged(AccountSettings(weeklyGrams: 100, upNextEnabled: false, showRoastLevel: true, coffeeNameEnabled: false))
        #expect(store.stats == nil)
    }

    @Test func finishedBagsOrdersDescendingWithMissingDatesLast() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Sealed", state: .sealed))
        store.insert(try makeBag(id: 2, name: "No Date", state: .empty))
        store.insert(try makeBag(id: 3, name: "Older", state: .empty, emptiedOn: "2026-10-01"))
        store.insert(try makeBag(id: 4, name: "Newest", state: .empty, emptiedOn: "2026-12-15"))

        #expect(store.finishedBags.map(\.id) == [4, 3, 2])
    }

    @Test func derivedCachesInvalidateOnInsertReplaceRemoveAndClear() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "First", state: .empty, emptiedOn: "2026-11-01", roaster: "Alo"))

        // Populate all three derived caches.
        #expect(store.finishedBags.map(\.id) == [1])
        #expect(store.historyFilterChoices[.roaster] == ["Alo"])
        #expect(store.bagStats.totalBags == 1)

        // insert invalidates caches.
        store.insert(try makeBag(id: 2, name: "Second", state: .empty, emptiedOn: "2026-12-01", roaster: "Onyx"))
        #expect(store.finishedBags.map(\.id) == [2, 1])
        #expect(store.historyFilterChoices[.roaster] == ["Alo", "Onyx"])
        #expect(store.bagStats.totalBags == 2)
        #expect(store.bagStats.stateCounts[.empty] == 2)

        // replace invalidates caches (including transitioning out of finished state).
        store.replace(try makeBag(id: 2, name: "Second Reopened", state: .open, roaster: "Sey"))
        #expect(store.finishedBags.map(\.id) == [1])
        #expect(store.historyFilterChoices[.roaster] == ["Alo"])
        #expect(store.bagStats.totalBags == 2)
        #expect(store.bagStats.stateCounts[.open] == 1)
        #expect(store.bagStats.stateCounts[.empty] == 1)

        // remove invalidates caches.
        store.remove(1)
        #expect(store.finishedBags.isEmpty)
        #expect(store.historyFilterChoices[.roaster] == [])
        #expect(store.bagStats.totalBags == 1)

        // clear invalidates caches.
        store.clear()
        #expect(store.finishedBags.isEmpty)
        let allChoicesEmpty = store.historyFilterChoices.values.allSatisfy(\.isEmpty)
        #expect(allChoicesEmpty)
        #expect(store.bagStats.totalBags == 0)
    }

    @Test func derivedGettersTrackBagChangesEvenOnCacheHits() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Initial", state: .empty, emptiedOn: "2026-11-01", roaster: "Alo"))

        // Warm all three caches first so the tracked reads hit the cache.
        _ = store.finishedBags
        _ = store.historyFilterChoices
        _ = store.bagStats

        let finishedChanged = Mutex(false)
        withObservationTracking {
            _ = store.finishedBags
        } onChange: {
            finishedChanged.withLock { $0 = true }
        }

        let choicesChanged = Mutex(false)
        withObservationTracking {
            _ = store.historyFilterChoices
        } onChange: {
            choicesChanged.withLock { $0 = true }
        }

        let statsChanged = Mutex(false)
        withObservationTracking {
            _ = store.bagStats
        } onChange: {
            statsChanged.withLock { $0 = true }
        }

        store.insert(try makeBag(id: 2, name: "Added", state: .empty, emptiedOn: "2026-12-01", roaster: "Onyx"))

        #expect(finishedChanged.withLock { $0 })
        #expect(choicesChanged.withLock { $0 })
        #expect(statsChanged.withLock { $0 })
    }

    @Test func derivedCachesHandleLargeFinishedArchive() async throws {
        for index in 1...500 {
            let month = String(format: "%02d", (index % 12) + 1)
            let day = String(format: "%02d", (index % 28) + 1)
            let date = index % 25 == 0 ? nil : "2026-\(month)-\(day)"
            let bag = try makeBag(id: index, name: "Coffee \(index)", state: .empty, emptiedOn: date, roaster: "Roaster \(index % 20)")
            container.mainContext.insert(CachedBag(id: bag.id, position: index - 1, payload: try APIClient.encoder.encode(bag)))
        }
        try container.mainContext.save()
        let store = BagStore(container: container, defaults: defaults)
        await store.waitForPersistence()

        let finished = store.finishedBags
        #expect(finished.count == 500)
        #expect(store.finishedBags == finished)
        #expect(store.historyFilterChoices[.roaster]?.count == 20)
        #expect(store.bagStats.totalBags == 500)
        #expect(store.bagStats.stateCounts[.empty] == 500)
    }

    @Test func replaceWithUnchangedBagSkipsBackgroundWrites() async throws {
        let (store, _, _) = makeStore()
        let bag = try makeBag(id: 10, name: "Unchanged")
        store.insert(bag)
        await store.resetCacheMetrics()

        store.replace(bag)
        let metrics = await store.cacheMetrics()

        #expect(metrics.bagEncodes == 0)
        #expect(metrics.bagSaves == 0)
    }

    @Test func staleGenerationWritesAfterClearAreIgnored() async throws {
        let (store, container, _) = makeStore()
        let staleGeneration = store.generation
        let staleBag = try makeBag(id: 99, name: "Stale")
        let staleNotes = [BagNote(id: 1, body: "Stale note", createdAt: "2026-12-27T16:28:00.063Z")]
        let staleChanges = try decode(#"{"cursor":"c1","changes":{"bag_notes":[{"id":2,"bag_id":99,"body":"Stale sync","created_at":"2026-12-27T16:28:00.063Z"}]}}"#)

        store.clear()
        await store.waitForPersistence()
        await store.resetCacheMetrics()

        await store.cache.replaceBag(staleBag, at: 0, generation: staleGeneration)
        await store.cache.insertBag(staleBag, orderedIDs: [staleBag.id], generation: staleGeneration)
        await store.cache.syncBags([staleBag], generation: staleGeneration)
        await store.cache.cacheNotes(staleNotes, for: staleBag.id, generation: staleGeneration)
        await store.cache.apply(staleChanges, knownBagIDs: [staleBag.id], generation: staleGeneration)

        let metrics = await store.cacheMetrics()
        #expect(metrics.bagEncodes == 0)
        #expect(metrics.bagSaves == 0)
        #expect(metrics.noteSaves == 0)
        #expect(try cachedBagCount(container) == 0)
        #expect(await store.cachedNotes(for: staleBag.id).isEmpty)
    }

    @Test func clearSerializesAheadOfSubsequentWrites() async throws {
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 1, name: "BeforeSignOut"))
        store.clear()
        store.insert(try makeBag(id: 2, name: "AfterSignIn"))
        await store.waitForPersistence()

        #expect(try cachedBagCount(container) == 1)
        let reloaded = BagStore(container: container, defaults: defaults)
        await reloaded.waitForPersistence()
        #expect(reloaded.bags.map(\.id) == [2])
        #expect(reloaded.bags.map(\.name) == ["AfterSignIn"])
    }

    @Test func incrementalMutationsEncodeAtMostOneBagOn500BagDataset() async throws {
        let (store, container, defaults) = makeStore()
        let initialBags = try (1...500).map { try makeBag(id: $0, name: "Bag \($0)") }
        await store.cache.syncBags(initialBags, generation: store.generation)

        let hydrated = BagStore(container: container, defaults: defaults)
        await hydrated.waitForPersistence()
        #expect(hydrated.bags.count == 500)
        #expect(hydrated.bags.first?.id == 1)
        #expect(hydrated.bags.last?.id == 500)

        await hydrated.resetCacheMetrics()

        // No-op replace encodes 0 bags.
        let unchangedStart = ContinuousClock.now
        hydrated.replace(initialBags[250])
        let unchangedElapsed = ContinuousClock.now - unchangedStart
        let afterNoOp = await hydrated.cacheMetrics()
        #expect(afterNoOp.bagEncodes == 0)
        #expect(afterNoOp.bagSaves == 0)
        #expect(unchangedElapsed < .milliseconds(50))

        // Single-bag replace encodes exactly 1 bag.
        let updated = try makeBag(id: 251, name: "Edited 251")
        let replaceStart = ContinuousClock.now
        hydrated.replace(updated)
        let replaceMainElapsed = ContinuousClock.now - replaceStart
        let afterReplace = await hydrated.cacheMetrics()
        #expect(afterReplace.bagEncodes == 1)
        #expect(afterReplace.bagSaves == 1)
        #expect(replaceMainElapsed < .milliseconds(50))

        // Single-bag insert encodes exactly 1 bag and places it at position 0.
        await hydrated.resetCacheMetrics()
        let added = try makeBag(id: 501, name: "Added 501")
        hydrated.insert(added)
        let afterInsert = await hydrated.cacheMetrics()
        #expect(afterInsert.bagEncodes == 1)
        #expect(afterInsert.bagSaves == 1)

        // Single-bag remove encodes 0 bags.
        await hydrated.resetCacheMetrics()
        hydrated.remove(251)
        let afterRemove = await hydrated.cacheMetrics()
        #expect(afterRemove.bagEncodes == 0)
        #expect(afterRemove.bagSaves == 1)

        // Reload verifies exact persisted ordering and count.
        let reloaded = BagStore(container: container, defaults: defaults)
        await reloaded.waitForPersistence()
        #expect(reloaded.bags.count == 500)
        #expect(reloaded.bags.first?.id == 501)
        #expect(!reloaded.bags.contains { $0.id == 251 })
    }

    @Test func syncBagsDiffs500BagsWithoutRewritingUnchangedRows() async throws {
        let (store, _, _) = makeStore()
        var bags = try (1...500).map { try makeBag(id: $0, name: "Bag \($0)") }
        await store.cache.syncBags(bags, generation: store.generation)
        await store.resetCacheMetrics()

        // Unchanged refresh performs zero encodes and zero saves.
        await store.cache.syncBags(bags, generation: store.generation)
        let unchangedMetrics = await store.cacheMetrics()
        #expect(unchangedMetrics.bagEncodes == 0)
        #expect(unchangedMetrics.bagSaves == 0)

        // Changing 1 bag encodes only 1 bag.
        bags[42] = try makeBag(id: 43, name: "Updated 43")
        await store.cache.syncBags(bags, generation: store.generation)
        let singleDiffMetrics = await store.cacheMetrics()
        #expect(singleDiffMetrics.bagEncodes == 1)
        #expect(singleDiffMetrics.bagSaves == 1)
    }
}
