import Foundation
import SwiftData
import Testing
@testable import OffRoast

@MainActor
@Suite("BagStore", .serialized)
struct BagStoreTests {
    // Swift Testing makes a new suite instance per test, so each test gets its own store.
    // The container has to outlive the store: SwiftData crashes if a context outlives its container.
    private let container: ModelContainer
    private let defaults: UserDefaults
    private let base = URL(string: "https://api.test/")!

    init() throws {
        container = try ModelContainer(for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "BagStoreTests-\(UUID())"))
    }

    private func makeStore(today: @escaping () -> String = { "2026-12-30" }) -> (store: BagStore, container: ModelContainer, defaults: UserDefaults) {
        (BagStore(context: container.mainContext, defaults: defaults, today: today), container, defaults)
    }

    private func makeClient(answering handler: @escaping BagStoreStubProtocol.Handler) -> APIClient {
        APIClient(baseURL: base, token: "t", session: BagStoreStubProtocol.install(handler))
    }

    private func bagsJSON(id: Int = 1, name: String = "Kamwangi") -> Data {
        Data(#"[{"id":\#(id),"name":"\#(name)","state":"sealed","caffeine":"regular","amount_g":250,"processing":[],"varietals":[],"tasting_notes":[]}]"#.utf8)
    }

    private func emptyChangesJSON(cursor: String = "c2") -> Data {
        Data(#"{"cursor":"\#(cursor)","full":false,"changes":{},"deleted":[]}"#.utf8)
    }

    private func statsJSON() -> Data {
        Data(#"{"grams_on_hand":250,"bags_on_hand":1,"weekly_grams":250,"runway_weeks":1.0,"roasters":[],"settings":{"weekly_grams":250,"up_next_enabled":true,"show_roast_level":false,"coffee_name_enabled":true}}"#.utf8)
    }

    private func makeBagData(id: Int, name: String = "Kamwangi", state: String = "sealed", freezes: [[String: Any]]? = nil) throws -> Data {
        var object: [String: Any] = [
            "id": id, "name": name, "state": state, "caffeine": "regular", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
        ]
        if let freezes {
            object["freezes"] = freezes
        }
        return try JSONSerialization.data(withJSONObject: object)
    }

    private func makeBag(id: Int, name: String = "Kamwangi", state: String = "sealed", freezes: [[String: Any]]? = nil) throws -> Bag {
        try APIClient.decoder.decode(Bag.self, from: try makeBagData(id: id, name: name, state: state, freezes: freezes))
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
        defaults.set("abc", forKey: "syncCursor")
        defaults.set("2026-12-30", forKey: "lastHydratedDate")
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 1))
        store.clear()
        #expect(store.bags.isEmpty)
        #expect(store.hasLoaded == false)
        #expect(store.lastHydratedDate == nil)
        #expect(try cachedBagCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == nil)
        #expect(defaults.string(forKey: "lastHydratedDate") == nil)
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

    @Test func syncRefreshesBagsOnDayRolloverEvenWhenChangesAreEmpty() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-29" })
        seed.insert(try makeBag(id: 1, name: "Yesterday"))
        defaults.set("2026-12-29", forKey: "lastHydratedDate")

        let store = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
        #expect(store.lastHydratedDate == "2026-12-29")

        let changesBody = emptyChangesJSON()
        let bagsBody = bagsJSON(id: 1, name: "Today")
        let statsBody = statsJSON()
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

        let reloaded = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
        #expect(reloaded.lastHydratedDate == "2026-12-30")
    }

    @Test func syncSkipsBagsOnSameDayWhenNothingChanged() async throws {
        let (seed, container, defaults) = makeStore(today: { "2026-12-30" })
        seed.insert(try makeBag(id: 1, name: "Cached"))
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
        let changesBody = emptyChangesJSON()
        let statsBody = statsJSON()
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
        defaults.set("2026-12-29", forKey: "lastHydratedDate")

        let store = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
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
        let statsBody = statsJSON()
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
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
        let changesBody = Data(#"{"cursor":"c2","full":false,"changes":{"settings":[{"key":"agtron_enabled","value":"true"}]},"deleted":[]}"#.utf8)
        let bagsBody = bagsJSON(id: 1, name: "Rehydrated")
        let statsBody = statsJSON()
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
        defaults.set("2026-12-30", forKey: "lastHydratedDate")

        let store = BagStore(context: container.mainContext, defaults: defaults, today: { "2026-12-30" })
        let changesBody = emptyChangesJSON()
        let bagsBody = bagsJSON(id: 1, name: "Manual")
        let statsBody = statsJSON()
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
        let sealed = try makeBag(id: 1, state: "sealed")
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let started = AsyncGate()
        let release = AsyncGate()
        let client = makeClient { _ in
            await started.open()
            await release.wait()
            return (200, [:], openedData)
        }

        let first = Task { try await store.perform(.open, on: sealed, using: client) }
        await started.wait()

        #expect(store.pendingActions[1] == .open)
        // A duplicate call for the same bag ID while in flight is ignored without issuing a second request.
        try await store.perform(.finish, on: sealed, using: client)
        #expect(BagStoreStubProtocol.requests.count == 1)
        #expect(store.pendingActions[1] == .open)

        await release.open()
        try await first.value

        #expect(store.pendingActions.isEmpty)
        #expect(store.bags.first?.state == .open)
        #expect(store.lastChange?.action == .open)
    }

    @Test func performClearsPendingActionOnError() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: "sealed")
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
        let sealed = try makeBag(id: 1, state: "sealed")
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let change = try #require(store.lastChange)

        let started = AsyncGate()
        let release = AsyncGate()
        let errorBody = Data(#"{"error":{"code":"OFFLINE","message":"Couldn't reach server."}}"#.utf8)
        let failingClient = makeClient { _ in
            await started.open()
            await release.wait()
            return (503, ["Content-Type": "application/json"], errorBody)
        }

        let undoTask = Task { try await store.undo(change, using: failingClient) }
        await started.wait()
        #expect(store.undoingChangeID == change.id)
        #expect(store.lastChange == change)

        await release.open()
        await #expect(throws: APIError.self) {
            try await undoTask.value
        }

        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == change)
    }

    @Test func undoClearsLastChangeAndUndoingStateOnSuccess() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: "sealed")
        let sealedData = try makeBagData(id: 1, state: "sealed")
        let openedData = try makeBagData(id: 1, state: "open")
        store.insert(sealed)

        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let change = try #require(store.lastChange)

        let started = AsyncGate()
        let release = AsyncGate()
        let undoClient = makeClient { _ in
            await started.open()
            await release.wait()
            return (200, [:], sealedData)
        }

        let undoTask = Task { try await store.undo(change, using: undoClient) }
        await started.wait()
        #expect(store.undoingChangeID == change.id)
        #expect(store.lastChange == change)

        await release.open()
        try await undoTask.value

        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)
        #expect(store.bags.first?.state == .sealed)
    }

    @Test func freezeUndoKeepsLastChangeWhenDeleteFreezeFailsAndClearsOnRetry() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: "sealed", freezes: [])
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
        #expect(store.lastChange == change)
        #expect(store.undoingChangeID == nil)

        let retryClient = makeClient { request in
            if request.httpMethod == "DELETE" {
                return (200, [:], cleanedData)
            }
            return (200, [:], thawedWithFreezeData)
        }
        try await store.undo(change, using: retryClient)
        #expect(store.lastChange == nil)
        #expect(store.undoingChangeID == nil)
        #expect(store.bags.first?.freezes?.isEmpty == true)
    }

    @Test func clearResetsPendingAndUndoingStateAndIgnoresStaleResponses() async throws {
        let (store, _, _) = makeStore()
        let sealed = try makeBag(id: 1, state: "sealed")
        let openedData = try makeBagData(id: 1, state: "open")
        let sealedData = try makeBagData(id: 1, state: "sealed")
        store.insert(sealed)

        // 1. In-flight perform interrupted by clear()
        let performStarted = AsyncGate()
        let performRelease = AsyncGate()
        let performClient = makeClient { _ in
            await performStarted.open()
            await performRelease.wait()
            return (200, [:], openedData)
        }

        let performTask = Task { try await store.perform(.open, on: sealed, using: performClient) }
        await performStarted.wait()
        #expect(store.pendingActions[1] == .open)

        store.clear()
        #expect(store.pendingActions.isEmpty)
        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)

        await performRelease.open()
        try await performTask.value
        #expect(store.bags.isEmpty)
        #expect(store.lastChange == nil)
        #expect(store.pendingActions.isEmpty)

        // 2. In-flight undo interrupted by clear() must not dismiss a newer banner or restore stale bags
        store.insert(sealed)
        let openClient = makeClient { _ in (200, [:], openedData) }
        try await store.perform(.open, on: sealed, using: openClient)
        let staleChange = try #require(store.lastChange)

        let undoStarted = AsyncGate()
        let undoRelease = AsyncGate()
        let undoClient = makeClient { _ in
            await undoStarted.open()
            await undoRelease.wait()
            return (200, [:], sealedData)
        }

        let undoTask = Task { try await store.undo(staleChange, using: undoClient) }
        await undoStarted.wait()
        #expect(store.undoingChangeID == staleChange.id)

        store.clear()
        #expect(store.undoingChangeID == nil)
        #expect(store.lastChange == nil)

        let newerBag = try makeBag(id: 2, name: "Newer", state: "sealed")
        let newerOpenedData = try makeBagData(id: 2, name: "Newer", state: "open")
        store.insert(newerBag)
        let newerClient = makeClient { _ in (200, [:], newerOpenedData) }
        try await store.perform(.open, on: newerBag, using: newerClient)
        let newerChange = try #require(store.lastChange)

        await undoRelease.open()
        try await undoTask.value

        #expect(store.lastChange == newerChange)
        #expect(store.undoingChangeID == nil)
        #expect(store.bags.map(\.id) == [2])
    }
}

private actor AsyncGate {
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var isOpen = false

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        let current = waiters
        waiters.removeAll()
        for waiter in current { waiter.resume() }
    }
}

/// Answers requests in place of the network for `BagStoreTests`, isolated from `APIClientTests`'s stub.
private nonisolated final class BagStoreStubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) async throws -> (status: Int, headers: [String: String], body: Data)

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var seen: [URLRequest] = []
    nonisolated(unsafe) private var loadTask: Task<Void, Never>?

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock {
            BagStoreStubProtocol.handler = handler
            BagStoreStubProtocol.seen = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [BagStoreStubProtocol.self]
        return URLSession(configuration: configuration)
    }

    static var requests: [URLRequest] {
        lock.withLock { seen }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = BagStoreStubProtocol.lock.withLock { () -> Handler? in
            BagStoreStubProtocol.seen.append(request)
            return BagStoreStubProtocol.handler
        }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let request = self.request
        loadTask = Task {
            do {
                let (status, headers, body) = try await current(request)
                guard !Task.isCancelled else { return }
                let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
                self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                self.client?.urlProtocol(self, didLoad: body)
                self.client?.urlProtocolDidFinishLoading(self)
            } catch {
                guard !Task.isCancelled else { return }
                self.client?.urlProtocol(self, didFailWithError: error)
            }
        }
    }

    override func stopLoading() {
        loadTask?.cancel()
        loadTask = nil
    }
}
