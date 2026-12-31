import SwiftUI

extension View {
    /// Says an account was just deleted, and offers to keep one that's signed in to during its grace period.
    func handlesAccountDeletion() -> some View { modifier(AccountDeletionState()) }
}

private struct AccountDeletionState: ViewModifier {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var closing: AccountDetails?

    func body(content: Content) -> some View {
        content
            .task(id: session.token) { await check() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active, closing != nil { Task { await check() } }
            }
            .fullScreenCover(
                isPresented: Binding(get: { closing != nil && session.isSignedIn }, set: { if !$0 { closing = nil } })
            ) {
                if let closing {
                    AccountClosingView(account: closing) {
                        self.closing = nil
                        Task { try? await store.sync(using: session.client) }
                    }
                }
            }
            .alert(
                "Account Set to Be Deleted",
                isPresented: Binding(
                    get: { session.deletionDate != nil }, set: { if !$0 { session.deletionDate = nil } })
            ) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(
                    "Your account and its contents will be deleted on \(session.deletionDate ?? ""). You’ve been signed out everywhere. Changed your mind? Sign in before that date and choose Keep my account."
                )
            }
    }

    private func check() async {
        guard session.isSignedIn else {
            closing = nil
            return
        }
        do throws(APIError) {
            let account = try await session.client.accountDetails()
            closing = account.deletingAt == nil ? nil : account
        } catch {
            session.handle(error)
        }
    }
}

private struct AccountClosingView: View {
    let account: AccountDetails
    let kept: () -> Void
    @Environment(SessionStore.self) private var session
    @State private var isWorking = false
    @State private var error: String?

    private var isOver: Bool {
        account.deletingAt.flatMap(AccountDetails.parse).map { $0 <= .now } ?? false
    }

    var body: some View {
        ContentUnavailableView {
            EmptyTitle(isOver ? "Your Account Is Being Deleted" : "Account Set to Be Deleted", systemImage: "trash")
        } description: {
            Group {
                if isOver {
                    Text("It can’t be kept anymore.")
                } else {
                    Text(
                        "Everything in it goes on \(account.formatted(account.deletingAt ?? "", date: .long)). Until then, you can still keep it."
                    )
                }
                if let error {
                    Text(error).foregroundStyle(Color.danger)
                }
            }
            .foregroundStyle(Color.inkMuted)
            .brandFont(.subheadline)
        } actions: {
            if !isOver {
                Button("Keep My Account", action: keep)
                    .buttonStyle(.borderedProminent)
                    .accentFillTint()
                    .disabled(isWorking)
            }
            Button("Sign Out") { Task { await session.signOut() } }
                .disabled(isWorking)
        }
        .canvasBackground()
    }

    private func keep() {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do throws(APIError) {
                try await session.client.keepAccount()
                kept()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
