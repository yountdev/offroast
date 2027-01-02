import SwiftUI

/// Email, signed-in devices and account deletion, as on the website's Account page.
struct AccountView: View {
    @Environment(SessionStore.self) private var session
    @State private var account: AccountDetails?
    @State private var loadError: String?
    @State private var error: String?
    @State private var notice: LocalizedStringResource?
    @State private var busyDevice: String?
    @State private var isSigningOutEverywhere = false
    @State private var isChangingEmail = false
    @State private var isDeleting = false
    @State private var isConfirmingSignOutEverywhere = false

    private var isBusy: Bool { busyDevice != nil || isSigningOutEverywhere }

    var body: some View {
        Form {
            Group {
                if let account {
                    profile(account)
                    devices(account)
                    Section {
                        Button("Delete Account", role: .destructive) { isDeleting = true }
                            .foregroundStyle(Color.danger)
                            .frame(maxWidth: .infinity)
                    } footer: {
                        SectionNote(
                            "Signs you out everywhere. After 7 days, your bags, photos and settings are deleted.")
                    }
                } else if let loadError {
                    Label(loadError, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(Color.inkMuted)
                    Button("Try Again") { Task { await load() } }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Account")
        .toolbarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $isChangingEmail) {
            if let account {
                ChangeEmailView(currentEmail: account.email) {
                    notice = "Email changed. Your other devices were signed out."
                    AccessibilityNotification.Announcement(String(localized: "Email changed")).post()
                    Task { await load() }
                }
            }
        }
        .sheet(isPresented: $isDeleting) {
            if let account {
                DeleteAccountView(account: account)
            }
        }
    }

    private func profile(_ account: AccountDetails) -> some View {
        Section {
            LabeledContent("Email") {
                Text(account.email)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
            Button("Change Email") {
                notice = nil
                isChangingEmail = true
            }
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if let notice {
                SectionNote(notice)
            }
        }
    }

    @ViewBuilder private func devices(_ account: AccountDetails) -> some View {
        Section(titled: "Signed-In Devices") {
            ForEach(account.sessions) { device in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(device.label ?? String(localized: "Unknown device"))
                        Group {
                            if device.current {
                                Text("This device")
                            } else {
                                Text("Last used \(account.formatted(device.lastUsedAt))")
                            }
                        }
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if busyDevice == device.id {
                        ProgressView()
                    } else if !device.current {
                        Button("Sign Out") { end(device) }
                            .buttonStyle(.borderless)
                            .brandFont(.subheadline)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(.rect)
                            .disabled(isBusy)
                            .accessibilityLabel("Sign out \(device.label ?? String(localized: "unknown device"))")
                    }
                }
            }
            if !account.activity.isEmpty {
                DisclosureGroup("Recent Activity") {
                    ForEach(Array(account.activity.enumerated()), id: \.offset) { _, event in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(event.title)
                            if let label = event.label {
                                Text(label)
                                    .brandFont(.footnote)
                                    .foregroundStyle(Color.inkMuted)
                            }
                            Text(account.formatted(event.at, time: .shortened))
                                .brandFont(.footnote, monospacedDigits: true)
                                .foregroundStyle(Color.inkMuted)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            Button("Sign Out Everywhere", role: .destructive) { isConfirmingSignOutEverywhere = true }
                .foregroundStyle(Color.danger)
                .disabled(isBusy)
                .confirmationDialog(
                    "Sign out all devices?", isPresented: $isConfirmingSignOutEverywhere, titleVisibility: .visible
                ) {
                    Button("Sign Out Everywhere", role: .destructive, action: signOutEverywhere)
                } message: {
                    Text("Signs out all browsers and devices, including this one.")
                }
        }
    }

    private func load() async {
        loadError = nil
        do throws(APIError) {
            account = try await session.client.accountDetails()
        } catch {
            if error.isCancelled { return }
            if account == nil {
                loadError = error.localizedDescription
            } else {
                self.error = error.localizedDescription
            }
            session.handle(error)
        }
    }

    private func end(_ device: AccountDetails.DeviceSession) {
        busyDevice = device.id
        perform { () async throws(APIError) in
            defer { busyDevice = nil }
            try await session.client.endDeviceSession(device.id)
            account?.sessions.removeAll { $0.id == device.id }
            AccessibilityNotification.Announcement(String(localized: "Signed out")).post()
        }
    }

    /// The API signs out one session at a time, so this one goes last.
    private func signOutEverywhere() {
        isSigningOutEverywhere = true
        perform { () async throws(APIError) in
            defer { isSigningOutEverywhere = false }
            try await Self.revokeOtherSessionsAndSignOut(
                using: session.client,
                updateAccount: { account = $0 },
                removeSession: { id in account?.sessions.removeAll { $0.id == id } },
                signOut: { await session.signOut() }
            )
        }
    }

    private func perform(undo: @escaping () -> Void = {}, _ work: @escaping () async throws(APIError) -> Void) {
        error = nil
        notice = nil
        Task {
            do throws(APIError) {
                try await work()
            } catch {
                undo()
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}

extension AccountView {
    nonisolated static let maxConcurrentRevocations = 4

    private nonisolated enum RevocationOutcome: Sendable {
        case revoked(String)
        case failed(APIError)
    }

    static func revokeOtherSessionsAndSignOut(
        using client: APIClient,
        updateAccount: (AccountDetails) -> Void,
        removeSession: (String) -> Void,
        signOut: () async -> Void
    ) async throws(APIError) {
        let details = try await client.accountDetails()
        updateAccount(details)
        let otherSessions = details.sessions.filter { !$0.current }
        var firstError: APIError?
        if !otherSessions.isEmpty {
            // `withThrowingTaskGroup` doesn't carry typed throws, so bridge back to `APIError`.
            do {
                try await withThrowingTaskGroup(of: RevocationOutcome.self) { group in
                    var nextIndex = 0
                    func enqueueNext() {
                        guard nextIndex < otherSessions.count else { return }
                        let deviceID = otherSessions[nextIndex].id
                        nextIndex += 1
                        group.addTask {
                            do throws(APIError) {
                                try await client.endDeviceSession(deviceID)
                                return .revoked(deviceID)
                            } catch {
                                if error.isUnauthorized { throw error }
                                return .failed(error)
                            }
                        }
                    }

                    let initialBatch = min(Self.maxConcurrentRevocations, otherSessions.count)
                    for _ in 0..<initialBatch {
                        enqueueNext()
                    }

                    while let outcome = try await group.next() {
                        switch outcome {
                        case .revoked(let id):
                            removeSession(id)
                        case .failed(let error):
                            if firstError == nil { firstError = error }
                        }
                        enqueueNext()
                    }
                }
            } catch let error as APIError {
                throw error
            } catch is CancellationError {
                throw .cancelled
            } catch {
                throw .transport(error.localizedDescription)
            }
        }
        if let firstError {
            do throws(APIError) {
                updateAccount(try await client.accountDetails())
            } catch {
                if error.isUnauthorized { throw error }
            }
            throw firstError
        }
        await signOut()
    }
}
