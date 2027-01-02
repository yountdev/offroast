import Foundation
import SwiftData
import Testing

@testable import OffRoast

@MainActor
@Suite("MutationCoordinator", .serialized)
struct MutationCoordinatorTests {
    private nonisolated enum AccountField: Hashable, Sendable {
        case weeklyGrams
        case showRoastLevel
        case upNextEnabled
    }

    private nonisolated enum PriceField: Hashable, Sendable {
        case priceTracking
        case currency
    }

    private nonisolated enum RestAction: Equatable, Sendable {
        case toggle
        case save
    }

    private final class Recorder<Value> {
        var values: [Value] = []
    }

    private let container: ModelContainer

    init() throws {
        container = try ModelContainer(
            for: CachedBag.self,
            CachedNote.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
    }

    private func makeBagStore() throws -> BagStore {
        let defaults = try #require(UserDefaults(suiteName: "MutationCoordinatorTests-\(UUID())"))
        return BagStore(container: container, defaults: defaults, persistsCursor: false)
    }

    private func makeSettings(
        weeklyGrams: Int = 250,
        upNextEnabled: Bool = true,
        showRoastLevel: Bool = false,
        coffeeNameEnabled: Bool = true,
        priceTracking: Bool? = false,
        currency: String? = "USD"
    ) -> AccountSettings {
        AccountSettings(
            weeklyGrams: weeklyGrams,
            upNextEnabled: upNextEnabled,
            showRoastLevel: showRoastLevel,
            coffeeNameEnabled: coffeeNameEnabled,
            priceTracking: priceTracking,
            currency: currency
        )
    }

    @Test func accountSettingsRapidEditsRunSeriallyAndCoalesceSameField() async throws {
        let store = try makeBagStore()
        let initial = makeSettings(weeklyGrams: 250)
        let coordinator = OptimisticMutationCoordinator<AccountSettings, AccountField>()
        coordinator.receiveServerState(initial)

        let firstGate = AsyncGate()
        let sent = Recorder<Int>()
        let confirmedToStore = Recorder<Int>()

        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 260 },
            perform: { () async throws(APIError) in
                sent.values.append(260)
                await firstGate.enterAndWait()
                return self.makeSettings(weeklyGrams: 260)
            },
            onConfirmed: { saved in
                confirmedToStore.values.append(saved.weeklyGrams)
                store.settingsChanged(saved)
            }
        )

        await firstGate.waitUntilEntered()
        #expect(coordinator.value?.weeklyGrams == 260)
        #expect(coordinator.confirmed?.weeklyGrams == 250)

        // Rapid taps while 260 is in flight: 270 is coalesced by 280.
        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 270 },
            perform: { () async throws(APIError) in
                sent.values.append(270)
                return self.makeSettings(weeklyGrams: 270)
            },
            onConfirmed: { saved in
                confirmedToStore.values.append(saved.weeklyGrams)
                store.settingsChanged(saved)
            }
        )
        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 280 },
            perform: { () async throws(APIError) in
                sent.values.append(280)
                return self.makeSettings(weeklyGrams: 280)
            },
            onConfirmed: { saved in
                confirmedToStore.values.append(saved.weeklyGrams)
                store.settingsChanged(saved)
            }
        )

        #expect(coordinator.value?.weeklyGrams == 280)
        #expect(sent.values == [260])

        await firstGate.release()
        await coordinator.waitForIdle()

        #expect(sent.values == [260, 280])
        #expect(confirmedToStore.values == [260, 280])
        #expect(coordinator.confirmed?.weeklyGrams == 280)
        #expect(coordinator.value?.weeklyGrams == 280)
        #expect(!coordinator.isRunning)
    }

    @Test func accountSettingsEarlierFailureRevertsOnlyUnsupersededField() async {
        let initial = makeSettings(upNextEnabled: true, showRoastLevel: false)
        let coordinator = OptimisticMutationCoordinator<AccountSettings, AccountField>()
        coordinator.receiveServerState(initial)

        let firstGate = AsyncGate()
        let errors = Recorder<APIError>()
        let confirmed = Recorder<AccountSettings>()

        coordinator.enqueue(
            field: .showRoastLevel,
            applyOptimistic: { $0.showRoastLevel = true },
            perform: { () async throws(APIError) in
                await firstGate.enterAndWait()
                throw .server(status: 500, code: "INTERNAL", message: "Save failed.")
            },
            onConfirmed: { confirmed.values.append($0) },
            onError: { errors.values.append($0) }
        )

        await firstGate.waitUntilEntered()

        coordinator.enqueue(
            field: .upNextEnabled,
            applyOptimistic: { $0.upNextEnabled = false },
            perform: { () async throws(APIError) in
                self.makeSettings(upNextEnabled: false, showRoastLevel: false)
            },
            onConfirmed: { confirmed.values.append($0) },
            onError: { errors.values.append($0) }
        )

        #expect(coordinator.value?.showRoastLevel == true)
        #expect(coordinator.value?.upNextEnabled == false)

        await firstGate.release()
        await coordinator.waitForIdle()

        #expect(errors.values.count == 1)
        #expect(coordinator.confirmed?.showRoastLevel == false)
        #expect(coordinator.confirmed?.upNextEnabled == false)
        #expect(coordinator.value?.showRoastLevel == false)
        #expect(coordinator.value?.upNextEnabled == false)
        #expect(confirmed.values.last?.upNextEnabled == false)
    }

    @Test func accountSettingsEarlierSameFieldFailurePreservesNewerPendingEdit() async {
        let initial = makeSettings(weeklyGrams: 250)
        let coordinator = OptimisticMutationCoordinator<AccountSettings, AccountField>()
        coordinator.receiveServerState(initial)

        let firstGate = AsyncGate()
        let secondGate = AsyncGate()
        let observedDisplayOnFirstError = Recorder<Int?>()

        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 260 },
            perform: { () async throws(APIError) in
                await firstGate.enterAndWait()
                throw .transport("offline")
            },
            onError: { _ in
                observedDisplayOnFirstError.values.append(coordinator.value?.weeklyGrams)
            }
        )

        await firstGate.waitUntilEntered()

        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 270 },
            perform: { () async throws(APIError) in
                await secondGate.enterAndWait()
                return self.makeSettings(weeklyGrams: 270)
            }
        )

        await firstGate.release()
        await secondGate.waitUntilEntered()

        // First failure must not clobber the newer pending 270 value.
        #expect(observedDisplayOnFirstError.values == [270])
        #expect(coordinator.value?.weeklyGrams == 270)
        #expect(coordinator.confirmed?.weeklyGrams == 250)

        await secondGate.release()
        await coordinator.waitForIdle()

        #expect(coordinator.confirmed?.weeklyGrams == 270)
        #expect(coordinator.value?.weeklyGrams == 270)
    }

    @Test func pricesMutationsSerializeCurrencyAndTrackingAndIgnoreStaleLoad() async throws {
        let store = try makeBagStore()
        let initial = makeSettings(priceTracking: false, currency: "USD")
        let coordinator = OptimisticMutationCoordinator<AccountSettings, PriceField>()
        coordinator.receiveServerState(initial)

        let baselineBeforeEdits = coordinator.currentSequence
        let gate = AsyncGate()
        let executionOrder = Recorder<String>()
        let postCommits = Recorder<String>()

        coordinator.enqueue(
            field: .priceTracking,
            applyOptimistic: { $0.priceTracking = true },
            perform: { () async throws(APIError) in
                executionOrder.values.append("tracking:true")
                await gate.enterAndWait()
                return self.makeSettings(priceTracking: true, currency: "USD")
            },
            onConfirmed: { store.settingsChanged($0) },
            postCommit: { saved in
                postCommits.values.append("tracking:\(saved.priceTracking == true)")
            }
        )

        await gate.waitUntilEntered()
        let baselineWhilePending = coordinator.currentSequence

        coordinator.enqueue(
            field: .currency,
            applyOptimistic: { $0.currency = "EUR" },
            perform: { () async throws(APIError) in
                executionOrder.values.append("currency:EUR")
                return self.makeSettings(priceTracking: true, currency: "EUR")
            },
            onConfirmed: { store.settingsChanged($0) },
            postCommit: { saved in
                postCommits.values.append("currency:\(saved.currency ?? "")")
            }
        )

        // A stale GET /settings that started before these edits must be ignored.
        let appliedStale = coordinator.receiveServerState(
            makeSettings(priceTracking: false, currency: "USD"),
            since: baselineBeforeEdits
        )
        #expect(!appliedStale)
        #expect(coordinator.value?.priceTracking == true)
        #expect(coordinator.value?.currency == "EUR")

        await gate.release()
        await coordinator.waitForIdle()

        let appliedLate = coordinator.receiveServerState(initial, since: baselineWhilePending)
        #expect(!appliedLate)
        #expect(executionOrder.values == ["tracking:true", "currency:EUR"])
        #expect(postCommits.values == ["tracking:true", "currency:EUR"])
        #expect(coordinator.confirmed?.priceTracking == true)
        #expect(coordinator.confirmed?.currency == "EUR")
        #expect(store.currency == "EUR")
    }

    @Test func pricesFailedCurrencyRevertsOnlyCurrencyWhileTrackingStaysConfirmed() async {
        let initial = makeSettings(priceTracking: false, currency: "USD")
        let coordinator = OptimisticMutationCoordinator<AccountSettings, PriceField>()
        coordinator.receiveServerState(initial)

        coordinator.enqueue(
            field: .priceTracking,
            applyOptimistic: { $0.priceTracking = true },
            perform: { () async throws(APIError) in
                self.makeSettings(priceTracking: true, currency: "USD")
            }
        )
        coordinator.enqueue(
            field: .currency,
            applyOptimistic: { $0.currency = "JPY" },
            perform: { () async throws(APIError) in
                throw .server(status: 500, code: "INTERNAL", message: "Currency update failed.")
            }
        )

        await coordinator.waitForIdle()

        #expect(coordinator.confirmed?.priceTracking == true)
        #expect(coordinator.confirmed?.currency == "USD")
        #expect(coordinator.value?.priceTracking == true)
        #expect(coordinator.value?.currency == "USD")
    }

    @Test func unauthorizedErrorClearsQueuedMutationsAndReportsError() async {
        let initial = makeSettings(weeklyGrams: 250, upNextEnabled: true)
        let coordinator = OptimisticMutationCoordinator<AccountSettings, AccountField>()
        coordinator.receiveServerState(initial)

        let gate = AsyncGate()
        let secondRan = Recorder<Bool>()
        let errors = Recorder<APIError>()

        coordinator.enqueue(
            field: .weeklyGrams,
            applyOptimistic: { $0.weeklyGrams = 300 },
            perform: { () async throws(APIError) in
                await gate.enterAndWait()
                throw .server(status: 401, code: "UNAUTHORIZED", message: "Sign in again.")
            },
            onError: { errors.values.append($0) }
        )

        await gate.waitUntilEntered()

        coordinator.enqueue(
            field: .upNextEnabled,
            applyOptimistic: { $0.upNextEnabled = false },
            perform: { () async throws(APIError) in
                secondRan.values.append(true)
                return self.makeSettings(weeklyGrams: 250, upNextEnabled: false)
            }
        )

        await gate.release()
        await coordinator.waitForIdle()

        #expect(secondRan.values.isEmpty)
        #expect(errors.values.first?.isUnauthorized == true)
        #expect(coordinator.value == initial)
    }

    @Test func exclusiveActionRunnerBlocksOverlappingInvocationsUntilFinished() async throws {
        // Tagged runner (RestWindowsView: Save, Reset, Toggle)
        let restRunner = ExclusiveActionRunner<RestAction>()
        let saveGate = AsyncGate()
        let runs = Recorder<String>()

        let firstTask = try #require(
            restRunner.start(.save) {
                runs.values.append("save")
                await saveGate.enterAndWait()
            }
        )
        await saveGate.waitUntilEntered()
        #expect(restRunner.isBusy)
        #expect(restRunner.activeAction == .save)

        // Overlapping reset or toggle is rejected synchronously while busy.
        let blockedReset = restRunner.start(.save) { runs.values.append("reset") }
        let blockedToggle = await restRunner.run(.toggle) { runs.values.append("toggle") }
        #expect(blockedReset == nil)
        #expect(!blockedToggle)
        #expect(runs.values == ["save"])

        await saveGate.release()
        _ = await firstTask.value
        #expect(!restRunner.isBusy)
        #expect(restRunner.activeAction == nil)

        // Subsequent invocation runs once idle.
        let ranAfterIdle = await restRunner.run(.toggle) { runs.values.append("toggle-after") }
        #expect(ranAfterIdle)
        #expect(runs.values == ["save", "toggle-after"])

        // Default ActionRunner (Undo Merge, Delete Order, Remove Subscription)
        let actionRunner = ActionRunner()
        let actionGate = AsyncGate()
        let actionRuns = Recorder<String>()

        let deleteTask = try #require(
            actionRunner.start {
                actionRuns.values.append("delete-1")
                await actionGate.enterAndWait()
            }
        )
        #expect(actionRunner.isBusy)
        #expect(actionRunner.start { actionRuns.values.append("delete-2") } == nil)
        let blockedDelete = await actionRunner.run { actionRuns.values.append("delete-3") }
        #expect(!blockedDelete)

        await actionGate.release()
        _ = await deleteTask.value
        #expect(!actionRunner.isBusy)
        #expect(actionRuns.values == ["delete-1"])

        let undoRan = await actionRunner.run { actionRuns.values.append("undo") }
        #expect(undoRan)
        #expect(actionRuns.values == ["delete-1", "undo"])
    }

    @Test func typedDeleteAndRemoveRunnersTrackActiveActionBlockConcurrentActionsAndReset() async throws {
        nonisolated enum DeleteAction: Equatable, Sendable {
            case update
            case delete
        }

        let runner = ExclusiveActionRunner<DeleteAction>()
        let gate = AsyncGate()
        let runs = Recorder<String>()

        let deleteTask = try #require(
            runner.start(.delete) {
                runs.values.append("delete")
                await gate.enterAndWait()
            }
        )
        await gate.waitUntilEntered()
        #expect(runner.isBusy)
        #expect(runner.activeAction == .delete)

        // Concurrent duplicate deletes and sibling edits are rejected while delete is in flight.
        #expect(runner.start(.delete) { runs.values.append("duplicate-delete") } == nil)
        #expect(runner.start(.update) { runs.values.append("sibling-update") } == nil)
        #expect(runs.values == ["delete"])

        await gate.release()
        _ = await deleteTask.value
        #expect(!runner.isBusy)
        #expect(runner.activeAction == nil)

        // After completion (or failure), controls re-enable and subsequent actions run normally.
        let retryRan = await runner.run(.delete) { runs.values.append("retry-delete") }
        #expect(retryRan)
        #expect(!runner.isBusy)
        #expect(runs.values == ["delete", "retry-delete"])
    }
}
