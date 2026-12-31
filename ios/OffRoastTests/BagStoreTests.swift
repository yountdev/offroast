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
        (BagStore(context: container.mainContext, defaults: defaults), container, defaults)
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
        try container.mainContext.fetchCount(FetchDescriptor<CachedBag>())
    }

    @Test func insertAddsABagOnce() throws {
        let (store, container, _) = makeStore()
        let bag = try makeBag(id: 42)
        store.insert(bag)
        store.insert(bag)
        #expect(store.bags.map(\.id) == [42])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func insertUpdatesABagWithTheSameID() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 42, name: "Old"))
        store.insert(try makeBag(id: 42, name: "New"))
        #expect(store.bags.count == 1)
        #expect(store.bags.first?.name == "New")
    }

    @Test func insertedBagsSurviveANewStoreOnTheSameContainer() throws {
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 7, name: "Cached"))
        let reloaded = BagStore(context: container.mainContext, defaults: defaults)
        #expect(reloaded.bags.map(\.name) == ["Cached"])
        #expect(reloaded.hasLoaded)
    }

    @Test func replaceSwapsTheBagWithTheSameID() throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Before"))
        store.replace(try makeBag(id: 1, name: "After"))
        #expect(store.bags.map(\.name) == ["After"])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func replaceIgnoresAnUnknownBag() throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.replace(try makeBag(id: 2, name: "Stranger"))
        #expect(store.bags.map(\.id) == [1])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func removeDropsTheBag() throws {
        let (store, container, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.insert(try makeBag(id: 2))
        store.remove(1)
        #expect(store.bags.map(\.id) == [2])
        #expect(try cachedBagCount(container) == 1)
    }

    @Test func clearEmptiesBagsAndTheSyncCursor() throws {
        let (store, container, defaults) = makeStore()
        defaults.set("abc", forKey: "syncCursor")
        store.insert(try makeBag(id: 1))
        store.clear()
        #expect(store.bags.isEmpty)
        #expect(store.hasLoaded == false)
        #expect(try cachedBagCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == nil)
    }

    @Test func applyDropsNotesForBagsThatAreNotKnown() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1))
        store.apply(try decode(#"{"cursor":"c1","changes":{"bag_notes":[{"id":5,"bag_id":1,"body":"Known","created_at":"2026-12-27T16:28:00.063Z"},{"id":6,"bag_id":2,"body":"Orphan","created_at":"2026-12-27T16:28:00.063Z"}]}}"#))
        #expect(store.cachedNotes(for: 1).map(\.body) == ["Known"])
        #expect(store.cachedNotes(for: 2).isEmpty)
    }

    @Test func applyLeavesBagsAlone() throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Kept"))
        store.apply(try decode(#"{"cursor":"c1","full":true,"changes":{"bag_notes":[]}}"#))
        #expect(store.bags.map(\.name) == ["Kept"])
    }

    @Test func cachedNotesRoundTrip() throws {
        let (store, _, _) = makeStore()
        let notes = [
            BagNote(id: 1, body: "Older", createdAt: "2026-12-01T00:00:00.000Z"),
            BagNote(id: 2, body: "Newer", createdAt: "2026-12-20T00:00:00.000Z"),
        ]
        store.cacheNotes(notes, for: 3)
        #expect(store.cachedNotes(for: 3) == Array(notes.reversed()))
        #expect(store.cachedNotes(for: 4).isEmpty)
    }

    @Test func cacheNotesReplacesThePreviousNotesForThatBag() throws {
        let (store, _, _) = makeStore()
        store.cacheNotes([BagNote(id: 1, body: "Gone", createdAt: "2026-12-01T00:00:00.000Z")], for: 3)
        store.cacheNotes([BagNote(id: 2, body: "Kept", createdAt: "2026-12-02T00:00:00.000Z")], for: 3)
        #expect(store.cachedNotes(for: 3).map(\.body) == ["Kept"])
    }

    @Test func settingsChangedUpdatesTheStats() throws {
        let (_, _, defaults) = makeStore()
        let stats = QueueStats(gramsOnHand: 500, bagsOnHand: 2, weeklyGrams: 250, runwayWeeks: 2, roasters: [],
                               settings: AccountSettings(weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true))
        defaults.set(try APIClient.encoder.encode(stats), forKey: "stats")
        let reloaded = BagStore(context: container.mainContext, defaults: defaults)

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
        #expect(store.historyFilterChoices.values.allSatisfy(\.isEmpty))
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

    @Test func derivedCachesHandleLargeFinishedArchive() throws {
        for index in 1...500 {
            let month = String(format: "%02d", (index % 12) + 1)
            let day = String(format: "%02d", (index % 28) + 1)
            let date = index % 25 == 0 ? nil : "2026-\(month)-\(day)"
            let bag = try makeBag(id: index, name: "Coffee \(index)", state: .empty, emptiedOn: date, roaster: "Roaster \(index % 20)")
            container.mainContext.insert(CachedBag(id: bag.id, position: index - 1, payload: try APIClient.encoder.encode(bag)))
        }
        try container.mainContext.save()
        let store = BagStore(context: container.mainContext, defaults: defaults)

        let finished = store.finishedBags
        #expect(finished.count == 500)
        #expect(store.finishedBags == finished)
        #expect(store.historyFilterChoices[.roaster]?.count == 20)
        #expect(store.bagStats.totalBags == 500)
        #expect(store.bagStats.stateCounts[.empty] == 500)
    }
}
