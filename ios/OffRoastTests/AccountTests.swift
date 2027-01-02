import Foundation
import Synchronization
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

@Suite("Restore review reconciliation")
struct RestoreReviewReconciliationTests {
    private func makePreview(
        reviewed: String,
        newBags: [Int] = [],
        changedBags: [Int] = [],
        notes: [Int] = [],
        orders: [Int] = [],
        subscriptions: [Int] = [],
        settings: [(key: String, take: Bool)] = []
    ) -> RestorePreview {
        RestorePreview(
            plan: RestorePlan(
                bags: RestorePlan.Bags(
                    new: newBags.map { RestorePlanItem(id: $0, title: "Bag \($0)", detail: "") },
                    changed: changedBags.map {
                        RestorePlanChangedBag(id: $0, title: "Changed \($0)", detail: "", differences: [])
                    },
                    notes: notes.map { RestorePlanNoteItem(id: $0, title: "Notes \($0)", detail: "", notes: ["Note"]) },
                    same: 0
                ),
                orders: RestorePlan.Group(
                    new: orders.map { RestorePlanItem(id: $0, title: "Order \($0)", detail: "") },
                    same: 0
                ),
                subscriptions: RestorePlan.Group(
                    new: subscriptions.map { RestorePlanItem(id: $0, title: "Sub \($0)", detail: "") },
                    same: 0
                ),
                settings: settings.map {
                    RestorePlanSetting(key: $0.key, label: $0.key, yours: "A", backup: "B", take: $0.take)
                },
                lists: [],
                problems: []
            ),
            reviewed: reviewed
        )
    }

    @Test func preservesMatchingSelectionsDropsRemovedItemsAndDefaultsNewItems() {
        let initialPreview = makePreview(
            reviewed: "rev-1",
            newBags: [1, 2],
            changedBags: [10, 11],
            notes: [20, 21],
            orders: [30, 31],
            subscriptions: [40, 41],
            settings: [("currency", false), ("price_tracking", true), ("removed_setting", true)]
        )
        var previous = RestoreReviewState(preview: initialPreview)
        previous.skipBags = [1, 2]
        previous.updateBags = [10, 11]
        previous.skipNotes = [20, 21]
        previous.skipOrders = [30, 31]
        previous.skipSubscriptions = [40, 41]
        previous.settings["currency"] = true
        previous.settings["price_tracking"] = false
        previous.settings["removed_setting"] = false

        let refreshedPreview = makePreview(
            reviewed: "rev-2",
            newBags: [2, 3],
            changedBags: [11, 12],
            notes: [21, 22],
            orders: [31, 32],
            subscriptions: [41, 42],
            settings: [
                ("currency", false), ("price_tracking", true), ("new_default_on", true), ("new_default_off", false),
            ]
        )

        let reconciled = RestoreReviewState(preview: refreshedPreview, preserving: previous)

        #expect(reconciled.reviewed == "rev-2")
        #expect(reconciled.skipBags == [2])
        #expect(reconciled.chosenCount(for: .bags) == 1)
        #expect(reconciled.updateBags == [11])
        #expect(reconciled.updatingCount == 1)
        #expect(reconciled.skipNotes == [21])
        #expect(reconciled.chosenCount(for: .notes) == 1)
        #expect(reconciled.skipOrders == [31])
        #expect(reconciled.chosenCount(for: .orders) == 1)
        #expect(reconciled.skipSubscriptions == [41])
        #expect(reconciled.chosenCount(for: .subscriptions) == 1)
        #expect(
            reconciled.settings == [
                "currency": true,
                "price_tracking": false,
                "new_default_on": true,
                "new_default_off": false,
            ])
        #expect(reconciled.choices.skip.bags == [2])
        #expect(reconciled.choices.update == [11])
    }

    @Test func nilPreviousAppliesServerDefaults() {
        let preview = makePreview(
            reviewed: "rev-1",
            newBags: [1],
            changedBags: [10],
            settings: [("currency", false), ("price_tracking", true)]
        )
        let state = RestoreReviewState(preview: preview, preserving: nil)
        #expect(state.skipBags.isEmpty)
        #expect(state.updateBags.isEmpty)
        #expect(state.settings == ["currency": false, "price_tracking": true])
    }
}

@Suite("Restore backup state")
struct RestoreBackupStateTests {
    private let sampleBackup = Data(#"{"format":"offroast","version":1,"bags":[]}"#.utf8)

    private func samplePreview(
        reviewed: String = "rev-1",
        newBags: [Int] = [1, 2],
        changedBags: [Int] = [10],
        settings: [(key: String, take: Bool)] = [("currency", false)]
    ) -> RestorePreview {
        RestorePreview(
            plan: RestorePlan(
                bags: RestorePlan.Bags(
                    new: newBags.map { RestorePlanItem(id: $0, title: "Bag \($0)", detail: "") },
                    changed: changedBags.map {
                        RestorePlanChangedBag(id: $0, title: "Changed \($0)", detail: "", differences: [])
                    },
                    notes: [],
                    same: 0
                ),
                orders: RestorePlan.Group(new: [], same: 0),
                subscriptions: RestorePlan.Group(new: [], same: 0),
                settings: settings.map {
                    RestorePlanSetting(key: $0.key, label: $0.key, yours: "USD", backup: "EUR", take: $0.take)
                },
                lists: [],
                problems: []
            ),
            reviewed: reviewed
        )
    }

    private func sampleSummary() -> RestoreSummary {
        RestoreSummary(
            updated: 0,
            added: RestoreSummary.Added(
                bags: 1,
                roasters: 0,
                origins: 0,
                tags: 0,
                freezes: 0,
                notes: 0,
                orders: 0,
                subscriptions: 0,
                sellers: 0,
                settings: 0
            ),
            skipped: RestoreSummary.Skipped(
                bags: 0,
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
    }

    @Test func previewFailurePreservesBackupDataAndAllowsRetry() {
        var state = RestoreBackupState()
        #expect(!state.shouldGuardBack)
        #expect(!state.canRetryPreview)

        state.beginFileRead(fileName: "offroast-2027-01-01.json")
        state.storeValidatedBackup(sampleBackup)
        state.beginPreview(preservingReview: false)
        state.failPreview(.transport("Network lost"))

        #expect(!state.isReadingBackup)
        #expect(state.review == nil)
        #expect(state.backupData == sampleBackup)
        #expect(state.fileName == "offroast-2027-01-01.json")
        #expect(state.actionError == "Network lost")
        #expect(state.hasRetainedBackup)
        #expect(state.canRetryPreview)
        #expect(!state.shouldGuardBack)

        state.beginPreview(preservingReview: false)
        #expect(state.actionError == nil)
        #expect(!state.canRetryPreview)
        state.finishPreview(samplePreview())

        #expect(state.review != nil)
        #expect(state.actionError == nil)
        #expect(!state.canRetryPreview)
        #expect(state.shouldGuardBack)
    }

    @Test func staleReviewRefreshReconcilesSelectionsAndUpdatesBannerRevision() {
        var state = RestoreBackupState()
        state.finishAccountLoad(email: "a@b.example")
        state.beginFileRead(fileName: "backup.json")
        state.storeValidatedBackup(sampleBackup)
        state.finishPreview(samplePreview(reviewed: "rev-1", newBags: [1, 2], changedBags: [10]))

        state.review?.skipBags.insert(2)
        state.review?.updateBags.insert(10)
        state.review?.settings["currency"] = true

        let payload = state.beginMerge()
        #expect(payload != nil)
        #expect(state.isMerging)
        #expect(state.shouldGuardBack)

        state.beginPreview(preservingReview: true)
        state.finishPreview(
            samplePreview(
                reviewed: "rev-2",
                newBags: [2, 3],
                changedBags: [10, 11],
                settings: [("currency", false), ("price_tracking", true)]
            ),
            staleNotice: "Your account changed. Review the updated plan."
        )
        state.cancelMerge()

        #expect(!state.isMerging)
        #expect(state.shouldGuardBack)
        #expect(state.bannerNotice == "Your account changed. Review the updated plan.")
        #expect(state.bannerRevision == 1)
        #expect(state.review?.reviewed == "rev-2")
        #expect(state.review?.skipBags == [2])
        #expect(state.review?.updateBags == [10])
        #expect(state.review?.settings == ["currency": true, "price_tracking": true])

        state.failMerge(.server(status: 500, code: "SERVER_ERROR", message: "Merge failed"))
        #expect(state.bannerNotice == "Merge failed")
        #expect(state.bannerRevision == 2)
        #expect(state.review != nil)

        state.failMerge(.server(status: 500, code: "SERVER_ERROR", message: "Merge failed"))
        #expect(state.bannerRevision == 3)
    }

    @Test func missingEmailBlocksMergeAndAccountReloadRecovers() {
        var state = RestoreBackupState()
        state.beginFileRead(fileName: "backup.json")
        state.storeValidatedBackup(sampleBackup)
        state.finishPreview(samplePreview())

        #expect(!state.isMergeDisabled)
        let started = state.beginAccountLoad()
        #expect(started)
        #expect(state.isMergeDisabled)

        state.failAccountLoad(.transport("Offline"))
        #expect(state.canTryAgainAccount)
        #expect(state.isMergeDisabled)

        let blockedMessage = state.blockMergeForMissingEmail()
        #expect(blockedMessage == "Offline")
        #expect(state.bannerNotice == "Offline")
        #expect(state.bannerRevision == 1)
        #expect(!state.isMerging)

        let retryStarted = state.beginAccountLoad()
        #expect(retryStarted)
        state.finishAccountLoad(email: "a@b.example")
        #expect(state.email == "a@b.example")
        #expect(!state.canTryAgainAccount)
        #expect(state.bannerNotice == nil)
        #expect(!state.isMergeDisabled)
    }

    @Test func completionAndSignOutClearBackupDataAndGuards() {
        var state = RestoreBackupState()
        state.finishAccountLoad(email: "a@b.example")
        state.beginFileRead(fileName: "backup.json")
        state.storeValidatedBackup(sampleBackup)
        state.finishPreview(samplePreview())
        _ = state.beginMerge()

        let message = state.finishMerge(summary: sampleSummary())
        #expect(message.contains("1 bag"))
        #expect(state.completionMessage == message)
        #expect(state.backupData == nil)
        #expect(state.review == nil)
        #expect(state.fileName.isEmpty)
        #expect(!state.isMerging)
        #expect(!state.shouldGuardBack)
        #expect(state.email == "a@b.example")

        state.beginFileRead(fileName: "another.json")
        state.storeValidatedBackup(sampleBackup)
        state.finishPreview(samplePreview())
        state.resetForSignOut()

        #expect(state.email == nil)
        #expect(state.backupData == nil)
        #expect(state.review == nil)
        #expect(state.fileName.isEmpty)
        #expect(!state.shouldGuardBack)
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

@MainActor
@Suite("Sign Out Everywhere")
struct AccountSignOutEverywhereTests {
    private let base = URL(string: "https://api.test/")!

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "t", session: stub.session), stub)
    }

    private func accountJSON(sessions: [(id: String, current: Bool)]) -> String {
        let rows = sessions.map {
            #"{"id":"\#($0.id)","kind":"bearer","label":"Device \#($0.id)","last_used_at":"2026-12-14T16:03:26.074Z","current":\#($0.current ? "true" : "false")}"#
        }.joined(separator: ",")
        return
            #"{"email":"a@b.example","time_zone":"America/New_York","deleting_at":null,"sessions":[\#(rows)],"activity":[]}"#
    }

    @Test func midLoopFailureRemovesRevokedDevicesContinuesRemainingAndReloadsWithoutSigningOut() async {
        let initialJSON = accountJSON(sessions: [("cur", true), ("d1", false), ("d2", false), ("d3", false)])
        let reloadedJSON = accountJSON(sessions: [("cur", true), ("d2", false)])
        let accountCalls = Mutex(0)

        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/account"):
                let count = accountCalls.withLock { value -> Int in
                    value += 1
                    return value
                }
                return .json(count == 1 ? initialJSON : reloadedJSON)
            case ("DELETE", "/api/v1/account/sessions/d1"):
                return .empty(status: 204)
            case ("DELETE", "/api/v1/account/sessions/d2"):
                return .json(#"{"error":{"code":"SERVER_ERROR","message":"Device d2 failed"}}"#, status: 500)
            case ("DELETE", "/api/v1/account/sessions/d3"):
                return .empty(status: 204)
            default:
                Issue.record("Unexpected request: \(request.method ?? "") \(request.path)")
                return .empty(status: 404)
            }
        }

        var account: AccountDetails?
        var removedIDs: [String] = []
        var signedOut = false

        do throws(APIError) {
            try await AccountView.revokeOtherSessionsAndSignOut(
                using: client,
                updateAccount: { account = $0 },
                removeSession: { id in
                    removedIDs.append(id)
                    account?.sessions.removeAll { $0.id == id }
                },
                signOut: { signedOut = true }
            )
            Issue.record("Expected mid-loop failure to throw.")
        } catch {
            if case .server(500, "SERVER_ERROR", _) = error {
                // Expected first error.
            } else {
                Issue.record("Unexpected error: \(error)")
            }
        }

        #expect(Set(removedIDs) == ["d1", "d3"])
        #expect(removedIDs.count == 2)
        #expect(!signedOut)
        #expect(account?.sessions.map(\.id) == ["cur", "d2"])
        let requests = stub.requests.map { "\($0.method ?? "") \($0.path)" }
        #expect(requests.first == "GET /api/v1/account")
        #expect(requests.last == "GET /api/v1/account")
        #expect(
            Set(requests.dropFirst().dropLast()) == [
                "DELETE /api/v1/account/sessions/d1",
                "DELETE /api/v1/account/sessions/d2",
                "DELETE /api/v1/account/sessions/d3",
            ])
        #expect(requests.count == 5)
    }

    @Test func unauthorizedRevocationStopsImmediatelyAndPropagates() async {
        let initialJSON = accountJSON(sessions: [
            ("cur", true), ("d1", false), ("d2", false), ("d3", false), ("d4", false), ("d5", false),
        ])
        let holdGate = AsyncGate()
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/account"):
                return .json(initialJSON)
            case ("DELETE", "/api/v1/account/sessions/d1"):
                return .json(#"{"error":{"code":"UNAUTHORIZED","message":"Sign in again"}}"#, status: 401)
            case ("DELETE", "/api/v1/account/sessions/d2"),
                ("DELETE", "/api/v1/account/sessions/d3"),
                ("DELETE", "/api/v1/account/sessions/d4"):
                await holdGate.enterAndWait()
                return .empty(status: 204)
            default:
                Issue.record("Unexpected request after 401: \(request.method ?? "") \(request.path)")
                return .empty(status: 500)
            }
        }

        var account: AccountDetails?
        var signedOut = false

        do throws(APIError) {
            try await AccountView.revokeOtherSessionsAndSignOut(
                using: client,
                updateAccount: { account = $0 },
                removeSession: { id in account?.sessions.removeAll { $0.id == id } },
                signOut: { signedOut = true }
            )
            Issue.record("Expected unauthorized revocation to throw.")
        } catch {
            #expect(error.isUnauthorized)
        }
        await holdGate.release()

        #expect(!signedOut)
        let paths = stub.requests.map { "\($0.method ?? "") \($0.path)" }
        #expect(paths.first == "GET /api/v1/account")
        #expect(paths.contains("DELETE /api/v1/account/sessions/d1"))
        #expect(!paths.contains("DELETE /api/v1/account/sessions/d5"))
    }

    @Test func allRevocationsSucceedingSignsOutCurrentSession() async throws {
        let initialJSON = accountJSON(sessions: [("cur", true), ("d1", false), ("d2", false)])
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/account"):
                return .json(initialJSON)
            case ("DELETE", "/api/v1/account/sessions/d1"), ("DELETE", "/api/v1/account/sessions/d2"):
                return .empty(status: 204)
            default:
                return .empty(status: 404)
            }
        }

        var account: AccountDetails?
        var signedOut = false

        try await AccountView.revokeOtherSessionsAndSignOut(
            using: client,
            updateAccount: { account = $0 },
            removeSession: { id in account?.sessions.removeAll { $0.id == id } },
            signOut: { signedOut = true }
        )

        #expect(signedOut)
        #expect(account?.sessions.map(\.id) == ["cur"])
        let requests = stub.requests.map { "\($0.method ?? "") \($0.path)" }
        #expect(requests.first == "GET /api/v1/account")
        #expect(
            Set(requests.dropFirst()) == [
                "DELETE /api/v1/account/sessions/d1",
                "DELETE /api/v1/account/sessions/d2",
            ])
        #expect(requests.count == 3)
    }

    @Test func revokesOtherSessionsConcurrentlyWithBoundedCapBeforeSigningOut() async throws {
        let initialJSON = accountJSON(sessions: [
            ("cur", true),
            ("d1", false), ("d2", false), ("d3", false),
            ("d4", false), ("d5", false), ("d6", false),
        ])
        let firstBatchGate = AsyncGate()
        let concurrency = Mutex((inFlight: 0, peak: 0, entered: 0))
        let signedOut = Mutex(false)
        let sawSignOutDuringRevocation = Mutex(false)

        let (client, _) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/account"):
                return .json(initialJSON)
            case ("DELETE", _) where request.path.hasPrefix("/api/v1/account/sessions/"):
                if signedOut.withLock({ $0 }) {
                    sawSignOutDuringRevocation.withLock { $0 = true }
                }
                let enteredCount = concurrency.withLock { state -> Int in
                    state.inFlight += 1
                    if state.inFlight > state.peak { state.peak = state.inFlight }
                    state.entered += 1
                    return state.entered
                }
                if enteredCount == AccountView.maxConcurrentRevocations {
                    await firstBatchGate.release()
                } else if enteredCount < AccountView.maxConcurrentRevocations {
                    await firstBatchGate.enterAndWait()
                }
                concurrency.withLock { $0.inFlight -= 1 }
                return .empty(status: 204)
            default:
                Issue.record("Unexpected request: \(request.method ?? "") \(request.path)")
                return .empty(status: 404)
            }
        }

        var account: AccountDetails?
        var removedIDs: [String] = []

        try await AccountView.revokeOtherSessionsAndSignOut(
            using: client,
            updateAccount: { account = $0 },
            removeSession: { id in
                removedIDs.append(id)
                account?.sessions.removeAll { $0.id == id }
            },
            signOut: { signedOut.withLock { $0 = true } }
        )

        let stats = concurrency.withLock { $0 }
        #expect(stats.peak == AccountView.maxConcurrentRevocations)
        #expect(stats.inFlight == 0)
        #expect(signedOut.withLock { $0 })
        #expect(!sawSignOutDuringRevocation.withLock { $0 })
        #expect(Set(removedIDs) == ["d1", "d2", "d3", "d4", "d5", "d6"])
        #expect(account?.sessions.map(\.id) == ["cur"])
    }
}
