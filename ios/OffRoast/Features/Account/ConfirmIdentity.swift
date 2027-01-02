import Foundation
import OSLog
import SwiftUI

/// Runs actions the server only allows after a recent sign-in, asking for one when it's needed.
@Observable
final class RecentSignIn {
    fileprivate var isAsking = false
    @ObservationIgnored fileprivate var didConfirm = false
    @ObservationIgnored private var waiting: CheckedContinuation<Bool, Never>?

    /// Nil when the person backs out.
    func run<T>(_ work: () async throws(APIError) -> T) async throws(APIError) -> T? {
        do {
            return try await work()
        } catch {
            guard error.needsRecentSignIn else { throw error }
        }
        finish()
        didConfirm = false
        let confirmed = await withCheckedContinuation { continuation in
            waiting = continuation
            isAsking = true
        }
        guard confirmed else { return nil }
        return try await work()
    }

    /// After the sheet is gone, so the caller can present again.
    fileprivate func finish() {
        waiting?.resume(returning: didConfirm)
        waiting = nil
    }
}

extension View {
    /// Presents the sign-in sheet for `recent`. `email` is the account's own when already known.
    func confirmsRecentSignIn(_ recent: RecentSignIn, email: String?) -> some View {
        modifier(ConfirmIdentityPresenter(recent: recent, email: email))
    }
}

/// Email resolution and step-up request guard state for `ConfirmIdentityView`.
nonisolated struct ConfirmIdentityState: Equatable, Sendable {
    var email: String?
    var isLoadingEmail = false
    var emailLoadError: String?

    init(email: String?) {
        self.email = Self.normalizedEmail(email)
    }

    static func normalizedEmail(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    var needsEmailLoad: Bool { email == nil }
    var canRequestCode: Bool { email != nil && !isLoadingEmail }
    var canTryAgainEmail: Bool { email == nil && !isLoadingEmail && emailLoadError != nil }

    /// Email address ready for `session.requestCode(for:)`, or nil when unavailable.
    var requestEmail: String? { canRequestCode ? email : nil }

    mutating func beginEmailLoad() -> Bool {
        guard email == nil, !isLoadingEmail else { return false }
        isLoadingEmail = true
        emailLoadError = nil
        return true
    }

    mutating func finishEmailLoad(_ loadedEmail: String) {
        isLoadingEmail = false
        if let normalized = Self.normalizedEmail(loadedEmail) {
            email = normalized
            emailLoadError = nil
        } else {
            email = nil
            emailLoadError = String(localized: "Couldn't load your account email.")
        }
    }

    mutating func failEmailLoad(_ error: APIError) {
        isLoadingEmail = false
        if error.isCancelled { return }
        emailLoadError = error.localizedDescription
    }
}

private struct ConfirmIdentityPresenter: ViewModifier {
    @Bindable var recent: RecentSignIn
    let email: String?

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $recent.isAsking, onDismiss: recent.finish) {
                ConfirmIdentityView(email: email) {
                    recent.didConfirm = true
                    recent.isAsking = false
                }
            }
    }
}

private struct ConfirmIdentityView: View {
    let confirmed: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var emailState: ConfirmIdentityState
    @State private var request: String?
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
    @State private var status: LocalizedStringResource?
    @FocusState private var isTyping: Bool

    private var isBusy: Bool { isWorking || emailState.isLoadingEmail }

    init(email: String?, confirmed: @escaping () -> Void) {
        self.confirmed = confirmed
        _emailState = State(initialValue: ConfirmIdentityState(email: email))
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if let request, let resolvedEmail = emailState.email {
                        Section {
                            CodeField(code: $code)
                                .focused($isTyping)
                        } header: {
                            SectionTitle(Text("Code sent to \(resolvedEmail)"))
                        } footer: {
                            if let error {
                                SectionNote(error: error)
                            } else if let status {
                                SectionNote(status)
                            }
                        }
                        Section {
                            Button("Confirm") { verify(request) }
                                .disabled(code.isEmpty || isBusy)
                            Button("Send a New Code") { send(isResend: true) }
                                .disabled(isBusy || !emailState.canRequestCode)
                        }
                    } else {
                        Section {
                            Button("Email Me a Code") { send(isResend: false) }
                                .disabled(isBusy || !emailState.canRequestCode)
                            if emailState.canTryAgainEmail {
                                Button("Try Again") {
                                    Task { await loadEmailIfNeeded() }
                                }
                                .disabled(isBusy)
                            }
                        } header: {
                            Text("You last signed in more than 15 minutes ago.")
                                .brandFont(.subheadline)
                                .foregroundStyle(Color.inkMuted)
                                .textCase(nil)
                        } footer: {
                            if let displayError = error ?? emailState.emailLoadError {
                                SectionNote(error: displayError)
                            }
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Confirm It’s You")
            .toolbarTitleDisplayMode(.inline)
            .task { await loadEmailIfNeeded() }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .cancel) { dismiss() }
                }
                if isBusy {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func loadEmailIfNeeded() async {
        guard emailState.beginEmailLoad() else { return }
        do throws(APIError) {
            let details = try await session.client.accountDetails()
            emailState.finishEmailLoad(details.email)
        } catch {
            emailState.failEmailLoad(error)
            if error.isCancelled { return }
            Log.app.error(
                "Loading account email for step-up confirmation failed: \(error.localizedDescription, privacy: .private)"
            )
            AccessibilityNotification.Announcement(error.localizedDescription).post()
            session.handle(error)
        }
    }

    private func send(isResend: Bool) {
        guard let resolvedEmail = emailState.requestEmail else { return }
        perform {
            request = try await session.requestCode(for: resolvedEmail)
            code = ""
            status = isResend ? "Sent a new code." : nil
            isTyping = true
        }
    }

    private func verify(_ request: String) {
        perform {
            try await session.confirmIdentity(request: request, code: code)
            confirmed()
        }
    }

    private func perform(_ work: @escaping () async throws -> Void) {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do {
                try await work()
            } catch {
                // A wrong code answers 401 too, so this never signs out.
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
            }
        }
    }
}

/// An emailed code, in capitals.
struct CodeField: View {
    @Binding var code: String

    var body: some View {
        TextField("Code", text: $code)
            .textContentType(.oneTimeCode)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .monospaced()
            .onChange(of: code) { _, new in
                let cleaned = String(new.uppercased().filter { !$0.isWhitespace }.prefix(20))
                if cleaned != new { code = cleaned }
            }
    }
}
