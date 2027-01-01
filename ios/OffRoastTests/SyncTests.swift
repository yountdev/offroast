import Foundation
import SwiftData
import Testing

@testable import OffRoast

@MainActor
@Suite("Sync")
struct SyncTests {
    private let examplePayload =
        #"{"cursor":"2026-12-27T16:28:00.063Z","full":false,"changes":{"bags":[],"bag_notes":[{"id":1,"bag_id":1,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z","changed_at":"2026-12-27T16:28:00.063Z"}],"freezes":[],"bag_tags":[],"tags":[],"roasters":[],"origins":[],"sellers":[],"subscriptions":[],"orders":[],"settings":[{"key":"weekly_grams","value":"200","changed_at":"x"}],"brand_new_table":[{"anything":1}]},"deleted":[{"table":"bag_notes","key":"7","deleted_at":"x"},{"table":"mystery","key":"a","deleted_at":"x"}]}"#

    private func decode(_ json: String) throws -> ChangeSet {
        try APIClient.decoder.decode(ChangeSet.self, from: Data(json.utf8))
    }

    // Swift Testing makes a new suite instance per test, so each test gets its own store.
    // The container has to outlive the store: SwiftData crashes if a context outlives its container.
    private let container: ModelContainer
    private let defaults: UserDefaults

    init() throws {
        container = try ModelContainer(
            for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "SyncTests-\(UUID())"))
    }

    private func makeStore() -> (store: BagStore, container: ModelContainer, defaults: UserDefaults) {
        (BagStore(container: container, defaults: defaults), container, defaults)
    }

    @Test func decodesChangeSet() throws {
        let changes = try decode(examplePayload)
        #expect(changes.cursor == "2026-12-27T16:28:00.063Z")
        #expect(changes.full == false)
        #expect(changes.notes.count == 1)
        #expect(changes.notes.first?.id == 1)
        #expect(changes.notes.first?.bagId == 1)
        #expect(changes.notes.first?.body == "Floral")
        #expect(changes.counts["settings"] == 1)
        #expect(changes.counts["brand_new_table"] == 1)
        #expect(changes.deletedNoteIDs == [7])
    }

    @Test func noteAndUnrelatedTableChangesDoNotTouchBags() throws {
        let payload =
            #"{"cursor":"c","full":false,"changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z"}],"sellers":[{"id":1}],"brand_new_table":[{"anything":1}]},"deleted":[{"table":"bag_notes","key":"7","deleted_at":"x"},{"table":"mystery","key":"a","deleted_at":"x"}]}"#
        #expect(try decode(payload).touchesBags == false)
    }

    @Test func settingsChangesTouchBags() throws {
        #expect(try decode(examplePayload).touchesBags)

        let settingsOnly = try decode(
            #"{"cursor":"c","full":false,"changes":{"settings":[{"key":"agtron_enabled","value":"true"}]}}"#)
        #expect(settingsOnly.touchesBags)

        let deletedSetting = try decode(
            #"{"cursor":"c","full":false,"changes":{},"deleted":[{"table":"settings","key":"decaf_offset","deleted_at":"x"}]}"#
        )
        #expect(deletedSetting.touchesBags)
    }

    @Test func bagTableChangesTouchBags() throws {
        let tagRow = try decode(#"{"cursor":"c","changes":{"bag_tags":[{"bag_id":1,"tag_id":2}]}}"#)
        #expect(tagRow.touchesBags)

        let deletedBag = try decode(
            #"{"cursor":"c","changes":{},"deleted":[{"table":"bags","key":"3","deleted_at":"x"}]}"#)
        #expect(deletedBag.touchesBags)

        let full = try decode(#"{"cursor":"c","full":true,"changes":{}}"#)
        #expect(full.touchesBags)
    }

    @Test func missingDeletedAndFullDefaultToEmptyAndFalse() throws {
        let changes = try decode(#"{"cursor":"c","changes":{"bag_notes":[]}}"#)
        #expect(changes.full == false)
        #expect(changes.deleted.isEmpty)
    }

    @Test func applyInsertsNote() async throws {
        let (store, _, _) = makeStore()
        await store.apply(try decode(examplePayload))
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Floral"])
    }

    @Test func applyUpdatesExistingNoteInsteadOfDuplicating() async throws {
        let (store, container, _) = makeStore()
        await store.apply(try decode(examplePayload))
        await store.apply(
            try decode(
                #"{"cursor":"c2","full":false,"changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Fruity","created_at":"2026-12-27T16:28:00.063Z"}]}}"#
            ))
        await store.waitForPersistence()
        let all = try ModelContext(container).fetch(FetchDescriptor<CachedNote>())
        #expect(all.count == 1)
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Fruity"])
    }

    @Test func deletedNoteIsRemoved() async throws {
        let (store, _, _) = makeStore()
        await store.apply(try decode(examplePayload))
        await store.apply(
            try decode(#"{"cursor":"c2","changes":{},"deleted":[{"table":"bag_notes","key":"1","deleted_at":"x"}]}"#))
        #expect(await store.cachedNotes(for: 1).isEmpty)
    }

    @Test func fullChangeSetReplacesEveryNote() async throws {
        let (store, container, _) = makeStore()
        await store.apply(try decode(examplePayload))
        await store.apply(
            try decode(
                #"{"cursor":"c3","full":true,"changes":{"bag_notes":[{"id":2,"bag_id":1,"body":"Citrus","created_at":"2026-12-27T16:29:00.000Z"}]}}"#
            ))
        await store.waitForPersistence()
        let all = try ModelContext(container).fetch(FetchDescriptor<CachedNote>())
        #expect(all.map(\.id) == [2])
        #expect(await store.cachedNotes(for: 1).map(\.id) == [2])
    }

    @Test func cachedNotesAreNewestFirst() async throws {
        let (store, _, _) = makeStore()
        store.cacheNotes(
            [
                BagNote(id: 1, body: "Older", createdAt: "2026-12-01T00:00:00.000Z"),
                BagNote(id: 2, body: "Newer", createdAt: "2026-12-20T00:00:00.000Z"),
            ], for: 3)
        #expect(await store.cachedNotes(for: 3).map(\.body) == ["Newer", "Older"])
    }

    @Test func clearRemovesNotesAndCursor() async throws {
        let (store, _, defaults) = makeStore()
        defaults.set("abc", forKey: "syncCursor")
        await store.apply(try decode(examplePayload))
        store.clear()
        #expect(await store.cachedNotes(for: 1).isEmpty)
        #expect(defaults.string(forKey: "syncCursor") == nil)
    }

    @Test func insertingABagTheSyncAlreadyBroughtInKeepsOneCopy() async throws {
        let (store, container, _) = makeStore()
        _ = container
        let object: [String: Any] = [
            "id": 42, "name": "Kamwangi", "state": "sealed", "caffeine": "regular", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
        ]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        store.insert(bag)
        store.insert(bag)
        await store.waitForPersistence()
        #expect(store.bags.filter { $0.id == 42 }.count == 1)
        store.clear()
        await store.waitForPersistence()
    }

    @Test func apply500NotesUsesZeroQueriesOnFullSyncAndBatchedQueryOnIncrementalSync() async throws {
        let (store, container, _) = makeStore()
        let fullRows = (1...500).map { id in
            #"{"id":\#(id),"bag_id":1,"body":"Note \#(id)","created_at":"2026-12-27T16:28:00.063Z"}"#
        }.joined(separator: ",")
        let fullChanges = try decode(#"{"cursor":"c-full","full":true,"changes":{"bag_notes":[\#(fullRows)]}}"#)

        await store.resetCacheMetrics()
        let fullStart = ContinuousClock.now
        await store.apply(fullChanges)
        await store.waitForPersistence()
        let fullElapsed = ContinuousClock.now - fullStart

        let fullMetrics = await store.cacheMetrics()
        #expect(fullMetrics.noteExistenceQueries == 0)
        #expect(fullMetrics.noteSaves == 1)
        #expect(try ModelContext(container).fetchCount(FetchDescriptor<CachedNote>()) == 500)
        #expect(fullElapsed < .seconds(5))

        let incrementalRows = (1...500).map { id in
            #"{"id":\#(id),"bag_id":1,"body":"Updated \#(id)","created_at":"2026-12-27T16:29:00.063Z"}"#
        }.joined(separator: ",")
        let incrementalChanges = try decode(
            #"{"cursor":"c-inc","full":false,"changes":{"bag_notes":[\#(incrementalRows)]}}"#)

        await store.resetCacheMetrics()
        let incStart = ContinuousClock.now
        await store.apply(incrementalChanges)
        await store.waitForPersistence()
        let incElapsed = ContinuousClock.now - incStart

        let incMetrics = await store.cacheMetrics()
        #expect(incMetrics.noteExistenceQueries == 1)
        #expect(incMetrics.noteSaves == 1)
        #expect(try ModelContext(container).fetchCount(FetchDescriptor<CachedNote>()) == 500)
        #expect(await store.cachedNotes(for: 1).first?.body == "Updated 500")
        #expect(incElapsed < .seconds(5))
    }
}

@MainActor
@Suite("Session sync", .serialized)
struct SessionSyncTests {
    private let base = URL(string: "https://api.test/")!
    private let container: ModelContainer
    private let defaults: UserDefaults

    nonisolated final class TokenBox: @unchecked Sendable { var token: String? }

    init() throws {
        container = try ModelContainer(
            for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        defaults = try #require(UserDefaults(suiteName: "SessionSyncTests-\(UUID())"))
    }

    private func makeSession(token: String?) -> (session: SessionStore, box: TokenBox) {
        let box = TokenBox()
        box.token = token
        let session = SessionStore(
            storage: TokenStorage(read: { box.token }, write: { box.token = $0 }), readsLaunchToken: false)
        return (session, box)
    }

    private func makeStore() -> BagStore {
        BagStore(container: container, defaults: defaults)
    }

    @Test func syncInSignedOutSessionSkipsNetwork() async {
        let (session, _) = makeSession(token: nil)
        let store = makeStore()
        let client = APIClient(
            baseURL: base, token: nil,
            session: SyncStubProtocol.install { _ in
                .response(status: 200, body: Data("{}".utf8))
            })

        await store.sync(in: session, using: client)

        #expect(SyncStubProtocol.requests.isEmpty)
        #expect(!store.hasLoaded)
    }

    @Test func syncInSessionSignsOutOnUnauthorizedError() async {
        let token = "expired-\(UUID())"
        let (session, box) = makeSession(token: token)
        let store = makeStore()
        let body = Data(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again."}}"#.utf8)
        let client = APIClient(
            baseURL: base, token: token,
            session: SyncStubProtocol.install { _ in
                .response(status: 401, body: body)
            })

        await store.sync(in: session, using: client)

        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func syncInSessionMarksOfflineOnTransportErrorAndClearsOnRecovery() async {
        let token = "valid-\(UUID())"
        let (session, box) = makeSession(token: token)
        let store = makeStore()
        let offlineClient = APIClient(
            baseURL: base, token: token,
            session: SyncStubProtocol.install { _ in
                .failure(URLError(.notConnectedToInternet))
            })

        await store.sync(in: session, using: offlineClient)

        #expect(session.isSignedIn)
        #expect(box.token == token)
        #expect(store.hasLoaded)
        #expect(store.isOffline)
        #expect(store.lastError != nil)

        let onlineClient = APIClient(
            baseURL: base, token: token,
            session: SyncStubProtocol.install { request in
                let path = request.url?.path() ?? ""
                if path.hasSuffix("/changes") {
                    return .response(status: 200, body: Data(#"{"cursor":"c1","full":false,"changes":{}}"#.utf8))
                }
                if path.hasSuffix("/bags") {
                    return .response(status: 200, body: Data("[]".utf8))
                }
                return .response(status: 404, body: Data())
            })

        await store.sync(in: session, using: onlineClient)

        #expect(session.isSignedIn)
        #expect(store.hasLoaded)
        #expect(!store.isOffline)
        #expect(store.lastError == nil)
        #expect(store.lastSynced != nil)
    }
}

private nonisolated final class SyncStubProtocol: URLProtocol, @unchecked Sendable {
    enum Outcome: Sendable {
        case response(status: Int, body: Data)
        case failure(any Error)
    }

    typealias Handler = @Sendable (URLRequest) -> Outcome

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var seen: [URLRequest] = []

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock {
            SyncStubProtocol.handler = handler
            SyncStubProtocol.seen = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [SyncStubProtocol.self]
        return URLSession(configuration: configuration)
    }

    static var requests: [URLRequest] {
        lock.withLock { seen }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = SyncStubProtocol.lock.withLock { () -> Handler? in
            SyncStubProtocol.seen.append(request)
            return SyncStubProtocol.handler
        }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        switch current(request) {
        case .response(let status, let body):
            let response = HTTPURLResponse(
                url: url, statusCode: status, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        case .failure(let error):
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}
