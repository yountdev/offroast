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
    private let baseURL = URL(string: "https://api.test/")!

    init() throws {
        container = try ModelContainer(for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "BagStoreTests-\(UUID())"))
    }

    private func makeStore(
        persistsCursor: Bool = true,
        saveContext: (() throws -> Void)? = nil
    ) -> (store: BagStore, container: ModelContainer, defaults: UserDefaults) {
        (BagStore(context: container.mainContext, defaults: defaults, persistsCursor: persistsCursor, saveContext: saveContext), container, defaults)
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
        let session = SessionStore(storage: storage, urlSession: BagStoreStubProtocol.install(handler), readsLaunchToken: false)
        return (session, box)
    }

    private func encodedStats() throws -> Data {
        let stats = QueueStats(
            gramsOnHand: 250,
            bagsOnHand: 1,
            weeklyGrams: 250,
            runwayWeeks: 1,
            roasters: [],
            settings: AccountSettings(weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true)
        )
        return try APIClient.encoder.encode(stats)
    }

    private func cachedNoteCount(_ container: ModelContainer) throws -> Int {
        try container.mainContext.fetchCount(FetchDescriptor<CachedNote>())
    }

    private func makeBag(id: Int, name: String = "Kamwangi") throws -> Bag {
        let object: [String: Any] = [
            "id": id, "name": name, "state": "sealed", "caffeine": "regular", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
        ]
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

    @Test func cancelledRefreshLeavesStateUnchanged() async {
        let (store, _, _) = makeStore()
        let client = APIClient(baseURL: URL(string: "https://api.test/")!, token: "t", session: StubProtocol.session { _ in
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
        let (store, _, _) = makeStore()
        let client = APIClient(baseURL: URL(string: "https://api.test/")!, token: "t", session: StubProtocol.session { _ in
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
        let client = APIClient(baseURL: URL(string: "https://api.test/")!, token: "t", session: StubProtocol.session { _ in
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
        let client = APIClient(baseURL: URL(string: "https://api.test/")!, token: "t", session: StubProtocol.session { _ in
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

    @Test func applyReturnsFalseWhenSaveFails() throws {
        let (store, _, _) = makeStore(saveContext: { throw SaveFailure() })
        let succeeded = store.apply(try decode(#"{"cursor":"c1","changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z"}]}}"#))
        #expect(!succeeded)
    }

    @Test func syncKeepsPriorCursorWhenApplySaveFails() async throws {
        let (initial, container, defaults) = makeStore()
        initial.insert(try makeBag(id: 1))
        defaults.set("c0", forKey: "syncCursor")

        let store = BagStore(context: container.mainContext, defaults: defaults, saveContext: { throw SaveFailure() })
        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c1","full":false,"changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Missed","created_at":"2026-12-27T16:28:00.063Z"}]}}"#.utf8))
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

    @Test func syncRemovesOrphanedNotesWhenLastBagIsDeleted() async throws {
        let (store, container, defaults) = makeStore()
        store.insert(try makeBag(id: 1))
        store.cacheNotes([BagNote(id: 10, body: "Stale", createdAt: "2026-12-20T00:00:00.000Z")], for: 1)
        #expect(try cachedNoteCount(container) == 1)

        let statsData = try encodedStats()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/v1/changes":
                (200, [:], Data(#"{"cursor":"c2","full":false,"changes":{},"deleted":[{"table":"bags","key":"1","deleted_at":"2026-12-28T00:00:00.000Z"}]}"#.utf8))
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
        #expect(store.cachedNotes(for: 1).isEmpty)
        #expect(try cachedNoteCount(container) == 0)
        #expect(defaults.string(forKey: "syncCursor") == "c2")
    }

    @Test func applyRemovesOrphanedNotesWhenLoadedBagsBecomeEmpty() throws {
        let (initial, container, defaults) = makeStore()
        initial.insert(try makeBag(id: 1))
        initial.cacheNotes([BagNote(id: 10, body: "Stale", createdAt: "2026-12-20T00:00:00.000Z")], for: 1)

        let reloaded = BagStore(context: container.mainContext, defaults: defaults)
        #expect(reloaded.hasLoaded)
        reloaded.remove(1)
        #expect(reloaded.bags.isEmpty)

        let applied = reloaded.apply(try decode(#"{"cursor":"c2","full":false,"changes":{}}"#))
        #expect(applied)
        #expect(reloaded.cachedNotes(for: 1).isEmpty)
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
                (401, ["Content-Type": "application/json"], Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8))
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
                (401, ["Content-Type": "application/json"], Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8))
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
            (401, ["Content-Type": "application/json"], Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8))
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
                (500, ["Content-Type": "application/json"], Data(#"{"error":{"code":"INTERNAL","message":"Temporary failure."}}"#.utf8))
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
}

private nonisolated struct SaveFailure: Error {}

private nonisolated final class TokenBox: @unchecked Sendable {
    var token: String?
}

private nonisolated final class BagStoreStubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) -> (status: Int, headers: [String: String], body: Data)

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var seen: [URLRequest] = []

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock {
            Self.handler = handler
            Self.seen = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Self.self]
        return URLSession(configuration: configuration)
    }

    static var requests: [URLRequest] {
        lock.withLock { seen }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = Self.lock.withLock { () -> Handler? in
            Self.seen.append(request)
            return Self.handler
        }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let (status, headers, body) = current(request)
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
