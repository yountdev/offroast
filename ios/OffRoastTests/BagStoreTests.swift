import Foundation
import Observation
import SwiftData
import Synchronization
import Testing
import UIKit

@testable import OffRoast

@MainActor
@Suite("BagStore", .serialized)
struct BagStoreTests {
    // Swift Testing makes a new suite instance per test, so each test gets its own store.
    // The container has to outlive the store: SwiftData crashes if a context outlives its container.
    private let container: ModelContainer
    private let defaults: UserDefaults
    private let baseURL = URL(string: "https://api.test/")!
    private let base = URL(string: "https://api.test/")!

    init() throws {
        container = try ModelContainer(
            for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "BagStoreTests-\(UUID())"))
    }

    private func makeStore(
        persistsCursor: Bool = true,
        saveContext: (@Sendable () throws -> Void)? = nil,
        imageLoader: BagImageLoader = .shared,
        today: @escaping () -> String = { "2026-12-30" }
    ) -> (store: BagStore, container: ModelContainer, defaults: UserDefaults) {
        (
            BagStore(
                container: container, defaults: defaults, persistsCursor: persistsCursor, saveContext: saveContext,
                imageLoader: imageLoader, today: today), container, defaults
        )
    }

    private func bagsJSON(id: Int = 1, name: String = "Kamwangi") -> Data {
        Data(
            #"[{"id":\#(id),"name":"\#(name)","state":"sealed","caffeine":"regular","amount_g":250,"processing":[],"varietals":[],"tasting_notes":[]}]"#
                .utf8)
    }

    private func emptyChangesJSON(cursor: String = "c2") -> Data {
        Data(#"{"cursor":"\#(cursor)","full":false,"changes":{},"deleted":[]}"#.utf8)
    }

    private func makeClient(answering handler: @escaping BagStoreStubProtocol.Handler) -> APIClient {
        APIClient(baseURL: baseURL, token: "tok", session: BagStoreStubProtocol.install(handler))
    }

    private func makeSession(
        token: String? = "tok-\(UUID().uuidString)",
        answering handler: @escaping BagStoreStubProtocol.Handler
    ) -> (session: SessionStore, box: TokenBox) {
        let box = TokenBox()
        box.token = token
        let storage = TokenStorage(read: { box.token }, write: { box.token = $0 })
        let session = SessionStore(
            storage: storage, urlSession: BagStoreStubProtocol.install(handler), readsLaunchToken: false)
        return (session, box)
    }

    private func encodedStats() throws -> Data {
        let stats = QueueStats(
            gramsOnHand: 250,
            bagsOnHand: 1,
            weeklyGrams: 250,
            runwayWeeks: 1,
            roasters: [],
            settings: AccountSettings(
                weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true)
        )
        return try APIClient.encoder.encode(stats)
    }

    private func cachedNoteCount(_ container: ModelContainer) throws -> Int {
        try ModelContext(container).fetchCount(FetchDescriptor<CachedNote>())
    }

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "t", session: stub.session), stub)
    }

    private func makeImageLoader() -> (loader: BagImageLoader, directory: URL) {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        return (BagImageLoader(directory: directory), directory)
    }

    private func tinyJPEG() -> Data {
        UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).jpegData(withCompressionQuality: 0.9) { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }
    }

    private func makeBag(
        id: Int,
        name: String = "Kamwangi",
        state: BagState = .sealed,
        openedOn: String? = nil,
        emptiedOn: String? = nil,
        roaster: String? = nil,
        imageKey: String? = nil,
        tastingNotes: [[String: Any]] = [],
        freezes: [[String: Any]]? = nil
    ) throws -> Bag {
        let data = try bagData(
            id: id,
            name: name,
            state: state.rawValue,
            openedOn: openedOn,
            emptiedOn: emptiedOn,
            roaster: roaster,
            imageKey: imageKey,
            tastingNotes: tastingNotes,
            freezes: freezes
        )
        return try APIClient.decoder.decode(Bag.self, from: data)
    }

    private func bagData(
        id: Int,
        name: String = "Kamwangi",
        state: String = "sealed",
        openedOn: String? = nil,
        emptiedOn: String? = nil,
        roaster: String? = nil,
        imageKey: String? = nil,
        tastingNotes: [[String: Any]] = [],
        freezes: [[String: Any]]? = nil
    ) throws -> Data {
        var object: [String: Any] = [
            "id": id,
            "name": name,
            "state": state,
            "caffeine": "regular",
            "amount_g": 250,
            "processing": [],
            "varietals": [],
            "tasting_notes": tastingNotes,
        ]
        if let openedOn { object["opened_on"] = openedOn }
        if let emptiedOn { object["emptied_on"] = emptiedOn }
        if let roaster { object["roaster"] = ["id": id, "name": roaster] }
        if let imageKey { object["image_key"] = imageKey }
        if let freezes { object["freezes"] = freezes }
        return try JSONSerialization.data(withJSONObject: object)
    }

    private func bagJSON(
        id: Int,
        name: String = "Kamwangi",
        state: String = "sealed",
        openedOn: String? = nil,
        emptiedOn: String? = nil,
        imageKey: String? = nil,
        tastingNotes: [[String: Any]] = [],
        freezes: [[String: Any]]? = nil
    ) throws -> String {
        String(
            decoding: try bagData(
                id: id,
                name: name,
                state: state,
                openedOn: openedOn,
                emptiedOn: emptiedOn,
                imageKey: imageKey,
                tastingNotes: tastingNotes,
                freezes: freezes
            ), as: UTF8.self)
    }

    private func statsJSON(currency: String = "USD", weeklyGrams: Int = 250) -> String {
        """
        {"grams_on_hand":500,"bags_on_hand":2,"weekly_grams":\(weeklyGrams),"runway_weeks":2.0,"roasters":[],"settings":{"weekly_grams":\(weeklyGrams),"up_next_enabled":true,"show_roast_level":false,"coffee_name_enabled":true,"currency":"\(currency)"}}
        """
    }

    private func makeBagData(
        id: Int, name: String = "Kamwangi", state: String = "sealed", freezes: [[String: Any]]? = nil
    ) throws -> Data {
        try bagData(id: id, name: name, state: state, freezes: freezes)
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
        defaults.set("abc", forKey: "syncCursor")
        defaults.set("2026-12-30", forKey: "lastHydratedDate")
        defaults.set("EUR", forKey: "currency")
        let (store, container, defaults) = makeStore()
        #expect(store.currency == "EUR")
        store.insert(try makeBag(id: 1))
        store.clear()
        await store.waitForPersistence()
        #expect(store.bags.isEmpty)
        #expect(store.hasLoaded == false)
        #expect(store.lastHydratedDate == nil)
        #expect(try cachedBagCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == nil)
        #expect(defaults.string(forKey: "lastHydratedDate") == nil)
        #expect(store.currency == "USD")
        #expect(defaults.string(forKey: "currency") == "USD")
    }

    @Test func applyDropsNotesForBagsThatAreNotKnown() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1))
        await store.apply(
            try decode(
                #"{"cursor":"c1","changes":{"bag_notes":[{"id":5,"bag_id":1,"body":"Known","created_at":"2026-12-27T16:28:00.063Z"},{"id":6,"bag_id":2,"body":"Orphan","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
            ))
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Known"])
        #expect(await store.cachedNotes(for: 2).isEmpty)
    }

    @Test func applyLeavesBagsAlone() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 1, name: "Kept"))
        await store.apply(try decode(#"{"cursor":"c1","full":true,"changes":{"bag_notes":[]}}"#))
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
        let stats = QueueStats(
            gramsOnHand: 500, bagsOnHand: 2, weeklyGrams: 250, runwayWeeks: 2, roasters: [],
            settings: AccountSettings(
                weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true))
        defaults.set(try APIClient.encoder.encode(stats), forKey: "stats")
        let reloaded = BagStore(container: container, defaults: defaults)
        #expect(reloaded.coffeeNameEnabled)

        let settings = AccountSettings(
            weeklyGrams: 100, upNextEnabled: false, showRoastLevel: true, coffeeNameEnabled: false)
        reloaded.settingsChanged(settings)

        #expect(reloaded.stats?.settings == settings)
        #expect(!reloaded.coffeeNameEnabled)
        #expect(reloaded.stats?.weeklyGrams == 100)
        #expect(reloaded.stats?.gramsOnHand == 500)
        #expect(reloaded.stats?.bagsOnHand == 2)
        #expect(reloaded.stats?.runwayWeeks == 5)
    }

    @Test func settingsChangedDoesNothingWithoutStats() throws {
        let (store, _, _) = makeStore()
        #expect(store.coffeeNameEnabled)
        store.settingsChanged(
            AccountSettings(weeklyGrams: 100, upNextEnabled: false, showRoastLevel: true, coffeeNameEnabled: false))
        #expect(store.stats == nil)
        #expect(store.coffeeNameEnabled)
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
            let bag = try makeBag(
                id: index, name: "Coffee \(index)", state: .empty, emptiedOn: date, roaster: "Roaster \(index % 20)")
            container.mainContext.insert(
                CachedBag(id: bag.id, position: index - 1, payload: try APIClient.encoder.encode(bag)))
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
        let staleChanges = try decode(
            #"{"cursor":"c1","changes":{"bag_notes":[{"id":2,"bag_id":99,"body":"Stale sync","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
        )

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

    @Test func cancelledRefreshLeavesStateUnchanged() async {
        let (store, _, _) = makeStore()
        let client = APIClient(
            baseURL: URL(string: "https://api.test/")!, token: "t",
            session: LegacyStubProtocol.session { _ in
                throw URLError(.cancelled)
            })

        do throws(APIError) {
            try await store.refresh(using: client)
            Issue.record("Expected refresh to throw .cancelled.")
        } catch {
            #expect(error == .cancelled)
        }
        #expect(store.isOffline == false)
        #expect(store.lastError == nil)
        #expect(store.hasLoaded == false)
    }

    @Test func cancelledTaskRefreshKeepsCachedBagsAndOnlineState() async throws {
        let (seed, _, _) = makeStore()
        seed.insert(try makeBag(id: 1, name: "Cached"))
        await seed.waitForPersistence()
        let (store, _, _) = makeStore()
        await store.waitForPersistence()
        let client = APIClient(
            baseURL: URL(string: "https://api.test/")!, token: "t",
            session: LegacyStubProtocol.session { _ in
                (200, [:], Data("[]".utf8))
            })

        let caught = await Task { () async -> APIError? in
            withUnsafeCurrentTask { $0?.cancel() }
            do throws(APIError) {
                try await store.refresh(using: client)
                return nil
            } catch {
                return error
            }
        }.value

        #expect(caught == .cancelled)
        #expect(store.isOffline == false)
        #expect(store.lastError == nil)
        #expect(store.hasLoaded == true)
        #expect(store.bags.map(\.name) == ["Cached"])
    }

    @Test func offlineRefreshSetsOfflineAndLastError() async {
        let (store, _, _) = makeStore()
        let client = APIClient(
            baseURL: URL(string: "https://api.test/")!, token: "t",
            session: LegacyStubProtocol.session { _ in
                throw URLError(.notConnectedToInternet)
            })

        do throws(APIError) {
            try await store.refresh(using: client)
            Issue.record("Expected refresh to throw .transport.")
        } catch {
            #expect(error.isOffline)
        }
        #expect(store.isOffline == true)
        #expect(store.lastError?.isOffline == true)
        #expect(store.hasLoaded == true)
    }

    @Test func cancelledSyncLeavesStateUnchanged() async {
        let (store, _, _) = makeStore()
        let client = APIClient(
            baseURL: URL(string: "https://api.test/")!, token: "t",
            session: LegacyStubProtocol.session { _ in
                throw URLError(.cancelled)
            })

        do throws(APIError) {
            try await store.sync(using: client)
            Issue.record("Expected sync to throw .cancelled.")
        } catch {
            #expect(error == .cancelled)
        }
        #expect(store.isOffline == false)
        #expect(store.lastError == nil)
        #expect(store.hasLoaded == false)
    }

    @Test func applyReturnsFalseWhenSaveFails() async throws {
        let (store, _, _) = makeStore(saveContext: { throw SaveFailure() })
        let succeeded = await store.apply(
            try decode(
                #"{"cursor":"c1","changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
            ))
        #expect(!succeeded)
    }

    @Test func syncKeepsPriorCursorWhenApplySaveFails() async throws {
        let (initial, container, defaults) = makeStore()
        initial.insert(try makeBag(id: 1))
        await initial.waitForPersistence()
        defaults.set("c0", forKey: "syncCursor")
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(
            container: container, defaults: defaults, saveContext: { throw SaveFailure() }, today: { "2026-12-30" })
        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (
                    200, [:],
                    Data(
                        #"{"cursor":"c1","full":false,"changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Missed","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
                            .utf8)
                )
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(defaults.string(forKey: "syncCursor") == "c0")
        #expect(store.lastSynced == nil)
    }

    @Test func syncKeepsPriorCursorWhenBagRefreshSaveFails() async throws {
        let (store, _, defaults) = makeStore(saveContext: { throw SaveFailure() })
        defaults.set("c0", forKey: "syncCursor")

        let bagsData = try APIClient.encoder.encode([try makeBag(id: 1)])
        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":true,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], bagsData)
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(defaults.string(forKey: "syncCursor") == "c0")
        #expect(store.lastSynced == nil)
    }

    @Test func syncRecoversAfterTransientBagRefreshSaveFailure() async throws {
        let shouldFailSave = Mutex(true)
        let (store, container, defaults) = makeStore(
            saveContext: {
                if shouldFailSave.withLock({ $0 }) {
                    throw SaveFailure()
                }
            },
            today: { "2026-12-30" }
        )
        defaults.set("c0", forKey: "syncCursor")

        let bagsData = try APIClient.encoder.encode([
            try makeBag(id: 1, name: "Kamwangi"),
            try makeBag(id: 2, name: "Nyeri"),
        ])
        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":true,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], bagsData)
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(defaults.string(forKey: "syncCursor") == "c0")
        #expect(defaults.string(forKey: "lastHydratedDate") == nil)
        #expect(store.lastHydratedDate == nil)
        #expect(store.lastSynced == nil)
        #expect(try cachedBagCount(container) == 0)

        shouldFailSave.withLock { $0 = false }

        try await store.sync(using: client)
        #expect(defaults.string(forKey: "syncCursor") == "c1")
        #expect(defaults.string(forKey: "lastHydratedDate") == "2026-12-30")
        #expect(store.lastHydratedDate == "2026-12-30")
        #expect(store.lastSynced != nil)

        let persisted = try ModelContext(container).fetch(
            FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)])
        )
        #expect(persisted.compactMap(\.bag).map(\.id) == [1, 2])
    }

    @Test func cacheNotesRecoversAfterTransientSaveFailure() async throws {
        let shouldFailSave = Mutex(true)
        let (store, container, _) = makeStore(
            saveContext: {
                if shouldFailSave.withLock({ $0 }) {
                    throw SaveFailure()
                }
            }
        )
        let notes = [
            BagNote(id: 1, body: "Floral", createdAt: "2026-12-27T16:28:00.063Z")
        ]

        store.cacheNotes(notes, for: 7)
        await store.waitForPersistence()
        #expect(try cachedNoteCount(container) == 0)

        shouldFailSave.withLock { $0 = false }

        store.cacheNotes(notes, for: 7)
        await store.waitForPersistence()
        #expect(try cachedNoteCount(container) == 1)

        let persisted = try ModelContext(container).fetch(FetchDescriptor<CachedNote>())
        #expect(persisted.map(\.note) == notes)
    }

    @Test func clearRollsBackAndInvalidatesMirrorWhenSaveFails() async throws {
        let shouldFailSave = Mutex(false)
        let (store, container, _) = makeStore(
            saveContext: {
                if shouldFailSave.withLock({ $0 }) {
                    throw SaveFailure()
                }
            }
        )
        let first = try makeBag(id: 1, name: "BeforeClear")
        store.insert(first)
        await store.waitForPersistence()
        #expect(try cachedBagCount(container) == 1)

        shouldFailSave.withLock { $0 = true }
        store.clear()
        await store.waitForPersistence()
        #expect(try cachedBagCount(container) == 1)

        shouldFailSave.withLock { $0 = false }
        let replacement = try makeBag(id: 2, name: "AfterRecovery")
        let synced = await store.cache.syncBags([replacement], generation: store.generation)
        #expect(synced)

        let persisted = try ModelContext(container).fetch(
            FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)])
        )
        #expect(persisted.compactMap(\.bag).map(\.id) == [2])
    }

    @Test func syncRemovesOrphanedNotesWhenLastBagIsDeleted() async throws {
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 1))
        store.cacheNotes([BagNote(id: 10, body: "Stale", createdAt: "2026-12-20T00:00:00.000Z")], for: 1)
        await store.waitForPersistence()
        #expect(try cachedNoteCount(container) == 1)

        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (
                    200, [:],
                    Data(
                        #"{"cursor":"c2","full":false,"changes":{},"deleted":[{"table":"bags","key":"1","deleted_at":"2026-12-28T00:00:00.000Z"}]}"#
                            .utf8)
                )
            case "/api/v1/bags":
                (200, [:], Data("[]".utf8))
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(store.bags.isEmpty)
        #expect(await store.cachedNotes(for: 1).isEmpty)
        #expect(try cachedNoteCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == "c2")
    }

    @Test func applyRemovesOrphanedNotesWhenLoadedBagsBecomeEmpty() async throws {
        let (initial, container, defaults) = makeStore()
        initial.insert(try makeBag(id: 1))
        initial.cacheNotes([BagNote(id: 10, body: "Stale", createdAt: "2026-12-20T00:00:00.000Z")], for: 1)
        await initial.waitForPersistence()

        let reloaded = BagStore(container: container, defaults: defaults)
        await reloaded.waitForPersistence()
        #expect(reloaded.hasLoaded)
        reloaded.remove(1)
        #expect(reloaded.bags.isEmpty)

        let applied = await reloaded.apply(try decode(#"{"cursor":"c2","full":false,"changes":{}}"#))
        #expect(applied)
        #expect(await reloaded.cachedNotes(for: 1).isEmpty)
        #expect(try cachedNoteCount(container) == 0)
    }

    @Test func syncPropagatesStatsUnauthorizedAndKeepsCursor() async throws {
        let (store, _, defaults) = makeStore()
        defaults.set("c0", forKey: "syncCursor")

        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":false,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], Data("[]".utf8))
            case "/api/v1/stats":
                (
                    401, ["Content-Type": "application/json"],
                    Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8)
                )
            default:
                (404, [:], Data())
            }
        }

        do {
            try await store.sync(using: client)
            Issue.record("Expected sync to propagate 401 from /stats.")
        } catch {
            #expect(error.isUnauthorized)
        }
        #expect(defaults.string(forKey: "syncCursor") == "c0")
    }

    @Test func syncWithSessionSignsOutOnStatsUnauthorized() async throws {
        let (store, _, defaults) = makeStore()
        defaults.set("c0", forKey: "syncCursor")

        let (session, box) = makeSession { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":false,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], Data("[]".utf8))
            case "/api/v1/stats":
                (
                    401, ["Content-Type": "application/json"],
                    Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8)
                )
            default:
                (404, [:], Data())
            }
        }

        await store.sync(with: session)
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
        #expect(defaults.string(forKey: "syncCursor") == "c0")
    }

    @Test func syncWithSessionSignsOutOnChangesUnauthorized() async throws {
        let (store, _, _) = makeStore()
        let (session, box) = makeSession { _ in
            (
                401, ["Content-Type": "application/json"],
                Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8)
            )
        }

        await store.sync(with: session)
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func syncContinuesOnNonUnauthorizedStatsError() async throws {
        let (store, _, defaults) = makeStore()
        defaults.set("c0", forKey: "syncCursor")
        let bagsData = try APIClient.encoder.encode([try makeBag(id: 1)])

        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":true,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], bagsData)
            case "/api/v1/stats":
                (
                    500, ["Content-Type": "application/json"],
                    Data(#"{"error":{"code":"INTERNAL","message":"Temporary failure."}}"#.utf8)
                )
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(store.bags.map(\.id) == [1])
        #expect(defaults.string(forKey: "syncCursor") == "c1")
        #expect(store.lastSynced != nil)
    }

    @Test func ephemeralStoreDoesNotPersistSyncCursor() async throws {
        let (store, _, defaults) = makeStore(persistsCursor: false)
        defaults.set("c0", forKey: "syncCursor")
        let statsData = try encodedStats()

        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":false,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], Data("[]".utf8))
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }

        try await store.sync(using: client)
        #expect(defaults.string(forKey: "syncCursor") == "c0")
        #expect(BagStoreStubProtocol.requests.first?.url?.query == nil)
    }

    // MARK: - Async workflows

    @Test func refreshLoadsBagsAndPersistsCache() async throws {
        let (store, container, _) = makeStore()
        let bagsPayload = "[\(try bagJSON(id: 1, name: "Worka")),\(try bagJSON(id: 2, name: "Pink Bourbon"))]"
        let (client, stub) = makeClient { _ in .json(bagsPayload) }

        try await store.refresh(using: client)

        #expect(stub.requests.map(\.path) == ["/api/v1/bags"])
        #expect(store.bags.map(\.name) == ["Worka", "Pink Bourbon"])
        #expect(store.hasLoaded)
        #expect(store.isOffline == false)
        #expect(store.lastError == nil)
        #expect(try cachedBagCount(container) == 2)
    }

    @Test func refreshSetsOfflineOnTransportError() async throws {
        let (store, _, _) = makeStore()
        let (client, _) = makeClient { _ in throw URLError(.notConnectedToInternet) }

        do {
            try await store.refresh(using: client)
            Issue.record("Expected refresh to throw.")
        } catch {
            #expect(error.isOffline)
            #expect(store.isOffline)
            #expect(store.hasLoaded)
            #expect(store.lastError == error)
        }
    }

    @Test func syncFetchesChangesBagsAndStatsAndPersistsCursorAndCurrency() async throws {
        let (store, _, defaults) = makeStore()
        let bagsPayload = "[\(try bagJSON(id: 1, name: "Synced"))]"
        let statsPayload = statsJSON(currency: "GBP", weeklyGrams: 200)
        let (client, stub) = makeClient { request in
            switch request.path {
            case "/api/v1/changes":
                return .json(
                    #"{"cursor":"c-10","full":true,"changes":{"bag_notes":[{"id":9,"bag_id":1,"body":"Sweet","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
                )
            case "/api/v1/bags":
                return .json(bagsPayload)
            case "/api/v1/stats":
                return .json(statsPayload)
            case "/api/v1/settings/rest":
                return .json(#"{"enabled":true}"#)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        try await store.sync(using: client)

        let paths = stub.requests.map(\.path)
        #expect(paths.first == "/api/v1/changes")
        #expect(Set(paths.dropFirst().prefix(2)) == ["/api/v1/bags", "/api/v1/stats"])
        #expect(paths.last == "/api/v1/settings/rest")
        #expect(paths.count == 4)
        #expect(stub.requests.first?.queryItems.isEmpty == true)
        #expect(store.bags.map(\.name) == ["Synced"])
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Sweet"])
        #expect(store.stats?.weeklyGrams == 200)
        #expect(store.restWindowsEnabled == true)
        #expect(defaults.bool(forKey: "restWindowsEnabled") == true)
        #expect(store.lastSynced != nil)
        #expect(store.isOffline == false)
        #expect(store.lastError == nil)
        #expect(defaults.string(forKey: "syncCursor") == "c-10")
        #expect(store.currency == "GBP")
        #expect(defaults.string(forKey: "currency") == "GBP")
    }

    @Test func syncOverlapsBagsAndStatsRequestsDuringBagTouchingSync() async throws {
        let (store, _, defaults) = makeStore()
        let bagsGate = AsyncGate()
        let statsGate = AsyncGate()
        let bagsPayload = "[\(try bagJSON(id: 1, name: "Parallel"))]"
        let statsPayload = statsJSON(currency: "EUR", weeklyGrams: 180)
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/changes":
                return .json(#"{"cursor":"c-parallel","full":true,"changes":{}}"#)
            case "/api/v1/bags":
                await bagsGate.enterAndWait()
                return .json(bagsPayload)
            case "/api/v1/stats":
                await statsGate.enterAndWait()
                return .json(statsPayload)
            case "/api/v1/settings/rest":
                return .json(#"{"enabled":true}"#)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let syncTask = Task { try await store.sync(using: client) }
        await bagsGate.waitUntilEntered()
        await statsGate.waitUntilEntered()
        await bagsGate.release()
        await statsGate.release()
        try await syncTask.value

        #expect(store.bags.map(\.name) == ["Parallel"])
        #expect(store.stats?.weeklyGrams == 180)
        #expect(store.currency == "EUR")
        #expect(defaults.string(forKey: "syncCursor") == "c-parallel")
    }

    @Test func incrementalSyncNotTouchingBagsSkipsBagsFetch() async throws {
        let (store, _, defaults) = makeStore()
        store.insert(try makeBag(id: 1, name: "Cached"))
        await store.waitForPersistence()
        defaults.set("c-10", forKey: "syncCursor")
        defaults.set("2026-12-30", forKey: "lastHydratedDate")
        let reloaded = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await reloaded.waitForPersistence()
        let statsPayload = statsJSON(currency: "USD")

        let (client, stub) = makeClient { request in
            switch request.path {
            case "/api/v1/changes":
                return .json(
                    #"{"cursor":"c-11","full":false,"changes":{"bag_notes":[{"id":3,"bag_id":1,"body":"Clean","created_at":"2026-12-28T10:00:00.000Z"}]}}"#
                )
            case "/api/v1/stats":
                return .json(statsPayload)
            case "/api/v1/settings/rest":
                return .json(#"{"enabled":false}"#)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        try await reloaded.sync(using: client)

        #expect(stub.requests.map(\.path) == ["/api/v1/changes", "/api/v1/stats", "/api/v1/settings/rest"])
        #expect(stub.requests.first?.queryValue(for: "since") == "c-10")
        #expect(await reloaded.cachedNotes(for: 1).map(\.body) == ["Clean"])
        #expect(defaults.string(forKey: "syncCursor") == "c-11")
    }

    @Test func restWindowsEnabledPersistsSurvivesFailedSyncAndResetsOnClear() async throws {
        let (store, _, defaults) = makeStore()
        #expect(store.restWindowsEnabled == false)

        store.setRestWindowsEnabled(true)
        #expect(store.restWindowsEnabled == true)
        #expect(defaults.bool(forKey: "restWindowsEnabled") == true)

        let reloaded = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        #expect(reloaded.restWindowsEnabled == true)

        let statsPayload = statsJSON(currency: "USD")
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/changes":
                return .json(#"{"cursor":"c-rest-fail","full":false,"changes":{}}"#)
            case "/api/v1/bags":
                return .json("[]")
            case "/api/v1/stats":
                return .json(statsPayload)
            case "/api/v1/settings/rest":
                return .empty(status: 500)
            default:
                return .empty(status: 404)
            }
        }

        try await reloaded.sync(using: client)
        #expect(reloaded.restWindowsEnabled == true)
        #expect(defaults.bool(forKey: "restWindowsEnabled") == true)

        reloaded.clear()
        #expect(reloaded.restWindowsEnabled == false)
        #expect(defaults.object(forKey: "restWindowsEnabled") == nil)
    }

    @Test func concurrentSyncCallsCoalesceIntoOneRequest() async throws {
        let (store, _, defaults) = makeStore()
        let gate = AsyncGate()
        let bagsPayload = "[\(try bagJSON(id: 1, name: "Once"))]"
        let statsPayload = statsJSON(currency: "USD")
        let (client, stub) = makeClient { request in
            switch request.path {
            case "/api/v1/changes":
                await gate.enterAndWait()
                return .json(#"{"cursor":"c-coalesce","full":true,"changes":{}}"#)
            case "/api/v1/bags":
                return .json(bagsPayload)
            case "/api/v1/stats":
                return .json(statsPayload)
            default:
                return .empty(status: 404)
            }
        }

        let first = Task { try await store.sync(using: client) }
        await gate.waitUntilEntered()
        let second = Task { try await store.sync(using: client) }
        await Task.yield()
        await gate.release()

        try await first.value
        try await second.value

        #expect(stub.requests.filter { $0.path == "/api/v1/changes" }.count == 1)
        #expect(defaults.string(forKey: "syncCursor") == "c-coalesce")
    }

    @Test func coalescedSyncPropagatesFailureToWaiters() async throws {
        let (store, _, _) = makeStore()
        let gate = AsyncGate()
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            throw URLError(.notConnectedToInternet)
        }

        let first = Task { try await store.sync(using: client) }
        await gate.waitUntilEntered()
        let second = Task { try await store.sync(using: client) }
        await Task.yield()
        await gate.release()

        do {
            try await first.value
            Issue.record("Expected first sync to throw.")
        } catch let error as APIError {
            #expect(error.isOffline)
        }

        do {
            try await second.value
            Issue.record("Expected coalesced sync to throw.")
        } catch let error as APIError {
            #expect(error.isOffline)
        }
        #expect(store.isOffline)
    }

    @Test func performUpdatesBagAndSetsLastChange() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 5, name: "Hambela", state: .sealed)
        store.insert(before)
        let openedJSON = try bagJSON(id: 5, name: "Hambela", state: "open", openedOn: "2026-12-28")
        let (client, stub) = makeClient { _ in .json(openedJSON) }

        try await store.perform(.open, on: before, using: client)

        #expect(stub.requests.first?.method == "PATCH")
        #expect(stub.requests.first?.path == "/api/v1/bags/5")
        #expect(store.bags.first?.state == .open)
        #expect(store.lastChange?.action == .open)
        #expect(store.lastChange?.before == before)
    }

    @Test func performDeleteRemovesBagAndSetsLastChange() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 5, name: "Gone")
        store.insert(before)
        let (client, stub) = makeClient { _ in .empty(status: 204) }

        try await store.perform(.delete, on: before, using: client)

        #expect(stub.requests.first?.method == "DELETE")
        #expect(stub.requests.first?.path == "/api/v1/bags/5")
        #expect(store.bags.isEmpty)
        #expect(store.lastChange?.action == .delete)
    }

    @Test func undoDeleteIsANoOp() async throws {
        let (store, _, _) = makeStore()
        let bag = try makeBag(id: 1)
        let change = BagStore.Change(action: .delete, before: bag)
        let (client, stub) = makeClient { _ in .empty() }

        try await store.undo(change, using: client)

        #expect(stub.requests.isEmpty)
    }

    @Test func undoFreezeThawsAndDeletesAddedFreeze() async throws {
        let (store, _, _) = makeStore()
        let existingFreeze: [String: Any] = ["id": 10, "started_on": "2026-12-01", "ended_on": "2026-12-05"]
        let before = try makeBag(id: 5, state: .open, freezes: [existingFreeze])
        store.insert(
            try makeBag(
                id: 5, state: .frozen,
                freezes: [
                    existingFreeze,
                    ["id": 11, "started_on": "2026-12-28"],
                ]))
        let thawedJSON = try bagJSON(
            id: 5, state: "open",
            freezes: [
                existingFreeze,
                ["id": 11, "started_on": "2026-12-28", "ended_on": "2026-12-28"],
            ])
        let cleanedJSON = try bagJSON(id: 5, state: "open", freezes: [existingFreeze])
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("POST", "/api/v1/bags/5/thaw"):
                return .json(thawedJSON)
            case ("DELETE", "/api/v1/freezes/11"):
                return .json(cleanedJSON)
            default:
                Issue.record("Unexpected request: \(request.method ?? "") \(request.path)")
                return .empty(status: 404)
            }
        }

        let change = BagStore.Change(action: .freeze, before: before)
        try await store.undo(change, using: client)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/bags/5/thaw",
                "DELETE /api/v1/freezes/11",
            ])
        #expect(store.bags.first?.freezes?.map(\.id) == [10])
    }

    @Test func undoFreezeDosesThawsAndDeletesAddedFreeze() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 6, state: .open, freezes: [])
        store.insert(before)
        let thawedJSON = try bagJSON(
            id: 6, state: "open",
            freezes: [
                ["id": 22, "started_on": "2026-12-28", "ended_on": "2026-12-28", "mode": "doses"]
            ])
        let cleanedJSON = try bagJSON(id: 6, state: "open", freezes: [])
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("POST", "/api/v1/bags/6/thaw"):
                return .json(thawedJSON)
            case ("DELETE", "/api/v1/freezes/22"):
                return .json(cleanedJSON)
            default:
                return .empty(status: 404)
            }
        }

        try await store.undo(BagStore.Change(action: .freezeDoses, before: before), using: client)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/bags/6/thaw",
                "DELETE /api/v1/freezes/22",
            ])
        #expect(store.bags.first?.freezes?.isEmpty == true)
    }

    @Test func undoThawAndThawDosesRefreezeWithMatchingMode() async throws {
        let (store, _, _) = makeStore()
        let beforeFrozen = try makeBag(id: 7, state: .frozen)
        store.insert(try makeBag(id: 7, state: .open))
        let refrozenJSON = try bagJSON(id: 7, state: "frozen")
        let (client1, stub1) = makeClient { _ in .json(refrozenJSON) }

        try await store.undo(BagStore.Change(action: .thaw, before: beforeFrozen), using: client1)
        #expect(stub1.requests.first?.path == "/api/v1/bags/7/freeze")
        #expect(try stub1.requests.first?.jsonObject().isEmpty == true)
        #expect(store.bags.first?.state == .frozen)

        let beforeDoses = try makeBag(id: 7, state: .open)
        let (client2, stub2) = makeClient { _ in .json(refrozenJSON) }
        try await store.undo(BagStore.Change(action: .thawDoses, before: beforeDoses), using: client2)
        #expect(stub2.requests.first?.path == "/api/v1/bags/7/freeze")
        #expect(try stub2.requests.first?.jsonObject()["mode"] as? String == "doses")
    }

    @Test func undoStateActionRestoresPriorStateAndDatesAndDismissesLastChange() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 8, state: .sealed)
        store.insert(before)
        let openedJSON = try bagJSON(id: 8, state: "open", openedOn: "2026-12-28")
        let restoredJSON = try bagJSON(id: 8, state: "sealed")
        let (client, stub) = makeClient { request in
            let body = try request.jsonObject()
            if body["state"] as? String == "open" {
                return .json(openedJSON)
            }
            return .json(restoredJSON)
        }

        try await store.perform(.open, on: before, using: client)
        let change = try #require(store.lastChange)
        try await store.undo(change, using: client)

        #expect(store.lastChange == nil)
        #expect(store.bags.first?.state == .sealed)
        let undoRequest = try #require(stub.requests.last)
        #expect(undoRequest.method == "PATCH")
        #expect(undoRequest.path == "/api/v1/bags/8")
        let json = try undoRequest.jsonObject()
        #expect(json["state"] as? String == "sealed")
        #expect(json["opened_on"] is NSNull)
        #expect(json["emptied_on"] is NSNull)
    }

    @Test func reloadReplacesTheBagFromTheServer() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 3, name: "Stale"))
        let freshJSON = try bagJSON(id: 3, name: "Fresh")
        let (client, stub) = makeClient { _ in .json(freshJSON) }

        try await store.reload(3, using: client)

        #expect(stub.requests.map(\.path) == ["/api/v1/bags/3"])
        #expect(store.bags.first?.name == "Fresh")
    }

    @Test func setPhotoUploadsCachesInInjectedLoaderAndReloads() async throws {
        let (loader, directory) = makeImageLoader()
        defer { try? FileManager.default.removeItem(at: directory) }
        let (store, _, _) = makeStore(imageLoader: loader)
        store.insert(try makeBag(id: 9, name: "Photo Bag"))

        let key = "users/1/images/bags/9-abc.jpg"
        let reloadedJSON = try bagJSON(id: 9, name: "Photo Bag", imageKey: key)
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("PUT", "/api/v1/bags/9/image"):
                return .json(#"{"image_key":"\#(key)"}"#)
            case ("GET", "/api/v1/bags/9"):
                return .json(reloadedJSON)
            default:
                return .empty(status: 404)
            }
        }

        try await store.setPhoto(tinyJPEG(), for: 9, using: client)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "PUT /api/v1/bags/9/image",
                "GET /api/v1/bags/9",
            ])
        #expect(await loader.cached(key) != nil)
        #expect(store.bags.first?.imageKey == key)
    }

    @Test func setPhotoFromURLPostsURLAndReloads() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 12, name: "URL Bag"))
        let key = "users/1/images/bags/12-web.jpg"
        let reloadedJSON = try bagJSON(id: 12, name: "URL Bag", imageKey: key)
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("POST", "/api/v1/bags/12/image/url"):
                return .json(#"{"image_key":"\#(key)"}"#)
            case ("GET", "/api/v1/bags/12"):
                return .json(reloadedJSON)
            default:
                return .empty(status: 404)
            }
        }

        try await store.setPhoto(from: URL(string: "https://roaster.example/bag.jpg")!, for: 12, using: client)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/bags/12/image/url",
                "GET /api/v1/bags/12",
            ])
        #expect(try stub.requests.first?.jsonObject()["image_url"] as? String == "https://roaster.example/bag.jpg")
        #expect(store.bags.first?.imageKey == key)
    }

    @Test func removePhotoDeletesFromServerPrunesInjectedLoaderAndReloads() async throws {
        let (loader, directory) = makeImageLoader()
        defer { try? FileManager.default.removeItem(at: directory) }
        let key = "users/1/images/bags/14-old.jpg"
        await loader.store(tinyJPEG(), for: key, bagID: 14)

        let (store, _, _) = makeStore(imageLoader: loader)
        store.insert(try makeBag(id: 14, name: "Removed Photo", imageKey: key))
        let reloadedJSON = try bagJSON(id: 14, name: "Removed Photo", imageKey: nil)
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("DELETE", "/api/v1/bags/14/image"):
                return .empty(status: 204)
            case ("GET", "/api/v1/bags/14"):
                return .json(reloadedJSON)
            default:
                return .empty(status: 404)
            }
        }

        try await store.removePhoto(for: 14, using: client)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "DELETE /api/v1/bags/14/image",
                "GET /api/v1/bags/14",
            ])
        let files = try FileManager.default.contentsOfDirectory(atPath: directory.path())
        #expect(files.filter { $0.hasPrefix("14-") }.isEmpty)
        #expect(store.bags.first?.imageKey == nil)
    }

    @Test func setTastingNotesPatchesAndReplacesBag() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 15, name: "Notes Bag"))
        let updatedJSON = try bagJSON(
            id: 15, name: "Notes Bag",
            tastingNotes: [
                ["id": 1, "name": "Peach", "family": "stone"],
                ["id": 2, "name": "Jasmine", "family": "pink"],
            ])
        let (client, stub) = makeClient { _ in .json(updatedJSON) }

        try await store.setTastingNotes(["Peach", "Jasmine"], for: 15, using: client)

        #expect(stub.requests.first?.method == "PATCH")
        #expect(stub.requests.first?.path == "/api/v1/bags/15")
        #expect(try stub.requests.first?.jsonObject()["tasting_notes"] as? [String] == ["Peach", "Jasmine"])
        #expect(store.bags.first?.tastingNotes.map(\.name) == ["Peach", "Jasmine"])
    }

    // MARK: - Sign-out generation race guards

    @Test func clearBlocksInFlightRefresh() async throws {
        let (store, _, _) = makeStore()
        let gate = AsyncGate()
        let bagsPayload = "[\(try bagJSON(id: 1, name: "Stale"))]"
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            return .json(bagsPayload)
        }

        let task = Task { try await store.refresh(using: client) }
        await gate.waitUntilEntered()
        store.clear()
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(store.hasLoaded == false)
    }

    @Test func clearBlocksInFlightSync() async throws {
        let (store, _, defaults) = makeStore()
        let gate = AsyncGate()
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            return .json(#"{"cursor":"stale-cursor","full":true,"changes":{}}"#)
        }

        let task = Task { try await store.sync(using: client) }
        await gate.waitUntilEntered()
        store.clear()
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(store.lastSynced == nil)
        #expect(defaults.string(forKey: "syncCursor") == nil)
    }

    @Test func clearBlocksInFlightPerform() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 20, name: "In Flight")
        store.insert(before)
        let gate = AsyncGate()
        let updatedJSON = try bagJSON(id: 20, name: "In Flight", state: "open")
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            return .json(updatedJSON)
        }

        let task = Task { try await store.perform(.open, on: before, using: client) }
        await gate.waitUntilEntered()
        store.clear()
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(store.lastChange == nil)
    }

    @Test func clearBlocksInFlightSetPhotoFromCachingOrReloading() async throws {
        let (loader, directory) = makeImageLoader()
        defer { try? FileManager.default.removeItem(at: directory) }
        let (store, _, _) = makeStore(imageLoader: loader)
        store.insert(try makeBag(id: 21, name: "Uploading"))

        let gate = AsyncGate()
        let key = "users/1/images/bags/21-late.jpg"
        let (client, stub) = makeClient { request in
            if request.method == "PUT" {
                await gate.enterAndWait()
                return .json(#"{"image_key":"\#(key)"}"#)
            }
            return .empty(status: 500)
        }

        let task = Task { try await store.setPhoto(tinyJPEG(), for: 21, using: client) }
        await gate.waitUntilEntered()
        store.clear()
        await loader.removeAll()
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(await loader.cached(key) == nil)
        #expect(stub.requests.map { "\($0.method ?? "") \($0.path)" } == ["PUT /api/v1/bags/21/image"])
    }

    @Test func clearBlocksInFlightReload() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 30, name: "Before"))
        let gate = AsyncGate()
        let staleJSON = try bagJSON(id: 30, name: "Stale")
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            return .json(staleJSON)
        }

        let task = Task { try await store.reload(30, using: client) }
        await gate.waitUntilEntered()
        store.clear()
        store.insert(try makeBag(id: 30, name: "New Account"))
        await gate.release()
        try await task.value

        #expect(store.bags.map(\.name) == ["New Account"])
    }

    @Test func clearBlocksInFlightSetPhotoFromURL() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 31, name: "URL Photo"))
        let gate = AsyncGate()
        let key = "users/1/images/bags/31-late.jpg"
        let (client, stub) = makeClient { request in
            if request.method == "POST" {
                await gate.enterAndWait()
                return .json(#"{"image_key":"\#(key)"}"#)
            }
            return .empty(status: 500)
        }

        let task = Task {
            try await store.setPhoto(from: URL(string: "https://roaster.example/bag.jpg")!, for: 31, using: client)
        }
        await gate.waitUntilEntered()
        store.clear()
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(stub.requests.map { "\($0.method ?? "") \($0.path)" } == ["POST /api/v1/bags/31/image/url"])
    }

    @Test func clearBlocksInFlightSetTastingNotes() async throws {
        let (store, _, _) = makeStore()
        store.insert(try makeBag(id: 32, name: "Notes Bag"))
        let gate = AsyncGate()
        let updatedJSON = try bagJSON(
            id: 32, name: "Notes Bag",
            tastingNotes: [["id": 1, "name": "Stale Note", "family": "stone"]])
        let (client, _) = makeClient { _ in
            await gate.enterAndWait()
            return .json(updatedJSON)
        }

        let task = Task { try await store.setTastingNotes(["Stale Note"], for: 32, using: client) }
        await gate.waitUntilEntered()
        store.clear()
        store.insert(try makeBag(id: 32, name: "New Account"))
        await gate.release()
        try await task.value

        #expect(store.bags.map(\.name) == ["New Account"])
        #expect(store.bags.first?.tastingNotes.isEmpty == true)
    }

    @Test func clearBlocksInFlightRemovePhoto() async throws {
        let (loader, directory) = makeImageLoader()
        defer { try? FileManager.default.removeItem(at: directory) }
        let (store, _, _) = makeStore(imageLoader: loader)
        store.insert(try makeBag(id: 33, name: "Photo Bag"))

        let gate = AsyncGate()
        let (client, stub) = makeClient { request in
            if request.method == "DELETE" {
                await gate.enterAndWait()
                return .empty(status: 204)
            }
            return .empty(status: 500)
        }

        let task = Task { try await store.removePhoto(for: 33, using: client) }
        await gate.waitUntilEntered()
        store.clear()
        await loader.removeAll()
        let newAccountKey = "users/2/images/bags/33-fresh.jpg"
        await loader.store(tinyJPEG(), for: newAccountKey, bagID: 33)
        await gate.release()
        try await task.value

        #expect(store.bags.isEmpty)
        #expect(await loader.cached(newAccountKey) != nil)
        #expect(stub.requests.map { "\($0.method ?? "") \($0.path)" } == ["DELETE /api/v1/bags/33/image"])
    }

    // MARK: - Sign-out clear retries and error resilience

    @Test func failedClearSetsPendingFlagPreventsReloadAndClearsOnRetry() async throws {
        let (seed, container, defaults) = makeStore()
        seed.insert(try makeBag(id: 1, name: "Prior Session"))
        seed.cacheNotes([BagNote(id: 10, body: "Private", createdAt: "2026-12-20T00:00:00.000Z")], for: 1)
        await seed.waitForPersistence()
        #expect(try cachedBagCount(container) == 1)
        #expect(try cachedNoteCount(container) == 1)

        // Failing save during clear sets pending flag and leaves rows on disk.
        let failingStore = BagStore(
            container: container, defaults: defaults, saveContext: { throw SaveFailure() })
        await failingStore.waitForPersistence()
        failingStore.clear()
        await failingStore.waitForPersistence()
        #expect(failingStore.bags.isEmpty)
        #expect(failingStore.hasPendingClear)
        #expect(try cachedBagCount(container) == 1)
        #expect(try cachedNoteCount(container) == 1)

        // Relaunch while save still fails: retries clear, keeps bags empty, and keeps flag set.
        let shouldFail = Mutex(true)
        let relaunched = BagStore(
            container: container,
            defaults: defaults,
            saveContext: {
                if shouldFail.withLock({ $0 }) { throw SaveFailure() }
            }
        )
        await relaunched.waitForPersistence()
        #expect(relaunched.bags.isEmpty)
        #expect(!relaunched.hasLoaded)
        #expect(relaunched.hasPendingClear)
        #expect(try cachedBagCount(container) == 1)
        #expect(try cachedNoteCount(container) == 1)

        // Foreground retry once persistence recovers: deletes stale rows and clears pending flag.
        shouldFail.withLock { $0 = false }
        relaunched.retryPendingClearIfNeeded()
        await relaunched.waitForPersistence()
        #expect(relaunched.bags.isEmpty)
        #expect(!relaunched.hasPendingClear)
        #expect(try cachedBagCount(container) == 0)
        #expect(try cachedNoteCount(container) == 0)

        // Also verify recovery directly during init() when a pending clear exists.
        seed.insert(try makeBag(id: 2, name: "Prior Session 2"))
        await seed.waitForPersistence()
        let failingAgain = BagStore(
            container: container, defaults: defaults, saveContext: { throw SaveFailure() })
        await failingAgain.waitForPersistence()
        failingAgain.clear()
        await failingAgain.waitForPersistence()
        #expect(failingAgain.hasPendingClear)
        #expect(try cachedBagCount(container) == 1)

        defaults.set("c9", forKey: "syncCursor")
        let recoveredOnInit = BagStore(container: container, defaults: defaults)
        await recoveredOnInit.waitForPersistence()
        #expect(recoveredOnInit.bags.isEmpty)
        #expect(!recoveredOnInit.hasPendingClear)
        #expect(defaults.string(forKey: "syncCursor") == nil)
        #expect(try cachedBagCount(container) == 0)
    }

    @Test func syncAfterFailedClearKeepsTheNewSessionsBags() async throws {
        let shouldFail = Mutex(true)
        let (store, container, defaults) = makeStore(
            saveContext: {
                if shouldFail.withLock({ $0 }) { throw SaveFailure() }
            })
        store.clear()
        await store.waitForPersistence()
        #expect(store.hasPendingClear)

        shouldFail.withLock { $0 = false }
        let bagsData = try APIClient.encoder.encode([try makeBag(id: 2, name: "New Account")])
        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":true,"changes":{}}"#.utf8))
            case "/api/v1/bags":
                (200, [:], bagsData)
            case "/api/v1/stats":
                (200, [:], statsData)
            default:
                (404, [:], Data())
            }
        }
        try await store.sync(using: client)
        #expect(!store.hasPendingClear)

        let relaunched = BagStore(container: container, defaults: defaults)
        await relaunched.waitForPersistence()
        #expect(relaunched.bags.map(\.id) == [2])
    }

    @Test func setStatsPreservesExistingStoredStatsWhenEncodingFails() throws {
        let originalData = try encodedStats()
        defaults.set(originalData, forKey: "stats")

        let store = BagStore(
            container: container,
            defaults: defaults,
            encodeStats: { _ in throw SaveFailure() }
        )
        #expect(store.stats != nil)

        store.settingsChanged(
            AccountSettings(weeklyGrams: 100, upNextEnabled: false, showRoastLevel: true, coffeeNameEnabled: false))

        #expect(store.stats?.weeklyGrams == 100)
        #expect(defaults.data(forKey: "stats") == originalData)
    }

    @Test func cachedNotesHandlesFetchFailureWithoutCrashing() async {
        let cache = BagCacheActor(modelContainer: container, beforeFetch: { throw SaveFailure() })
        let store = BagStore(cache: cache, defaults: defaults)
        await store.waitForPersistence()

        let notes = await store.cachedNotes(for: 1)
        #expect(store.bags.isEmpty)
        #expect(notes.isEmpty)
    }

    // MARK: - Day rollover & forced refresh

    @Test func syncRefreshesBagsOnDayRolloverEvenWhenChangesAreEmpty() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-29" })
        seed.insert(try makeBag(id: 1, name: "Yesterday"))
        await seed.waitForPersistence()
        defaults.set("2026-12-29", forKey: "lastHydratedDate")

        let store = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await store.waitForPersistence()
        #expect(store.lastHydratedDate == "2026-12-29")

        let changesBody = emptyChangesJSON()
        let bagsBody = bagsJSON(id: 1, name: "Today")
        let statsBody = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/bags": (200, [:], bagsBody)
            case "/api/v1/stats": (200, [:], statsBody)
            default: (404, [:], Data())
            }
        }

        try await store.sync(using: client)

        #expect(BagStoreStubProtocol.requests.contains { $0.url?.path == "/api/v1/bags" })
        #expect(store.bags.map(\.name) == ["Today"])
        #expect(store.lastHydratedDate == "2026-12-30")
        #expect(defaults.string(forKey: "lastHydratedDate") == "2026-12-30")

        let reloaded = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await reloaded.waitForPersistence()
        #expect(reloaded.lastHydratedDate == "2026-12-30")
    }

    @Test func syncSkipsBagsOnSameDayWhenNothingChanged() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-30" })
        seed.insert(try makeBag(id: 1, name: "Cached"))
        await seed.waitForPersistence()
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await store.waitForPersistence()
        let changesBody = emptyChangesJSON()
        let statsBody = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/stats": (200, [:], statsBody)
            default: (500, [:], Data())
            }
        }

        try await store.sync(using: client)

        #expect(!BagStoreStubProtocol.requests.contains { $0.url?.path == "/api/v1/bags" })
        #expect(store.bags.map(\.name) == ["Cached"])
        #expect(store.lastHydratedDate == "2026-12-30")
    }

    @Test func offlineSyncAfterMidnightKeepsYesterdaysHydratedDateAndRetriesOnline() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-29" })
        seed.insert(try makeBag(id: 1, name: "Yesterday"))
        await seed.waitForPersistence()
        defaults.set("2026-12-29", forKey: "lastHydratedDate")

        let store = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await store.waitForPersistence()
        let changesBody = emptyChangesJSON()
        let offlineClient = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/bags": throw URLError(.notConnectedToInternet)
            default: (404, [:], Data())
            }
        }

        do {
            try await store.sync(using: offlineClient)
            Issue.record("Expected offline sync to throw.")
        } catch {
            #expect(error.isOffline)
        }
        #expect(store.isOffline)
        #expect(store.lastHydratedDate == "2026-12-29")
        #expect(defaults.string(forKey: "lastHydratedDate") == "2026-12-29")

        let bagsBody = bagsJSON(id: 1, name: "Fresh")
        let statsBody = try encodedStats()
        let onlineClient = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/bags": (200, [:], bagsBody)
            case "/api/v1/stats": (200, [:], statsBody)
            default: (404, [:], Data())
            }
        }

        try await store.sync(using: onlineClient)

        #expect(BagStoreStubProtocol.requests.contains { $0.url?.path == "/api/v1/bags" })
        #expect(store.bags.map(\.name) == ["Fresh"])
        #expect(store.lastHydratedDate == "2026-12-30")
        #expect(defaults.string(forKey: "lastHydratedDate") == "2026-12-30")
        #expect(!store.isOffline)
    }

    @Test func syncRefreshesBagsWhenOnlySettingsChanged() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-30" })
        seed.insert(try makeBag(id: 1, name: "Before"))
        await seed.waitForPersistence()
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await store.waitForPersistence()
        let changesBody = Data(
            #"{"cursor":"c2","full":false,"changes":{"settings":[{"key":"agtron_enabled","value":"true"}]},"deleted":[]}"#
                .utf8)
        let bagsBody = bagsJSON(id: 1, name: "Rehydrated")
        let statsBody = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/bags": (200, [:], bagsBody)
            case "/api/v1/stats": (200, [:], statsBody)
            default: (404, [:], Data())
            }
        }

        try await store.sync(using: client)

        #expect(BagStoreStubProtocol.requests.contains { $0.url?.path == "/api/v1/bags" })
        #expect(store.bags.map(\.name) == ["Rehydrated"])
    }

    @Test func forcedSyncRefreshesBagsOnSameDayWhenChangesAreEmpty() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-30" })
        seed.insert(try makeBag(id: 1, name: "Cached"))
        await seed.waitForPersistence()
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(container: container, defaults: defaults, today: { "2026-12-30" })
        await store.waitForPersistence()
        let changesBody = emptyChangesJSON()
        let bagsBody = bagsJSON(id: 1, name: "Manual")
        let statsBody = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes": (200, [:], changesBody)
            case "/api/v1/bags": (200, [:], bagsBody)
            case "/api/v1/stats": (200, [:], statsBody)
            default: (404, [:], Data())
            }
        }

        try await store.sync(using: client, forceRefresh: true)

        #expect(BagStoreStubProtocol.requests.contains { $0.url?.path == "/api/v1/bags" })
        #expect(store.bags.map(\.name) == ["Manual"])
    }

    @Test func performTracksPendingActionIgnoresDuplicatesAndClearsOnCompletion() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed)
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let gate = AsyncGate()
        let client = makeClient { _ in
            await gate.enterAndWait()
            return (200, [:], openedData)
        }

        let first = Task { try await store.perform(.open, on: sealed, using: client) }
        await gate.waitUntilEntered()

        #expect(store.pendingActions[1] == .open)
        // A duplicate call for the same bag ID while in flight is ignored without issuing a second request.
        try await store.perform(.finish, on: sealed, using: client)
        #expect(BagStoreStubProtocol.requests.count == 1)
        #expect(store.pendingActions[1] == .open)

        await gate.release()
        try await first.value

        #expect(store.pendingActions.isEmpty)
        #expect(store.bags.first?.state == .open)
        #expect(store.lastChange?.action == .open)
    }

    @Test func performClearsPendingActionOnError() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed)
        store.insert(sealed)

        let body = Data(#"{"error":{"code":"SERVER_ERROR","message":"Try again."}}"#.utf8)
        let client = makeClient { _ in (500, ["Content-Type": "application/json"], body) }

        await #expect(throws: APIError.self) {
            try await store.perform(.open, on: sealed, using: client)
        }
        #expect(store.pendingActions.isEmpty)
        #expect(store.lastChange == nil)
    }

    @Test func undoKeepsLastChangeOnFailureAndClearsUndoingState() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed)
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let change = try #require(store.lastChange)

        let gate = AsyncGate()
        let errorBody = Data(#"{"error":{"code":"OFFLINE","message":"Couldn't reach server."}}"#.utf8)
        let failingClient = makeClient { _ in
            await gate.enterAndWait()
            return (503, ["Content-Type": "application/json"], errorBody)
        }

        let undoTask = Task { try await store.undo(change, using: failingClient) }
        await gate.waitUntilEntered()
        #expect(store.undoingChangeID == change.id)
        #expect(store.lastChange == change)

        await gate.release()
        await #expect(throws: APIError.self) {
            try await undoTask.value
        }

        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == change)
    }

    @Test func undoClearsLastChangeAndUndoingStateOnSuccess() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed)
        let sealedData = try makeBagData(id: 1, state: "sealed")
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let change = try #require(store.lastChange)

        let gate = AsyncGate()
        let undoClient = makeClient { _ in
            await gate.enterAndWait()
            return (200, [:], sealedData)
        }

        let undoTask = Task { try await store.undo(change, using: undoClient) }
        await gate.waitUntilEntered()
        #expect(store.undoingChangeID == change.id)
        #expect(store.lastChange == change)

        await gate.release()
        try await undoTask.value

        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)
        #expect(store.bags.first?.state == .sealed)
    }

    @Test func freezeUndoKeepsLastChangeWhenDeleteFreezeFailsAndClearsOnRetry() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed, freezes: [])
        let frozenData = try makeBagData(
            id: 1,
            state: "frozen",
            freezes: [["id": 99, "started_on": "2026-12-30", "state_before": "sealed"]]
        )
        let thawedWithFreezeData = try makeBagData(
            id: 1,
            state: "sealed",
            freezes: [["id": 99, "started_on": "2026-12-30", "ended_on": "2026-12-30", "state_before": "sealed"]]
        )
        let cleanedData = try makeBagData(id: 1, state: "sealed", freezes: [])
        store.insert(sealed)

        let freezeClient = makeClient { _ in (200, [:], frozenData) }
        try await store.perform(.freeze, on: sealed, using: freezeClient)
        let change = try #require(store.lastChange)

        let errorBody = Data(#"{"error":{"code":"SERVER_ERROR","message":"Delete failed."}}"#.utf8)
        let partialFailClient = makeClient { request in
            if request.httpMethod == "DELETE" {
                return (500, ["Content-Type": "application/json"], errorBody)
            }
            return (200, [:], thawedWithFreezeData)
        }

        await #expect(throws: APIError.self) {
            try await store.undo(change, using: partialFailClient)
        }
        #expect(store.lastChange?.id == change.id)
        #expect(store.lastChange?.pendingFreezeID == 99)
        #expect(store.bags.first?.state == .sealed)
        #expect(store.undoingChangeID == nil)

        let (retryClient, retryStub) = makeClient { request in
            if request.method == "DELETE", request.path == "/api/v1/freezes/99" {
                return StubResponse(status: 200, headers: ["Content-Type": "application/json"], body: cleanedData)
            }
            Issue.record("Unexpected retry request: \(request.method ?? "") \(request.path)")
            return .empty(status: 500)
        }
        let retryChange = try #require(store.lastChange)
        try await store.undo(retryChange, using: retryClient)
        #expect(retryStub.requests.map { "\($0.method ?? "") \($0.path)" } == ["DELETE /api/v1/freezes/99"])
        #expect(store.lastChange == nil)
        #expect(store.undoingChangeID == nil)
        #expect(store.bags.first?.freezes?.isEmpty == true)
    }

    @Test func freezeDosesUndoResumesDeleteFreezeOnRetryWithoutReThawing() async throws {
        let (store, _, _) = makeStore()
        let before = try makeBag(id: 2, state: .open, freezes: [])
        let frozenDosesData = try makeBagData(
            id: 2,
            state: "open",
            freezes: [["id": 44, "started_on": "2026-12-30", "mode": "doses"]]
        )
        let thawedWithFreezeData = try makeBagData(
            id: 2,
            state: "open",
            freezes: [["id": 44, "started_on": "2026-12-30", "ended_on": "2026-12-30", "mode": "doses"]]
        )
        let cleanedData = try makeBagData(id: 2, state: "open", freezes: [])
        store.insert(before)

        let freezeClient = makeClient { _ in (200, [:], frozenDosesData) }
        try await store.perform(.freezeDoses, on: before, using: freezeClient)
        let change = try #require(store.lastChange)

        let errorBody = Data(#"{"error":{"code":"SERVER_ERROR","message":"Delete failed."}}"#.utf8)
        let partialFailClient = makeClient { request in
            if request.httpMethod == "DELETE" {
                return (500, ["Content-Type": "application/json"], errorBody)
            }
            return (200, [:], thawedWithFreezeData)
        }

        await #expect(throws: APIError.self) {
            try await store.undo(change, using: partialFailClient)
        }
        #expect(store.lastChange?.id == change.id)
        #expect(store.lastChange?.pendingFreezeID == 44)
        #expect(store.bags.first?.dosesFrozen == false)

        let (retryClient, retryStub) = makeClient { request in
            if request.method == "DELETE", request.path == "/api/v1/freezes/44" {
                return StubResponse(status: 200, headers: ["Content-Type": "application/json"], body: cleanedData)
            }
            Issue.record("Unexpected retry request: \(request.method ?? "") \(request.path)")
            return .empty(status: 500)
        }
        try await store.undo(change, using: retryClient)
        #expect(retryStub.requests.map { "\($0.method ?? "") \($0.path)" } == ["DELETE /api/v1/freezes/44"])
        #expect(store.lastChange == nil)
        #expect(store.bags.first?.freezes?.isEmpty == true)
    }

    @Test func clearResetsPendingAndUndoingStateAndIgnoresStaleResponses() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: .sealed)
        let openedData = try makeBagData(id: 1, state: "open")
        let sealedData = try makeBagData(id: 1, state: "sealed")
        store.insert(sealed)

        // 1. In-flight perform interrupted by clear()
        let performGate = AsyncGate()
        let performClient = makeClient { _ in
            await performGate.enterAndWait()
            return (200, [:], openedData)
        }

        let performTask = Task { try await store.perform(.open, on: sealed, using: performClient) }
        await performGate.waitUntilEntered()
        #expect(store.pendingActions[1] == .open)

        store.clear()
        #expect(store.pendingActions.isEmpty)
        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)

        await performGate.release()
        try await performTask.value
        #expect(store.bags.isEmpty)
        #expect(store.lastChange == nil)
        #expect(store.pendingActions.isEmpty)

        // 2. In-flight undo interrupted by clear() must not dismiss a newer banner or restore stale bags
        store.insert(sealed)
        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let staleChange = try #require(store.lastChange)

        let undoGate = AsyncGate()
        let undoClient = makeClient { _ in
            await undoGate.enterAndWait()
            return (200, [:], sealedData)
        }

        let undoTask = Task { try await store.undo(staleChange, using: undoClient) }
        await undoGate.waitUntilEntered()
        #expect(store.undoingChangeID == staleChange.id)

        store.clear()
        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)

        let newerBag = try makeBag(id: 2, name: "Newer", state: .sealed)
        let newerOpenedData = try makeBagData(id: 2, name: "Newer", state: "open")
        store.insert(newerBag)
        let newerClient = makeClient { _ in (200, [:], newerOpenedData) }
        try await store.perform(.open, on: newerBag, using: newerClient)
        let newerChange = try #require(store.lastChange)

        await undoGate.release()
        try await undoTask.value

        #expect(store.lastChange == newerChange)
        #expect(store.undoingChangeID == nil)
        #expect(store.bags.map(\.id) == [2])
    }

    @Test func refreshAfterMutationUpdatesBagsAndReturnsNilOnSuccess() async {
        let (store, _, _) = makeStore()
        let refreshedBags = bagsJSON(id: 9, name: "Refreshed")
        let (session, _) = makeSession { request in
            if request.url?.path == "/api/v1/bags" {
                return (200, ["Content-Type": "application/json"], refreshedBags)
            }
            return (404, [:], Data())
        }

        let error = await store.refreshAfterMutation(with: session)

        #expect(error == nil)
        #expect(store.bags.map(\.id) == [9])
        #expect(session.isSignedIn)
    }

    @Test func refreshAfterMutationClearsSessionOnUnauthorized() async {
        let (store, _, _) = makeStore()
        let (session, box) = makeSession { _ in
            (
                401, ["Content-Type": "application/json"],
                Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8)
            )
        }

        let error = await store.refreshAfterMutation(with: session)

        #expect(error?.isUnauthorized == true)
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func refreshAfterMutationSurfacesNonAuthErrorAndKeepsSession() async {
        let (store, _, _) = makeStore()
        let (session, box) = makeSession { _ in
            (
                500, ["Content-Type": "application/json"],
                Data(#"{"error":{"code":"INTERNAL","message":"Temporary outage."}}"#.utf8)
            )
        }
        let expectedToken = box.token

        let error = await store.refreshAfterMutation(with: session)

        #expect(error == .server(status: 500, code: "INTERNAL", message: "Temporary outage."))
        #expect(session.isSignedIn)
        #expect(box.token == expectedToken)
    }

    @Test func refreshAfterMutationIgnoresCancellationAndSignedOutState() async {
        let (store, _, _) = makeStore()
        let (signedOutSession, _) = makeSession(token: nil) { _ in
            Issue.record("Signed-out session should not issue a refresh request.")
            return (200, [:], Data("[]".utf8))
        }
        #expect(await store.refreshAfterMutation(with: signedOutSession) == nil)

        let (session, box) = makeSession { _ in throw URLError(.cancelled) }
        let expectedToken = box.token

        let error = await store.refreshAfterMutation(with: session)

        #expect(error == nil)
        #expect(session.isSignedIn)
        #expect(box.token == expectedToken)
    }
}

private nonisolated struct SaveFailure: Error {}

private nonisolated final class TokenBox: @unchecked Sendable {
    var token: String?
}

private nonisolated enum BagStoreStubProtocol {
    nonisolated struct RequestSnapshot: Sendable {
        let url: URL?
        let httpMethod: String?
    }

    typealias Handler = @Sendable (RequestSnapshot) async throws -> (status: Int, headers: [String: String], body: Data)

    private static let seen = Mutex<[RequestSnapshot]>([])

    static func install(_ handler: @escaping Handler) -> URLSession {
        seen.withLock { $0 = [] }
        let stub = StubSession { recorded in
            let snapshot = RequestSnapshot(url: recorded.url, httpMethod: recorded.method)
            seen.withLock { $0.append(snapshot) }
            let (status, headers, body) = try await handler(snapshot)
            return StubResponse(status: status, headers: headers, body: body)
        }
        return stub.session
    }

    static var requests: [RequestSnapshot] {
        seen.withLock { $0 }
    }
}
