import Foundation
import Testing

@testable import OffRoast

@Suite("API client account")
struct APIClientAccountTests {
    private let base = URL(string: "https://api.test/")!

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "acct-token", session: stub.session), stub)
    }

    @Test func fetchesAccountDetailsAndUpdatesTimeZone() async throws {
        let (client, stub) = makeClient { request in
            if request.method == "GET" {
                return .json(
                    #"{"email":"a@b.example","time_zone":"America/New_York","deleting_at":null,"sessions":[{"id":"s1","label":"iPhone","last_used_at":"2026-12-28T00:00:00.000Z","current":true}],"activity":[]}"#
                )
            }
            return .json(#"{"time_zone":"Europe/London"}"#)
        }

        let details = try await client.accountDetails()
        let savedZone = try await client.setTimeZone("Europe/London")

        #expect(details.email == "a@b.example")
        #expect(details.sessions.map(\.id) == ["s1"])
        #expect(savedZone == "Europe/London")
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/account",
                "PATCH /api/v1/account",
            ])
        #expect(try stub.requests.last?.jsonObject()["time_zone"] as? String == "Europe/London")
    }

    @Test func requestsAndConfirmsEmailChange() async throws {
        let (client, stub) = makeClient { _ in .empty(status: 204) }

        try await client.requestEmailChange(to: "new@b.example")
        try await client.confirmEmailChange(code: "654321")

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/account/email",
                "POST /api/v1/account/email/verify",
            ])
        #expect(try stub.requests[0].jsonObject()["email"] as? String == "new@b.example")
        #expect(try stub.requests[1].jsonObject()["code"] as? String == "654321")
    }

    @Test func endDeviceSessionSucceedsOn200AndSwallows404() async throws {
        let (client, stub) = makeClient { request in
            if request.path.hasSuffix("/missing") {
                return .json(#"{"error":{"code":"NOT_FOUND","message":"Gone"}}"#, status: 404)
            }
            return .empty(status: 204)
        }

        try await client.endDeviceSession("s-active")
        try await client.endDeviceSession("missing")

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "DELETE /api/v1/account/sessions/s-active",
                "DELETE /api/v1/account/sessions/missing",
            ])
    }

    @Test func endDeviceSessionRethrowsNon404Errors() async {
        let (client, _) = makeClient { _ in
            .json(#"{"error":{"code":"FORBIDDEN","message":"Re-authenticate"}}"#, status: 403)
        }

        do {
            try await client.endDeviceSession("s1")
            Issue.record("Expected endDeviceSession to throw 403.")
        } catch {
            #expect(error.needsRecentSignIn)
        }
    }

    @Test func deleteAccountAndKeepAccount() async throws {
        let (client, stub) = makeClient { request in
            if request.method == "DELETE" {
                return .json(#"{"deleting_at":"2027-01-30T00:00:00.000Z"}"#)
            }
            return .empty(status: 204)
        }

        let deletingAt = try await client.deleteAccount(confirming: "a@b.example")
        try await client.keepAccount()

        #expect(deletingAt == "2027-01-30T00:00:00.000Z")
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "DELETE /api/v1/account",
                "POST /api/v1/account/keep",
            ])
        #expect(try stub.requests[0].jsonObject()["email"] as? String == "a@b.example")
    }

    @Test func accountDetailsDecodesHasOrdersFlag() async throws {
        let (emptyClient, emptyStub) = makeClient { _ in
            .json(#"{"email":"a@b.example","time_zone":"UTC","has_orders":false,"sessions":[],"activity":[]}"#)
        }
        #expect(try await emptyClient.accountDetails().hasOrders == false)
        #expect(emptyStub.requests.first?.path == "/api/v1/account")

        let (nonEmptyClient, _) = makeClient { _ in
            .json(#"{"email":"a@b.example","time_zone":"UTC","has_orders":true,"sessions":[],"activity":[]}"#)
        }
        #expect(try await nonEmptyClient.accountDetails().hasOrders == true)
    }

    @Test func exportSendsOptionalQueryParamsAuthHeaderAndExtractsFilename() async throws {
        let body = Data(#"{"bags":[]}"#.utf8)
        let (client, stub) = makeClient { request in
            if request.queryItems.isEmpty {
                return StubResponse(
                    status: 200,
                    headers: ["Content-Disposition": #"attachment; filename="offroast-2026-12-30.json""#],
                    body: body
                )
            }
            return StubResponse(status: 200, headers: [:], body: body)
        }

        let full = try await client.export(nil)
        #expect(full.data == body)
        #expect(full.filename == "offroast-2026-12-30.json")
        #expect(stub.requests[0].path == "/api/v1/export")
        #expect(stub.requests[0].header("Authorization") == "Bearer acct-token")
        #expect(stub.requests[0].queryItems.isEmpty)

        var picked = ExportRequest()
        picked.parts = [.tags]
        let partial = try await client.export(picked)
        #expect(partial.data == body)
        #expect(partial.filename == "offroast.json")
        #expect(
            stub.requests[1].queryItems == [
                URLQueryItem(name: "scoped", value: "1"),
                URLQueryItem(name: "include", value: "tags"),
            ])
    }

    @Test func exportMapsTransportAndHTTPErrors() async {
        let (offlineClient, _) = makeClient { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await offlineClient.export(nil)
            Issue.record("Expected transport error.")
        } catch {
            #expect(error.isOffline)
        }

        let (errorClient, _) = makeClient { _ in StubResponse(status: 503, headers: [:], body: Data()) }
        do {
            _ = try await errorClient.export(nil)
            Issue.record("Expected HTTP 503 error.")
        } catch {
            guard case .server(let status, let code, _) = error else {
                Issue.record("Expected .server, got \(error)")
                return
            }
            #expect(status == 503)
            #expect(code == "HTTP_503")
        }
    }

    @Test func previewAndApplyRestoreSendExpectedPayloadsAndDecodeResponses() async throws {
        let backup = Data(#"{"format":"offroast","version":1,"bags":[{"id":30,"name":"Kapsokisio"}]}"#.utf8)
        let previewJSON = #"""
            {
              "plan": {
                "bags": {
                  "new": [{"id": 30, "title": "Kapsokisio", "detail": "Tim Wendelboe, 250g"}],
                  "changed": [],
                  "notes": [],
                  "same": 0
                },
                "orders": {"new": [], "same": 0},
                "subscriptions": {"new": [], "same": 0},
                "settings": [
                  {
                    "key": "price_tracking",
                    "label": "Price tracking",
                    "yours": "Off",
                    "backup": "On",
                    "take": true
                  }
                ],
                "lists": [{"label": "Roasters", "names": ["Tim Wendelboe"]}],
                "problems": []
              },
              "reviewed": "rev-token-123"
            }
            """#
        let mergeJSON = #"""
            {
              "summary": {
                "updated": 0,
                "added": {
                  "bags": 1,
                  "roasters": 1,
                  "origins": 0,
                  "tags": 0,
                  "freezes": 0,
                  "notes": 0,
                  "orders": 0,
                  "subscriptions": 0,
                  "sellers": 0,
                  "settings": 1
                },
                "skipped": {
                  "bags": 0,
                  "roasters": 0,
                  "origins": 0,
                  "tags": 0,
                  "freezes": 0,
                  "notes": 0,
                  "orders": 0,
                  "subscriptions": 0,
                  "sellers": 0
                }
              }
            }
            """#

        let (client, stub) = makeClient { request in
            let isPreview = (try? request.jsonObject()["preview"] as? Bool) == true
            return .json(isPreview ? previewJSON : mergeJSON)
        }

        let preview = try await client.previewRestore(backupData: backup)
        #expect(preview.reviewed == "rev-token-123")
        #expect(preview.plan.bags.new.map(\.id) == [30])
        #expect(preview.plan.settings.map(\.key) == ["price_tracking"])

        let state = RestoreReviewState(preview: preview)
        let summary = try await client.applyRestore(
            backupData: backup,
            reviewed: state.reviewed,
            choices: state.choices
        )
        #expect(summary.added.bags == 1)
        #expect(summary.added.roasters == 1)
        #expect(summary.added.settings == 1)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/restore",
                "POST /api/v1/restore",
            ])
        #expect(stub.requests[0].header("Authorization") == "Bearer acct-token")
        let firstBody = try stub.requests[0].jsonObject()
        #expect(firstBody["preview"] as? Bool == true)
        #expect((firstBody["backup"] as? [String: Any])?["format"] as? String == "offroast")

        let secondBody = try stub.requests[1].jsonObject()
        #expect(secondBody["reviewed"] as? String == "rev-token-123")
        let choices = secondBody["choices"] as? [String: Any]
        #expect((choices?["settings"] as? [String: Bool])?["price_tracking"] == true)
    }

    @Test func restoreMapsStaleReviewAndRecentSignInErrors() async {
        let backup = Data(#"{"format":"offroast","version":1,"bags":[]}"#.utf8)
        let emptyChoices = RestoreChoices(
            skip: RestoreChoices.Skip(bags: [], orders: [], subscriptions: [], notes: []),
            update: [],
            settings: [:]
        )

        let (staleClient, _) = makeClient { _ in
            .json(#"{"error":{"code":"REVIEW_STALE","message":"Your account changed."}}"#, status: 409)
        }
        do {
            _ = try await staleClient.applyRestore(backupData: backup, reviewed: "old", choices: emptyChoices)
            Issue.record("Expected REVIEW_STALE 409.")
        } catch {
            #expect(error.isReviewStale)
        }

        let (forbiddenClient, _) = makeClient { _ in
            .json(#"{"error":{"code":"FORBIDDEN","message":"Sign in again to restore a backup."}}"#, status: 403)
        }
        do {
            _ = try await forbiddenClient.applyRestore(backupData: backup, reviewed: "tok", choices: emptyChoices)
            Issue.record("Expected FORBIDDEN 403.")
        } catch {
            #expect(error.needsRecentSignIn)
        }
    }

    @Test func restoreThrowsDecodingOnEncodeFailureWithoutSendingRequest() async {
        let (client, stub) = makeClient { _ in
            Issue.record("Unexpected network request on invalid backup payload.")
            return .json("{}")
        }

        do {
            _ = try await client.previewRestore(backupData: Data("not json".utf8))
            Issue.record("Expected encode failure to throw APIError.decoding.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected .decoding, got \(error)")
                return
            }
        }
        #expect(stub.requests.isEmpty)
    }

    @Test func restoreThrowsDecodingOnMalformedResponseBody() async {
        let backup = Data(#"{"format":"offroast","version":1,"bags":[]}"#.utf8)
        let emptyChoices = RestoreChoices(
            skip: RestoreChoices.Skip(bags: [], orders: [], subscriptions: [], notes: []),
            update: [],
            settings: [:]
        )

        let (previewClient, _) = makeClient { _ in .json("{not json") }
        do {
            _ = try await previewClient.previewRestore(backupData: backup)
            Issue.record("Expected malformed preview response to throw APIError.decoding.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected .decoding, got \(error)")
                return
            }
        }

        let (applyClient, _) = makeClient { _ in .json("{}") }
        do {
            _ = try await applyClient.applyRestore(backupData: backup, reviewed: "tok", choices: emptyChoices)
            Issue.record("Expected incomplete apply response to throw APIError.decoding.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected .decoding, got \(error)")
                return
            }
        }
    }

    @Test func backupRestoreValidatesFilesAndFormatsCompletion() throws {
        let valid = Data(#"  {"format":"offroast","version":1,"bags":[]}  "#.utf8)
        let trimmed = try BackupRestore.validate(valid)
        #expect(String(decoding: trimmed, as: UTF8.self) == #"{"format":"offroast","version":1,"bags":[]}"#)

        #expect(throws: BackupRestore.ValidationError.tooLarge) {
            try BackupRestore.validate(Data(repeating: 0x20, count: BackupRestore.maxBytes + 1))
        }
        #expect(throws: BackupRestore.ValidationError.invalidJSON) {
            try BackupRestore.validate(Data("{not json".utf8))
        }
        #expect(throws: BackupRestore.ValidationError.notBackup) {
            try BackupRestore.validate(Data(#"{"format":"other","version":1,"bags":[]}"#.utf8))
        }
        #expect(throws: BackupRestore.ValidationError.unsupportedVersion("2")) {
            try BackupRestore.validate(Data(#"{"format":"offroast","version":2,"bags":[]}"#.utf8))
        }
        #expect(throws: BackupRestore.ValidationError.unsupportedVersion(nil)) {
            try BackupRestore.validate(Data(#"{"format":"offroast","version":true,"bags":[]}"#.utf8))
        }
        #expect(throws: BackupRestore.ValidationError.empty) {
            try BackupRestore.validate(Data(#"{"format":"offroast","version":1}"#.utf8))
        }
        #expect(throws: BackupRestore.ValidationError.invalidSection("bags")) {
            try BackupRestore.validate(Data(#"{"format":"offroast","version":1,"bags":{}}"#.utf8))
        }

        let summary = RestoreSummary(
            updated: 1,
            added: RestoreSummary.Added(
                bags: 2,
                roasters: 0,
                origins: 0,
                tags: 0,
                freezes: 0,
                notes: 0,
                orders: 0,
                subscriptions: 2,
                sellers: 0,
                settings: 1
            ),
            skipped: RestoreSummary.Skipped(
                bags: 1,
                roasters: 0,
                origins: 0,
                tags: 0,
                freezes: 0,
                notes: 0,
                orders: 0,
                subscriptions: 0,
                sellers: 0
            )
        )
        let message = BackupRestore.formatCompletion(summary)
        #expect(message.contains("2 bags"))
        #expect(message.contains("settings"))
        #expect(message.contains("2 subscriptions"))
        #expect(message.contains("updated 1 bag"))
        #expect(message.contains("Everything else was left as it was."))
    }
}
