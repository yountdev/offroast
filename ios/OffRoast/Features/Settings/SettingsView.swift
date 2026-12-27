import SwiftUI

/// App and account settings, laid out like the iPhone's Settings: a short list that leads to each area.
struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @State private var account: Account?
    @State private var isConfirmingSignOut = false

    var body: some View {
        Form {
            Group {
                Section {
                    NavigationLink {
                        AppearanceSettingsView()
                    } label: {
                        SettingsLabel("Appearance", systemImage: "paintbrush.fill", color: .indigo)
                    }
                    NavigationLink {
                        CoffeeSettingsView()
                    } label: {
                        SettingsLabel("Coffee", systemImage: "cup.and.saucer.fill", color: .brandFill)
                    }
                    NavigationLink {
                        RecentlyDeletedView()
                    } label: {
                        SettingsLabel("Recently Deleted", systemImage: "trash.fill", color: .gray)
                    }
                }

                if let account {
                    Section("Account") {
                        LabeledContent("Email", value: account.email)
                        LabeledContent("Time Zone", value: account.timeZone.replacing("_", with: " "))
                    }
                }

                Section {
                    Link(destination: APIClient.configuredBaseURL.appending(path: "help")) {
                        SettingsLabel("Help", systemImage: "questionmark", color: .blue)
                    }
                    .tint(.primary)
                    Link(destination: APIClient.configuredBaseURL.appending(path: "privacy")) {
                        SettingsLabel("Privacy", systemImage: "hand.raised.fill", color: .gray)
                    }
                    .tint(.primary)
                } footer: {
                    Text("Rest window lengths and lists are on the website for now.")
                }

                Section {
                    Button("Sign Out", role: .destructive) { isConfirmingSignOut = true }
                        .frame(maxWidth: .infinity)
                        .confirmationDialog("Sign out of Off Roast?", isPresented: $isConfirmingSignOut, titleVisibility: .visible) {
                            Button("Sign Out", role: .destructive) {
                                Task { await session.signOut() }
                            }
                        }
                } footer: {
                    Text("Off Roast \(Self.version)")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 8)
                }
            }
            .warmRows()
        }
        .warmBackground()
        .navigationTitle("Settings")
        .task { account = try? await session.client.account() }
    }

    private static var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }
}


/// Theme, accent color and font. These stay on this iPhone.
private struct AppearanceSettingsView: View {
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.brand
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.system
    @AppStorage(Appearance.pureBlackKey) private var pureBlack = false
    @AppStorage(AccentChoice.storageKey) private var accent = AccentChoice.brand

    var body: some View {
        Form {
            Group {
                Section {
                    Picker("Theme", selection: $appearance) {
                        ForEach(Appearance.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                    Toggle("Pure Black", isOn: $pureBlack)
                        .disabled(appearance == .light)
                } header: {
                    Text("Theme")
                } footer: {
                    Text("Pure Black uses true black behind dark mode instead of warm charcoal.")
                }

                Section {
                    AccentPicker(selection: $accent)
                        .padding(.vertical, 4)
                } header: {
                    Text("Accent Color")
                } footer: {
                    Text(accent.title)
                }

                Section {
                    Picker("Font", selection: $typeface) {
                        ForEach(Typeface.allCases) { face in
                            Text(face.title)
                                .environment(\.typeface, face)
                                .brandFont(.body)
                                .tag(face)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                } header: {
                    Text("Font")
                } footer: {
                    Text("Schibsted Grotesk is the Off Roast typeface. System uses your iPhone's font.")
                }
            }
            .warmRows()
        }
        .warmBackground()
        .navigationTitle("Appearance")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Account settings shared with the website.
private struct CoffeeSettingsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var settings: AccountSettings?
    @State private var restEnabled: Bool?
    @State private var loadError: String?
    @State private var saveError: String?

    var body: some View {
        Form {
            Group { coffeeSection }
                .warmRows()
        }
        .warmBackground()
        .navigationTitle("Coffee")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    @ViewBuilder private var coffeeSection: some View {
        Section {
            if let settings {
                Stepper(value: binding(\.weeklyGrams, step: \.weeklyGrams), in: AccountSettings.weeklyGramsRange, step: 10) {
                    LabeledContent("Grams per Week") {
                        Text("\(settings.weeklyGrams, format: .number) g")
                            .monospacedDigit()
                    }
                }
                if let restEnabled {
                    Toggle(isOn: Binding(get: { restEnabled }, set: setRestWindows)) {
                        Text("Rest Windows")
                        Text("Shows when each bag is ready and at its peak.")
                    }
                }
                Toggle(isOn: binding(\.upNextEnabled, step: \.upNextEnabled)) {
                    Text("Up Next")
                    Text("Suggests the next bag to open.")
                }
                Toggle(isOn: binding(\.showRoastLevel, step: \.showRoastLevel)) {
                    Text("Roast Level")
                    Text("Shows UL to D on bags.")
                }
                Toggle(isOn: binding(\.coffeeNameEnabled, step: \.coffeeNameEnabled)) {
                    Text("Coffee Name")
                    Text("Turn off to identify bags by origin, process and variety.")
                }
            } else if let loadError {
                Label(loadError, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.secondary)
                Button("Try Again") { Task { await load() } }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity)
            }
        } footer: {
            if let saveError {
                Text(saveError).foregroundStyle(Color.danger)
            } else {
                Text("Shared with the website.")
            }
        }
    }

    /// A binding that shows the change right away and saves it, putting the old value back if saving fails.
    private func binding<Value: Equatable & Sendable>(
        _ keyPath: WritableKeyPath<AccountSettings, Value>,
        step changeKeyPath: WritableKeyPath<AccountSettingsChange, Value?>
    ) -> Binding<Value> {
        Binding {
            settings![keyPath: keyPath]
        } set: { value in
            guard let before = settings, before[keyPath: keyPath] != value else { return }
            settings?[keyPath: keyPath] = value
            var change = AccountSettingsChange()
            change[keyPath: changeKeyPath] = value
            save(change, revertingTo: before)
        }
    }

    private func save(_ change: AccountSettingsChange, revertingTo before: AccountSettings) {
        saveError = nil
        Task {
            do throws(APIError) {
                let saved = try await session.client.updateSettings(change)
                // A stepper can send several changes in a row; keep what's on screen if it moved on.
                if settings == nil { settings = saved }
                store.settingsChanged(saved)
            } catch {
                settings = before
                saveError = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }

    private func setRestWindows(_ enabled: Bool) {
        let before = restEnabled
        restEnabled = enabled
        saveError = nil
        Task {
            do throws(APIError) {
                try await session.client.setRestWindowsEnabled(enabled)
                try? await store.refresh(using: session.client)
            } catch {
                restEnabled = before
                saveError = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }

    private func load() async {
        loadError = nil
        restEnabled = try? await session.client.restWindowsEnabled()
        do throws(APIError) {
            settings = try await session.client.settings()
        } catch {
            loadError = error.localizedDescription
            session.handle(error)
        }
    }

}

/// A Settings row with a symbol on a colored tile, like the iPhone's Settings.
private struct SettingsLabel: View {
    let title: LocalizedStringKey
    let systemImage: String
    let color: Color
    @ScaledMetric(relativeTo: .body) private var tile = 29.0

    init(_ title: LocalizedStringKey, systemImage: String, color: Color) {
        self.title = title
        self.systemImage = systemImage
        self.color = color
    }

    var body: some View {
        Label {
            Text(title).foregroundStyle(.primary)
        } icon: {
            Image(systemName: systemImage)
                .font(.system(size: tile * 0.55, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: tile, height: tile)
                .background(color, in: .rect(cornerRadius: tile * 0.24))
        }
    }
}

/// Swatches for the accent color, like the system's own accent pickers.
private struct AccentPicker: View {
    @Binding var selection: AccentChoice

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 44, maximum: 52), spacing: 4)], alignment: .leading, spacing: 8) {
            ForEach(AccentChoice.allCases) { choice in
                Button {
                    selection = choice
                } label: {
                    Circle()
                        .fill(choice.fill)
                        .frame(width: 30, height: 30)
                        .padding(4)
                        .overlay {
                            Circle().strokeBorder(choice == selection ? choice.fill : .clear, lineWidth: 2)
                        }
                        .overlay {
                            if choice == selection {
                                Image(systemName: "checkmark")
                                    .font(.caption.bold())
                                    .foregroundStyle(choice.onFill)
                            }
                        }
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(choice.title))
                .accessibilityAddTraits(choice == selection ? .isSelected : [])
            }
        }
    }
}
