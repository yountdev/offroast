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
}
