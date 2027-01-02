import Foundation
import Testing

@testable import OffRoast

@MainActor
@Suite("OptionEditState")
struct OptionEditStateTests {
    private let base = URL(string: "https://api.test/")!

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "t", session: stub.session), stub)
    }

    @Test func failureAfterRenameUpdatesBaselineAndSkipsRenameOnRetry() async throws {
        let option = ListOption(id: 10, name: "Sey", kind: nil, family: nil, bags: 2, restMinDays: nil)
        var state = OptionEditState(list: .roasters, option: option, restEnabled: true)
        state.name = "  SEY Coffee  "
        state.restDays = 14
        #expect(state.isChanged)

        let (partialFailClient, partialStub) = makeClient { request in
            switch (request.method, request.path) {
            case ("PATCH", "/api/v1/options/roasters/10"):
                return .empty(status: 204)
            case ("PUT", "/api/v1/roasters/10/rest"):
                return .json(#"{"error":{"code":"SERVER_ERROR","message":"Rest update failed"}}"#, status: 500)
            default:
                Issue.record("Unexpected request: \(request.method ?? "") \(request.path)")
                return .empty(status: 404)
            }
        }

        let first = await state.save(using: partialFailClient)
        #expect(first.didPersistAny)
        #expect(first.error != nil)
        #expect(state.savedName == "SEY Coffee")
        #expect(state.savedRestDays == nil)
        #expect(state.isChanged)
        #expect(
            partialStub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "PATCH /api/v1/options/roasters/10",
                "PUT /api/v1/roasters/10/rest",
            ])

        let (retryClient, retryStub) = makeClient { request in
            if request.method == "PUT", request.path == "/api/v1/roasters/10/rest" {
                return .empty(status: 204)
            }
            Issue.record("Unexpected retry request: \(request.method ?? "") \(request.path)")
            return .empty(status: 500)
        }

        let retry = await state.save(using: retryClient)
        #expect(retry.didPersistAny)
        #expect(retry.error == nil)
        #expect(retryStub.requests.map { "\($0.method ?? "") \($0.path)" } == ["PUT /api/v1/roasters/10/rest"])
        #expect(state.savedRestDays == 14)
        #expect(!state.isChanged)
    }

    @Test func tastingNoteFailureAfterRenameSkipsRenameAndRetriesOnlySetFamily() async throws {
        let option = ListOption(id: 22, name: "Peach", kind: "tasting_note", family: "stone", bags: 1, restMinDays: nil)
        var state = OptionEditState(list: .tastingNotes, option: option, restEnabled: false)
        state.name = "White Peach"
        state.family = .tropical

        let (partialFailClient, _) = makeClient { request in
            switch (request.method, request.path) {
            case ("PATCH", "/api/v1/options/tags/22"):
                let body = (try? request.jsonObject()) ?? [:]
                if body["name"] != nil {
                    return .empty(status: 204)
                }
                return .json(#"{"error":{"code":"SERVER_ERROR","message":"Family update failed"}}"#, status: 500)
            default:
                return .empty(status: 404)
            }
        }

        let first = await state.save(using: partialFailClient)
        #expect(first.didPersistAny)
        #expect(first.error != nil)
        #expect(state.savedName == "White Peach")
        #expect(state.savedFamily == .stone)
        #expect(state.isChanged)

        let (retryClient, retryStub) = makeClient { _ in .empty(status: 204) }
        let retry = await state.save(using: retryClient)
        #expect(retry.didPersistAny)
        #expect(retry.error == nil)
        #expect(retryStub.requests.count == 1)
        let retryBody = try #require(retryStub.requests.first).jsonObject()
        #expect(retryBody["name"] == nil)
        #expect(retryBody["family"] as? String == "tropical")
        #expect(state.savedFamily == .tropical)
        #expect(!state.isChanged)
    }

    @Test func failureOnFirstStepReportsNoPersistedChanges() async {
        let option = ListOption(id: 5, name: "Kenya", kind: nil, family: nil, bags: 0, restMinDays: nil)
        var state = OptionEditState(list: .origins, option: option, restEnabled: false)
        state.name = "Ethiopia"

        let (client, _) = makeClient { _ in
            .json(#"{"error":{"code":"SERVER_ERROR","message":"Rename failed"}}"#, status: 500)
        }

        let result = await state.save(using: client)
        #expect(!result.didPersistAny)
        #expect(result.error != nil)
        #expect(state.savedName == "Kenya")
        #expect(state.isChanged)
    }
}

@MainActor
@Suite("EditBagState")
struct EditBagStateTests {
    private let base = URL(string: "https://api.test/")!

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "t", session: stub.session), stub)
    }

    private func bagJSON(id: Int, name: String, orderID: Int? = nil, itemCents: Int? = nil) throws -> String {
        var object: [String: Any] = [
            "id": id,
            "name": name,
            "state": "sealed",
            "caffeine": "regular",
            "amount_g": 250,
            "processing": [],
            "varietals": [],
            "tasting_notes": [],
        ]
        if let orderID { object["order_id"] = orderID }
        if let itemCents { object["item_cents"] = itemCents }
        let data = try JSONSerialization.data(withJSONObject: object)
        return String(decoding: data, as: UTF8.self)
    }

    private func makeBag(id: Int, name: String, orderID: Int? = nil, itemCents: Int? = nil) throws -> Bag {
        let json = try bagJSON(id: id, name: name, orderID: orderID, itemCents: itemCents)
        return try APIClient.decoder.decode(Bag.self, from: Data(json.utf8))
    }

    @Test func failureOnSetOrderAfterUpdateAdvancesOriginalAndRetriesOnlySetOrder() async throws {
        let bag = try makeBag(id: 7, name: "Old Name")
        var state = EditBagState(bag: bag, currency: "USD")
        state.edit.name = "New Name"
        state.order.selection = .existing(42)
        state.order.itemPrice = "22"
        #expect(state.hasEdits)

        let updatedBagJSON = try bagJSON(id: 7, name: "New Name")
        let (partialFailClient, partialStub) = makeClient { request in
            let body = try request.jsonObject()
            if body["order"] != nil {
                return .json(#"{"error":{"code":"SERVER_ERROR","message":"Order failed"}}"#, status: 500)
            }
            return .json(updatedBagJSON)
        }

        var updatedBags: [Bag] = []
        await #expect(throws: APIError.self) {
            try await state.save(using: partialFailClient, currency: "USD") { updatedBags.append($0) }
        }
        #expect(updatedBags.map(\.name) == ["New Name"])
        #expect(partialStub.requests.count == 2)
        #expect(state.edit.patch(from: state.original).isEmpty)
        #expect(state.hasEdits)

        // Reverting only the unsaved order clears hasEdits so Cancel won't warn about already-saved bag edits.
        var reverted = state
        reverted.order = reverted.originalOrder
        #expect(!reverted.hasEdits)

        let orderedBagJSON = try bagJSON(id: 7, name: "New Name", orderID: 42, itemCents: 2200)
        let (retryClient, retryStub) = makeClient { request in
            let body = try request.jsonObject()
            if body["order"] != nil {
                return .json(orderedBagJSON)
            }
            Issue.record("Unexpected update patch on retry: \(body)")
            return .empty(status: 500)
        }

        try await state.save(using: retryClient, currency: "USD") { updatedBags.append($0) }
        #expect(retryStub.requests.count == 1)
        let retryBody = try #require(retryStub.requests.first).jsonObject()
        #expect(retryBody["name"] == nil)
        #expect(retryBody["order"] != nil)
        #expect(!state.hasEdits)
        #expect(updatedBags.last?.orderId == 42)
    }

    @Test func failureOnUpdateLeavesOriginalUnchanged() async throws {
        let bag = try makeBag(id: 8, name: "Original")
        var state = EditBagState(bag: bag, currency: "USD")
        state.edit.name = "Edited"
        state.order.selection = .existing(9)

        let (client, stub) = makeClient { _ in
            .json(#"{"error":{"code":"SERVER_ERROR","message":"Update failed"}}"#, status: 500)
        }

        await #expect(throws: APIError.self) {
            try await state.save(using: client, currency: "USD") { _ in }
        }
        #expect(stub.requests.count == 1)
        #expect(!state.edit.patch(from: state.original).isEmpty)
        #expect(state.hasEdits)
    }
}

@MainActor
@Suite("HistoryEditState")
struct HistoryEditStateTests {
    private func makeBag(
        openedOn: String? = nil,
        emptiedOn: String? = nil,
        freezes: [[String: Any]] = []
    ) throws -> Bag {
        var object: [String: Any] = [
            "id": 1,
            "name": "Test Bag",
            "state": emptiedOn != nil ? "empty" : (openedOn != nil ? "open" : "sealed"),
            "caffeine": "regular",
            "amount_g": 250,
            "roast_date": "2026-09-01",
            "processing": [],
            "varietals": [],
            "tasting_notes": [],
            "freezes": freezes,
        ]
        if let openedOn { object["opened_on"] = openedOn }
        if let emptiedOn { object["emptied_on"] = emptiedOn }
        let data = try JSONSerialization.data(withJSONObject: object)
        return try APIClient.decoder.decode(Bag.self, from: data)
    }

    @Test func existingOpenedDateTracksCalendarDayEdits() throws {
        let bag = try makeBag(openedOn: "2026-09-10")
        var state = HistoryEditState(bag: bag, entry: .opened)

        #expect(state.hasExistingDate)
        #expect(!state.hasEdits)
        #expect(!state.canSave(isSaving: false))

        state.start = try #require(LocalDate.parse("2026-09-12"))
        #expect(state.hasEdits)
        #expect(state.canSave(isSaving: false))
        #expect(!state.canSave(isSaving: true))

        // Reverting to the original day (even at a different time of day) clears hasEdits.
        let originalDay = try #require(LocalDate.parse("2026-09-10"))
        state.start = originalDay.addingTimeInterval(3_600)
        #expect(!state.hasEdits)
        #expect(!state.canSave(isSaving: false))
    }

    @Test func missingDateAllowsSavingWithoutPromptingBeforeEdit() throws {
        let bag = try makeBag(openedOn: nil)
        let today = try #require(LocalDate.parse("2026-09-15"))
        var state = HistoryEditState(bag: bag, entry: .opened, now: today)

        #expect(!state.hasExistingDate)
        #expect(!state.hasEdits)
        #expect(state.canSave(isSaving: false))
        #expect(!state.canSave(isSaving: true))

        state.start = try #require(LocalDate.parse("2026-09-14"))
        #expect(state.hasEdits)
        #expect(state.canSave(isSaving: false))
    }

    @Test func freezeTracksStartAndEndedDates() throws {
        let bag = try makeBag(
            openedOn: "2026-09-10",
            freezes: [["id": 3, "started_on": "2026-09-12", "ended_on": "2026-09-16"]]
        )
        let freeze = try #require(bag.freezes?.first)
        var state = HistoryEditState(bag: bag, entry: .freeze(freeze))

        #expect(!state.hasEdits)
        #expect(!state.canSave(isSaving: false))

        state.end = try #require(LocalDate.parse("2026-09-17"))
        #expect(state.hasEdits)
        #expect(state.canSave(isSaving: false))

        state.end = try #require(LocalDate.parse("2026-09-16"))
        #expect(!state.hasEdits)

        state.start = try #require(LocalDate.parse("2026-09-11"))
        #expect(state.hasEdits)
        #expect(!state.canSave(isSaving: true))
    }

    @Test func activeFreezeIgnoresEndDateUntilEnded() throws {
        let bag = try makeBag(
            openedOn: "2026-09-10",
            freezes: [["id": 4, "started_on": "2026-09-12", "ended_on": NSNull()]]
        )
        let freeze = try #require(bag.freezes?.first)
        let today = try #require(LocalDate.parse("2026-09-20"))
        var state = HistoryEditState(bag: bag, entry: .freeze(freeze), now: today)

        #expect(state.initialEndDay == nil)
        #expect(!state.hasEdits)

        state.end = try #require(LocalDate.parse("2026-09-21"))
        #expect(!state.hasEdits)

        state.start = try #require(LocalDate.parse("2026-09-13"))
        #expect(state.hasEdits)
        #expect(state.canSave(isSaving: false))
    }
}
