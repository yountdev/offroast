import SwiftUI

/// Moves the account to a new address: the address first, then the code sent there.
struct ChangeEmailView: View {
    let currentEmail: String
    let changed: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var recent = RecentSignIn()
    @State private var address = ""
    @State private var code = ""
    @State private var isEnteringCode = false
    @State private var isWorking = false
    @State private var error: String?
    @State private var status: LocalizedStringResource?
    @State private var isConfirmingDiscard = false
    @FocusState private var isTyping: Bool

    private var trimmed: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if isEnteringCode {
                        Section {
                            CodeField(code: $code)
                                .focused($isTyping)
                        } header: {
                            SectionTitle(Text("Code sent to \(trimmed)"))
                        } footer: {
                            if let error {
                                SectionNote(error: error)
                            } else if let status {
                                SectionNote(status)
                            } else {
                                SectionNote("It expires in 10 minutes. Check spam if it isn’t there.")
                            }
                        }
                        Section {
                            Button("Change Email", action: confirm)
                                .disabled(code.isEmpty || isWorking)
                            Button("Send a New Code") { send(isResend: true) }
                                .disabled(isWorking)
                            Button("Use Another Address") {
                                isEnteringCode = false
                                code = ""
                                error = nil
                            }
                            .disabled(isWorking)
                        }
                    } else {
                        Section {
                            TextField("New Email", text: $address)
                                .textContentType(.emailAddress)
                                .keyboardType(.emailAddress)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .focused($isTyping)
                        } footer: {
                            if let error {
                                SectionNote(error: error)
                            } else {
                                SectionNote("We’ll send a code there. Changing it signs out your other devices.")
                            }
                        }
                        Section {
                            Button {
                                send(isResend: false)
                            } label: {
                                Text("Send Code").frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.large)
                            .disabled(!trimmed.contains("@") || isWorking)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets())
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Change Email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .cancel) {
                        if isEnteringCode || !trimmed.isEmpty { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .confirmationDialog(
                        isEnteringCode ? "Discard this verification code?" : "Discard unsaved changes?",
                        isPresented: $isConfirmingDiscard,
                        titleVisibility: .visible
                    ) {
                        Button("Discard", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                if isWorking {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
            .onAppear { isTyping = true }
        }
        .interactiveDismissDisabled(isEnteringCode || !trimmed.isEmpty)
        .confirmsRecentSignIn(recent, email: currentEmail)
    }

    private func send(isResend: Bool) {
        perform { () async throws(APIError) in
            guard
                try await recent.run({ () async throws(APIError) in
                    try await session.client.requestEmailChange(to: trimmed)
                }) != nil
            else { return }
            code = ""
            status = isResend ? "Sent a new code." : nil
            isEnteringCode = true
            isTyping = true
        }
    }

    private func confirm() {
        perform { () async throws(APIError) in
            try await session.client.confirmEmailChange(code: code)
            changed()
            dismiss()
        }
    }

    private func perform(_ work: @escaping () async throws(APIError) -> Void) {
        isWorking = true
        error = nil
        status = nil
        Task {
            defer { isWorking = false }
            do throws(APIError) {
                try await work()
            } catch {
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}
