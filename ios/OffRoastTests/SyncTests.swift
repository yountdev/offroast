import Foundation
import SwiftData
import Testing
@testable import OffRoast

@MainActor
@Suite("Sync")
struct SyncTests {
    private let examplePayload = #"{"cursor":"2026-12-27T16:28:00.063Z","full":false,"changes":{"bags":[],"bag_notes":[{"id":1,"bag_id":1,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z","changed_at":"2026-12-27T16:28:00.063Z"}],"freezes":[],"bag_tags":[],"tags":[],"roasters":[],"origins":[],"sellers":[],"subscriptions":[],"orders":[],"settings":[{"key":"weekly_grams","value":"200","changed_at":"x"}],"brand_new_table":[{"anything":1}]},"deleted":[{"table":"bag_notes","key":"7","deleted_at":"x"},{"table":"mystery","key":"a","deleted_at":"x"}]}"#

    private func decode(_ json: String) throws -> ChangeSet {
        try APIClient.decoder.decode(ChangeSet.self, from: Data(json.utf8))
    }

    // Swift Testing makes a new suite instance per test, so each test gets its own store.
    // The container has to outlive the store: SwiftData crashes if a context outlives its container.
    private let container: ModelContainer
    private let defaults: UserDefaults

    init() throws {
        container = try ModelContainer(for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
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

    @Test func noteAndSettingsChangesDoNotTouchBags() throws {
        #expect(try decode(examplePayload).touchesBags == false)
    }

    @Test func bagTableChangesTouchBags() throws {
        let tagRow = try decode(#"{"cursor":"c","changes":{"bag_tags":[{"bag_id":1,"tag_id":2}]}}"#)
        #expect(tagRow.touchesBags)

        let deletedBag = try decode(#"{"cursor":"c","changes":{},"deleted":[{"table":"bags","key":"3","deleted_at":"x"}]}"#)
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
        await store.apply(try decode(#"{"cursor":"c2","full":false,"changes":{"bag_notes":[{"id":1,"bag_id":1,"body":"Fruity","created_at":"2026-12-27T16:28:00.063Z"}]}}"#))
        await store.waitForPersistence()
        let all = try ModelContext(container).fetch(FetchDescriptor<CachedNote>())
        #expect(all.count == 1)
        #expect(await store.cachedNotes(for: 1).map(\.body) == ["Fruity"])
    }

    @Test func deletedNoteIsRemoved() async throws {
        let (store, _, _) = makeStore()
        await store.apply(try decode(examplePayload))
        await store.apply(try decode(#"{"cursor":"c2","changes":{},"deleted":[{"table":"bag_notes","key":"1","deleted_at":"x"}]}"#))
        #expect(await store.cachedNotes(for: 1).isEmpty)
    }

    @Test func fullChangeSetReplacesEveryNote() async throws {
        let (store, container, _) = makeStore()
        await store.apply(try decode(examplePayload))
        await store.apply(try decode(#"{"cursor":"c3","full":true,"changes":{"bag_notes":[{"id":2,"bag_id":1,"body":"Citrus","created_at":"2026-12-27T16:29:00.000Z"}]}}"#))
        await store.waitForPersistence()
        let all = try ModelContext(container).fetch(FetchDescriptor<CachedNote>())
        #expect(all.map(\.id) == [2])
        #expect(await store.cachedNotes(for: 1).map(\.id) == [2])
    }

    @Test func cachedNotesAreNewestFirst() async throws {
        let (store, _, _) = makeStore()
        store.cacheNotes([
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
        let incrementalChanges = try decode(#"{"cursor":"c-inc","full":false,"changes":{"bag_notes":[\#(incrementalRows)]}}"#)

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
