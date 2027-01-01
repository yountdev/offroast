import Foundation
import Testing

@testable import OffRoast

@Suite("Account")
struct AccountTests {
    @Test func decodesTheAccount() throws {
        let json =
            #"{"email":"a@b.example","time_zone":"America/New_York","deleting_at":null,"sessions":[{"id":"x","kind":"bearer","label":null,"last_used_at":"2026-12-14T16:03:26.074Z","current":true}],"activity":[{"kind":"email_changed","label":null,"at":"2026-12-14T16:03:26.074Z"}]}"#
        let account = try APIClient.decoder.decode(AccountDetails.self, from: Data(json.utf8))
        #expect(account.deletingAt == nil)
        #expect(!account.hasOrders)
        #expect(account.sessions.first?.current == true)
        #expect(account.activity.first?.title == "Changed email")
        #expect(AccountDetails.parse("2026-12-14T16:03:26.074Z") != nil)
    }

    @Test func decodesHasOrdersWhenPresent() throws {
        let json =
            #"{"email":"a@b.example","time_zone":"America/New_York","deleting_at":null,"has_orders":true,"sessions":[],"activity":[]}"#
        let account = try APIClient.decoder.decode(AccountDetails.self, from: Data(json.utf8))
        #expect(account.hasOrders)
    }

    @Test func onlyForbiddenAsksForARecentSignIn() {
        #expect(APIError.server(status: 403, code: "FORBIDDEN", message: "").needsRecentSignIn)
        #expect(!APIError.server(status: 401, code: "UNAUTHORIZED", message: "").needsRecentSignIn)
    }
}

@Suite("Export")
struct ExportRequestTests {
    @Test func aPickedExportIsScopedAndLeavesBagFiltersOutWithoutBags() {
        var request = ExportRequest()
        request.parts = [.tags]
        #expect(
            request.queryItems == [
                URLQueryItem(name: "scoped", value: "1"), URLQueryItem(name: "include", value: "tags"),
            ])
    }

    @Test func customDatesAreSentWithTheStates() {
        var request = ExportRequest()
        request.parts = [.bags]
        request.states = [.open]
        request.roasted = .custom
        request.from = LocalDate.parse("2026-12-01")!
        request.to = LocalDate.parse("2026-12-20")!
        #expect(
            request.queryItems.map { "\($0.name)=\($0.value ?? "")" } == [
                "scoped=1", "include=bags", "state=open", "from=2026-12-01", "to=2026-12-20",
            ])
        #expect(request.problem == nil)
        swap(&request.from, &request.to)
        #expect(request.isRangeBackwards)
    }

    @Test func nothingPickedIsAProblem() {
        var request = ExportRequest()
        request.states = []
        #expect(request.problem != nil)
        request.parts = []
        #expect(request.problem != nil)
    }

    @Test func thisYearStartsInJanuary() {
        var request = ExportRequest()
        request.roasted = .thisYear
        #expect(request.range(today: LocalDate.parse("2026-12-28")!).from == "2026-01-01")
    }

    @Test func takesTheServersFileName() {
        #expect(
            APIClient.exportFilename(from: #"attachment; filename="offroast-2026-12-28-partial.json""#)
                == "offroast-2026-12-28-partial.json")
        #expect(APIClient.exportFilename(from: #"attachment; filename="../x.json""#) == "offroast.json")
        #expect(APIClient.exportFilename(from: nil) == "offroast.json")
    }
}
