import Foundation
import Observation

/// Serializes optimistic field mutations on the main actor, keeping confirmed server state
/// separate from optimistic display state and reverting only un-superseded fields on failure.
@Observable
final class OptimisticMutationCoordinator<State: Equatable & Sendable, Field: Hashable & Sendable> {
    private struct Entry {
        let sequence: Int
        let field: Field
        let applyOptimistic: (inout State) -> Void
        let perform: () async throws(APIError) -> State
        let onConfirmed: (State) -> Void
        let onError: (APIError) -> Void
        let postCommit: ((State) async -> Void)?
    }

    private(set) var confirmed: State?
    private(set) var value: State?
    private(set) var isRunning = false
    private(set) var latestCompletedSequence = 0

    @ObservationIgnored private var nextSequence = 0
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var active: Entry?
    @ObservationIgnored private var queue: [Entry] = []
    @ObservationIgnored private var drainTask: Task<Void, Never>?

    /// A fetch that starts while a save is pending may return what the save is replacing, so it never matches.
    var currentSequence: Int { hasPendingMutations ? -1 : nextSequence }
    var hasPendingMutations: Bool { active != nil || !queue.isEmpty }

    /// Seeds confirmed and display state when nothing has been loaded yet.
    func seedIfNeeded(_ state: State) {
        guard confirmed == nil else { return }
        confirmed = state
        recomputeDisplayed()
    }

    /// Updates confirmed server state from a fetch, ignoring stale responses that started before newer mutations.
    @discardableResult
    func receiveServerState(_ state: State, since baselineSequence: Int? = nil) -> Bool {
        if let baselineSequence, confirmed != nil, baselineSequence != nextSequence {
            return false
        }
        confirmed = state
        recomputeDisplayed()
        return !hasPendingMutations
    }

    /// Applies an optimistic field edit immediately and queues its server mutation to run serially.
    /// Queued (not yet in-flight) mutations for the same field are coalesced to the latest edit.
    func enqueue(
        field: Field,
        coalesceSameField: Bool = true,
        applyOptimistic: @escaping (inout State) -> Void,
        perform: @escaping () async throws(APIError) -> State,
        onConfirmed: @escaping (State) -> Void = { _ in },
        onError: @escaping (APIError) -> Void = { _ in },
        postCommit: ((State) async -> Void)? = nil
    ) {
        guard confirmed != nil else { return }
        nextSequence += 1
        let entry = Entry(
            sequence: nextSequence,
            field: field,
            applyOptimistic: applyOptimistic,
            perform: perform,
            onConfirmed: onConfirmed,
            onError: onError,
            postCommit: postCommit
        )
        if coalesceSameField {
            queue.removeAll { $0.field == field }
        }
        queue.append(entry)
        recomputeDisplayed()
        startDrainingIfNeeded()
    }

    /// Suspends until all currently queued mutations finish.
    func waitForIdle() async {
        while let task = drainTask {
            await task.value
        }
    }

    /// Clears all state and invalidates any in-flight mutation.
    func reset() {
        generation += 1
        active = nil
        queue.removeAll()
        isRunning = false
        drainTask?.cancel()
        drainTask = nil
        confirmed = nil
        value = nil
        latestCompletedSequence = 0
    }

    private func recomputeDisplayed() {
        guard var next = confirmed else {
            value = nil
            return
        }
        if let active {
            active.applyOptimistic(&next)
        }
        for entry in queue {
            entry.applyOptimistic(&next)
        }
        value = next
    }

    private func startDrainingIfNeeded() {
        guard drainTask == nil else { return }
        isRunning = true
        let generation = generation
        drainTask = Task { [weak self] in
            guard let self else { return }
            await self.drain(generation: generation)
        }
    }

    private func drain(generation: Int) async {
        defer {
            if self.generation == generation {
                self.active = nil
                self.isRunning = false
                self.drainTask = nil
            }
        }
        while self.generation == generation, !queue.isEmpty {
            let entry = queue.removeFirst()
            active = entry
            do throws(APIError) {
                let serverState = try await entry.perform()
                guard self.generation == generation else { return }
                active = nil
                if entry.sequence > latestCompletedSequence {
                    latestCompletedSequence = entry.sequence
                    confirmed = serverState
                    recomputeDisplayed()
                    entry.onConfirmed(serverState)
                } else {
                    recomputeDisplayed()
                }
                if let postCommit = entry.postCommit {
                    await postCommit(serverState)
                }
            } catch {
                guard self.generation == generation else { return }
                active = nil
                if error.isUnauthorized {
                    queue.removeAll()
                }
                recomputeDisplayed()
                if !error.isCancelled {
                    entry.onError(error)
                }
            }
        }
    }
}

/// Default action tag for `ActionRunner` when a view does not need to distinguish action kinds.
nonisolated enum ExclusiveAction: Equatable, Sendable {
    case run
}

/// Serializes exclusive mutations on the main actor by rejecting overlapping invocations while busy.
@Observable
final class ExclusiveActionRunner<Action: Equatable & Sendable> {
    private(set) var activeAction: Action?

    var isBusy: Bool { activeAction != nil }

    /// Starts an exclusive async operation if idle, marking the runner busy synchronously before spawning.
    @discardableResult
    func start(_ action: Action, operation: @escaping () async -> Void) -> Task<Bool, Never>? {
        guard !isBusy else { return nil }
        activeAction = action
        return Task { [weak self] in
            defer { self?.activeAction = nil }
            await operation()
            return true
        }
    }

    /// Runs an exclusive async operation if idle, returning `false` if another action is already active.
    @discardableResult
    func run(_ action: Action, operation: () async -> Void) async -> Bool {
        guard !isBusy else { return false }
        activeAction = action
        defer { activeAction = nil }
        await operation()
        return true
    }
}

typealias ActionRunner = ExclusiveActionRunner<ExclusiveAction>

extension ExclusiveActionRunner where Action == ExclusiveAction {
    @discardableResult
    func start(_ operation: @escaping () async -> Void) -> Task<Bool, Never>? {
        start(.run, operation: operation)
    }

    @discardableResult
    func run(_ operation: () async -> Void) async -> Bool {
        await run(.run, operation: operation)
    }
}
