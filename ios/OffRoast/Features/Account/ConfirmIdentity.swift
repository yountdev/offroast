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
    /// Presents the sign-in sheet for `recent`. `email` is the account's own.
    func confirmsRecentSignIn(_ recent: RecentSignIn, email: String) -> some View {
        modifier(ConfirmIdentityPresenter(recent: recent, email: email))
    }
}

private struct ConfirmIdentityPresenter: ViewModifier {
    @Bindable var recent: RecentSignIn
    let email: String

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
    let email: String
    let confirmed: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var request: String?
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
    @State private var status: LocalizedStringResource?
    @FocusState private var isTyping: Bool

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if let request {
                        Section {
                            CodeField(code: $code)
                                .focused($isTyping)
                        } header: {
                            SectionTitle(Text("Code sent to \(email)"))
                        } footer: {
                            if let error {
                                SectionNote(error: error)
                            } else if let status {
                                SectionNote(status)
                            }
                        }
                        Section {
                            Button("Confirm") { verify(request) }
                                .disabled(code.isEmpty || isWorking)
                            Button("Send a New Code") { send(isResend: true) }
                                .disabled(isWorking)
                        }
                    } else {
                        Section {
                            Button("Email Me a Code") { send(isResend: false) }
                                .disabled(isWorking)
                        } header: {
                            Text("You last signed in more than 15 minutes ago.")
                                .brandFont(.subheadline)
                                .foregroundStyle(Color.inkMuted)
                                .textCase(nil)
                        } footer: {
                            if let error { SectionNote(error: error) }
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Confirm It’s You")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .cancel) { dismiss() }
                }
                if isWorking {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func send(isResend: Bool) {
        perform { () async throws(APIError) in
            request = try await session.requestCode(for: email)
            code = ""
            status = isResend ? "Sent a new code." : nil
            isTyping = true
        }
    }

    private func verify(_ request: String) {
        perform { () async throws(APIError) in
            try await session.confirmIdentity(request: request, code: code)
            confirmed()
        }
    }

    private func perform(_ work: @escaping () async throws(APIError) -> Void) {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do throws(APIError) {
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
