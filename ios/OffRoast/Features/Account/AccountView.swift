import SwiftUI

/// Email, time zone, signed-in devices and account deletion, as on the website's Account page.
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
                        SectionNote("Signs you out everywhere. After 7 days, your bags, photos and settings are deleted.")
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
        .navigationBarTitleDisplayMode(.inline)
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
            NavigationLink {
                TimeZonePicker(current: account.timeZone, pick: setTimeZone)
            } label: {
                LabeledContent("Time Zone", value: ZoneName(account.timeZone).city)
            }
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if let notice {
                SectionNote(notice)
            } else {
                SectionNote("The time zone sets when a new day of rest starts.")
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
                .confirmationDialog("Sign out all devices?", isPresented: $isConfirmingSignOutEverywhere, titleVisibility: .visible) {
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
            if account == nil { loadError = error.localizedDescription } else { self.error = error.localizedDescription }
            session.handle(error)
        }
    }

    private func setTimeZone(_ identifier: String) {
        guard let before = account?.timeZone, before != identifier else { return }
        account?.timeZone = identifier
        perform(undo: { account?.timeZone = before }) { () async throws(APIError) in
            account?.timeZone = try await session.client.setTimeZone(identifier)
        }
    }

    private func end(_ device: AccountDetails.DeviceSession) {
        busyDevice = device.id
        perform(undo: {}) { () async throws(APIError) in
            defer { busyDevice = nil }
            try await session.client.endDeviceSession(device.id)
            account?.sessions.removeAll { $0.id == device.id }
            AccessibilityNotification.Announcement(String(localized: "Signed out")).post()
        }
    }

    /// The API signs out one session at a time, so this one goes last.
    private func signOutEverywhere() {
        isSigningOutEverywhere = true
        perform(undo: {}) { () async throws(APIError) in
            defer { isSigningOutEverywhere = false }
            let client = session.client
            for device in try await client.accountDetails().sessions where !device.current {
                try await client.endDeviceSession(device.id)
            }
            await session.signOut()
        }
    }

    private func perform(undo: @escaping () -> Void, _ work: @escaping () async throws(APIError) -> Void) {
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

/// "America/New_York" as a person would say it: the city, then its region and zone.
private struct ZoneName {
    let city: String
    let detail: String

    init(_ identifier: String) {
        let parts = identifier.replacing("_", with: " ").split(separator: "/").map(String.init)
        city = parts.last ?? identifier
        let zone = TimeZone(identifier: identifier)?.localizedName(for: .generic, locale: .current)
        detail = [parts.count > 1 ? parts.first : nil, zone].compactMap(\.self).joined(separator: ", ")
    }
}

private struct TimeZonePicker: View {
    let current: String
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    private var zones: [String] {
        let all = Set(TimeZone.knownTimeZoneIdentifiers).union([current]).sorted()
        guard !search.isEmpty else { return all }
        return all.filter {
            let name = ZoneName($0)
            return [$0.replacing("_", with: " "), name.city, name.detail].contains { $0.localizedStandardContains(search) }
        }
    }

    private func row(_ zone: String) -> some View {
        Button {
            pick(zone)
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(ZoneName(zone).city)
                        .foregroundStyle(Color.primary)
                    Text(ZoneName(zone).detail)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if zone == current {
                    Image(systemName: "checkmark")
                        .accessibilityHidden(true)
                }
            }
        }
        .accessibilityAddTraits(zone == current ? .isSelected : [])
    }

    var body: some View {
        List {
            Group {
                // The list is long, so the choice in use leads it.
                if search.isEmpty {
                    Section(titled: "Current") { row(current) }
                }
                Section {
                    ForEach(zones, id: \.self, content: row)
                }
            }
            .warmRows()
        }
        .warmBackground()
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always))
        .navigationTitle("Time Zone")
        .navigationBarTitleDisplayMode(.inline)
    }
}
