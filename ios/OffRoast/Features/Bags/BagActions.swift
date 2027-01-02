import SwiftUI

/// Runs a bag action from anywhere below `.handlesBagActions()`.
struct BagActionHandler {
    var run: (BagAction, Bag) -> Void = { _, _ in }
    var undo: (BagStore.Change) -> Void = { _ in }

    func callAsFunction(_ action: BagAction, _ bag: Bag) {
        run(action, bag)
    }
}

extension EnvironmentValues {
    @Entry var bagAction = BagActionHandler()
}

/// One button per action, for swipe actions, context menus and menus.
struct BagActionButton: View {
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    let action: BagAction
    let bag: Bag
    /// In a swipe action the destructive role removes the row before Delete is confirmed, and the list then
    /// crashes removing it a second time. Swipes leave the role off and are tinted red instead.
    var isSwipe = false

    var body: some View {
        Button(role: action.isDestructive && !isSwipe ? .destructive : nil) {
            bagAction(action, bag)
        } label: {
            Label(action.title, systemImage: action.systemImage)
        }
        .disabled(store.pendingActions[bag.id] != nil)
        .accessibilityIdentifier("action-\(action.rawValue)")
    }
}

extension View {
    /// Performs bag actions, confirms deletes, reports errors and offers an undo.
    func handlesBagActions() -> some View {
        modifier(BagActionHandling())
    }
}

private struct BagActionHandling: ViewModifier {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var pendingDelete: Bag?
    @State private var error: APIError?
    @State private var performingBagIDs: Set<Bag.ID> = []
    @State private var undoingChangeIDs: Set<BagStore.Change.ID> = []

    func body(content: Content) -> some View {
        content
            .environment(
                \.bagAction,
                BagActionHandler(
                    run: { action, bag in
                        guard store.pendingActions[bag.id] == nil, !performingBagIDs.contains(bag.id) else { return }
                        if action == .delete {
                            pendingDelete = bag
                        } else {
                            perform(action, on: bag)
                        }
                    },
                    undo: undo
                )
            )
            // An alert, not an action sheet: a swipe or menu leaves nothing on screen for a sheet to point at.
            .alert(
                "Delete \(pendingDelete?.fullTitle(coffeeName: store.coffeeNameEnabled) ?? "")?",
                isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                presenting: pendingDelete
            ) { bag in
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) { perform(.delete, on: bag) }
            } message: { _ in
                Text("You can restore it from Recently Deleted in Settings for 30 days.")
            }
            .alert(
                "Couldn't Update the Bag",
                isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } }),
                presenting: error
            ) { _ in
                Button("OK", role: .cancel) {}
            } message: { error in
                Text(error.localizedDescription)
            }
            .sensoryFeedback(.success, trigger: store.lastChange?.id) { _, new in new != nil }
    }

    private func perform(_ action: BagAction, on bag: Bag) {
        guard store.pendingActions[bag.id] == nil, !performingBagIDs.contains(bag.id) else { return }
        performingBagIDs.insert(bag.id)
        let previousChangeID = store.lastChange?.id
        Task {
            defer { performingBagIDs.remove(bag.id) }
            do throws(APIError) {
                try await store.perform(action, on: bag, using: session.client)
                if let change = store.lastChange, change.id != previousChangeID {
                    AccessibilityNotification.Announcement(change.message(coffeeName: store.coffeeNameEnabled)).post()
                }
            } catch {
                self.error = error
                session.handle(error)
            }
        }
    }

    private func undo(_ change: BagStore.Change) {
        guard store.undoingChangeID == nil, !undoingChangeIDs.contains(change.id) else { return }
        undoingChangeIDs.insert(change.id)
        Task {
            defer { undoingChangeIDs.remove(change.id) }
            do throws(APIError) {
                try await store.undo(change, using: session.client)
            } catch {
                self.error = error
                session.handle(error)
            }
        }
    }
}

/// What the last action did, with an undo. Each screen puts it in its bottom bar, above its own controls.
struct UndoBannerSlot: View {
    @Environment(BagStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack {
            if let change = store.lastChange {
                UndoBanner(change: change)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: store.lastChange?.id)
    }
}

private struct UndoBanner: View {
    private struct DismissKey: Equatable {
        let changeID: BagStore.Change.ID
        let isUndoing: Bool
    }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    @Environment(\.accessibilityVoiceOverEnabled) private var isVoiceOverOn
    let change: BagStore.Change

    private var isUndoing: Bool { store.undoingChangeID == change.id }

    var body: some View {
        HStack(spacing: 12) {
            Text(change.message(coffeeName: store.coffeeNameEnabled))
                .brandFont(.subheadline)
                .lineLimit(2)
            Spacer(minLength: 0)
            if change.action.canUndo {
                Button {
                    bagAction.undo(change)
                } label: {
                    ZStack {
                        Text("Undo")
                            .bold()
                            .opacity(isUndoing ? 0 : 1)
                            .accessibilityHidden(isUndoing)
                        if isUndoing {
                            ProgressView()
                                .controlSize(.small)
                                .accessibilityLabel("Undoing")
                        }
                    }
                }
                .disabled(isUndoing)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal)
        // Floating controls keep the same gap from the tab bar or button below as from the screen edges.
        .padding(.bottom, 12)
        .task(id: DismissKey(changeID: change.id, isUndoing: isUndoing)) {
            guard !isUndoing else { return }
            // A cancelled sleep means this copy of the banner went away or an undo started, not that time ran out.
            guard (try? await Task.sleep(for: .seconds(isVoiceOverOn ? 12 : 5))) != nil else { return }
            guard store.undoingChangeID != change.id else { return }
            store.dismiss(change)
        }
    }
}
