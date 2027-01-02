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

@Suite("Export data state")
struct ExportDataStateTests {
    @Test func initialLoadShowsProgressAndIgnoresDuplicateStarts() {
        var state = ExportDataState()
        #expect(state.isFullBackupDisabled)
        #expect(!state.showsFullBackupProgress)
        #expect(!state.showsPickedProgress)

        let started1 = state.beginLoad()
        #expect(started1)
        #expect(state.isInitialLoading)
        #expect(state.showsFullBackupProgress)
        #expect(state.showsPickedProgress)
        let started2 = state.beginLoad()
        #expect(!started2)

        state.finishLoad(email: "a@b.example", hasOrders: false)
        #expect(!state.isLoading)
        #expect(!state.isInitialLoading)
        #expect(!state.showsFullBackupProgress)
        #expect(!state.showsPickedProgress)
        #expect(!state.isFullBackupDisabled)
        #expect(!state.availableParts.contains(.prices))
    }

    @Test func loadFailureOffersRetryAndIgnoresCancellation() {
        var state = ExportDataState()
        let started3 = state.beginLoad()
        #expect(started3)
        state.failLoad(.cancelled)
        #expect(!state.isLoading)
        #expect(state.fullBackupError == nil)
        #expect(!state.canTryAgain)

        let started4 = state.beginLoad()
        #expect(started4)
        state.failLoad(.transport("Offline"))
        #expect(state.fullBackupError == "Offline")
        #expect(state.canTryAgain)
        #expect(state.pickedError == nil)

        let started5 = state.beginLoad()
        #expect(started5)
        #expect(state.fullBackupError == nil)
        #expect(!state.canTryAgain)
        state.finishLoad(email: "a@b.example", hasOrders: true)
        #expect(state.availableParts.contains(.prices))
    }

    @Test func exportErrorsStayScopedToTheirSectionAndClearOnRetry() {
        var state = ExportDataState()
        state.finishLoad(email: "a@b.example", hasOrders: false)

        state.beginExport(isFullBackup: false)
        #expect(state.isExportingPicked)
        #expect(state.showsPickedProgress)
        #expect(!state.showsFullBackupProgress)
        state.failExport("Disk full", isFullBackup: false)
        state.finishExport()
        #expect(state.pickedError == "Disk full")
        #expect(state.fullBackupError == nil)

        state.beginExport(isFullBackup: true)
        #expect(state.isExportingAll)
        #expect(state.showsFullBackupProgress)
        #expect(!state.showsPickedProgress)
        #expect(state.pickedError == "Disk full")
        state.failExport("Server unavailable", isFullBackup: true)
        state.finishExport()
        #expect(state.fullBackupError == "Server unavailable")
        #expect(state.pickedError == "Disk full")

        state.beginExport(isFullBackup: false)
        #expect(state.pickedError == nil)
        #expect(state.fullBackupError == "Server unavailable")
        state.finishExport()

        state.beginExport(isFullBackup: true)
        #expect(state.fullBackupError == nil)
        state.finishExport()
    }
}

@Suite("Restore account state")
struct RestoreAccountStateTests {
    @Test func loadFailureOffersRetryIgnoresCancelAnd401AndClearsOnRetry() {
        var state = RestoreAccountState()
        #expect(!state.canTryAgain)

        let result1 = state.beginLoad()
        #expect(result1)
        #expect(state.isLoading)
        let result2 = state.beginLoad()
        #expect(!result2)

        state.failLoad(.cancelled)
        #expect(!state.isLoading)
        #expect(state.loadError == nil)
        #expect(!state.canTryAgain)

        let result3 = state.beginLoad()
        #expect(result3)
        state.failLoad(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))
        #expect(!state.isLoading)
        #expect(state.loadError == nil)
        #expect(!state.canTryAgain)

        let result4 = state.beginLoad()
        #expect(result4)
        state.failLoad(.transport("Offline"))
        #expect(!state.isLoading)
        #expect(state.loadError == "Offline")
        #expect(state.canTryAgain)

        let result5 = state.beginLoad()
        #expect(result5)
        #expect(state.loadError == nil)
        #expect(!state.canTryAgain)

        state.finishLoad(email: "  a@b.example \n")
        #expect(!state.isLoading)
        #expect(state.email == "a@b.example")
        #expect(state.loadError == nil)
        #expect(!state.canTryAgain)
    }

    @Test func blankEmailDoesNotPopulateEmail() {
        var state = RestoreAccountState()
        let result6 = state.beginLoad()
        #expect(result6)
        state.finishLoad(email: "   ")
        #expect(state.email == nil)
        #expect(!state.isLoading)
    }
}

@Suite("Confirm identity state")
struct ConfirmIdentityStateTests {
    @Test func trimsInitialEmailAndRequiresLoadWhenNilOrBlank() {
        let nilState = ConfirmIdentityState(email: nil)
        #expect(nilState.needsEmailLoad)
        #expect(!nilState.canRequestCode)
        #expect(nilState.requestEmail == nil)

        let emptyState = ConfirmIdentityState(email: "")
        #expect(emptyState.needsEmailLoad)
        #expect(!emptyState.canRequestCode)
        #expect(emptyState.requestEmail == nil)

        let whitespaceState = ConfirmIdentityState(email: "  \n\t ")
        #expect(whitespaceState.needsEmailLoad)
        #expect(!whitespaceState.canRequestCode)
        #expect(whitespaceState.requestEmail == nil)

        let validState = ConfirmIdentityState(email: "  a@b.example  ")
        #expect(!validState.needsEmailLoad)
        #expect(validState.canRequestCode)
        #expect(validState.requestEmail == "a@b.example")
    }

    @Test func autoLoadsMissingEmailWithRetryAndNeverAllowsBlankRequest() {
        var state = ConfirmIdentityState(email: nil)
        let result7 = state.beginEmailLoad()
        #expect(result7)
        #expect(state.isLoadingEmail)
        #expect(!state.canRequestCode)
        #expect(state.requestEmail == nil)
        let result8 = state.beginEmailLoad()
        #expect(!result8)

        state.failEmailLoad(.cancelled)
        #expect(!state.isLoadingEmail)
        #expect(state.emailLoadError == nil)
        #expect(!state.canTryAgainEmail)
        #expect(state.requestEmail == nil)

        let result9 = state.beginEmailLoad()
        #expect(result9)
        state.failEmailLoad(.server(status: 503, code: "HTTP_503", message: "Service unavailable"))
        #expect(!state.isLoadingEmail)
        #expect(state.emailLoadError == "Service unavailable")
        #expect(state.canTryAgainEmail)
        #expect(!state.canRequestCode)
        #expect(state.requestEmail == nil)

        let result10 = state.beginEmailLoad()
        #expect(result10)
        #expect(state.emailLoadError == nil)
        #expect(!state.canTryAgainEmail)
        state.finishEmailLoad("  user@offroast.app ")
        #expect(!state.isLoadingEmail)
        #expect(state.email == "user@offroast.app")
        #expect(state.canRequestCode)
        #expect(state.requestEmail == "user@offroast.app")
        #expect(!state.needsEmailLoad)
        let result11 = state.beginEmailLoad()
        #expect(!result11)
    }

    @Test func blankLoadedEmailShowsErrorAndKeepsRequestDisabled() {
        var state = ConfirmIdentityState(email: "")
        let result12 = state.beginEmailLoad()
        #expect(result12)
        state.finishEmailLoad("   ")
        #expect(!state.isLoadingEmail)
        #expect(state.email == nil)
        #expect(state.emailLoadError != nil)
        #expect(state.canTryAgainEmail)
        #expect(!state.canRequestCode)
        #expect(state.requestEmail == nil)
    }
}
