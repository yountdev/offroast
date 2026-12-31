import SwiftUI

/// Deletes the account once its email has been typed out, as on the website.
struct DeleteAccountView: View {
    let account: AccountDetails
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var recent = RecentSignIn()
    @State private var typed = ""
    @State private var isWorking = false
    @State private var error: String?

    private var matches: Bool {
        typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == account.email.lowercased()
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        TextField("Email", text: $typed)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } header: {
                        SectionTitle(Text("Type \(account.email) to confirm"))
                    } footer: {
                        if let error {
                            SectionNote(error: error)
                        } else {
                            SectionNote(
                                "Signs you out everywhere and sends a confirmation email. After 7 days, your bags, photos and settings are deleted. Sign in before then to keep the account."
                            )
                        }
                    }
                    Section {
                        Button(role: .destructive, action: delete) {
                            Text("Delete My Account").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color.danger)
                        .controlSize(.large)
                        .disabled(!matches || isWorking)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Delete Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) { dismiss() }
                        .accessibilityLabel("Keep Account")
                        .disabled(isWorking)
                }
                if isWorking {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
        }
        .interactiveDismissDisabled(isWorking)
        .confirmsRecentSignIn(recent, email: account.email)
    }

    private func delete() {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do throws(APIError) {
                guard
                    let deletingAt = try await recent.run({ () async throws(APIError) in
                        try await session.client.deleteAccount(confirming: typed)
                    })
                else { return }
                session.accountDeleted(
                    on: AccountDetails.formatted(deletingAt, timeZone: account.timeZone, date: .long))
            } catch {
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}
