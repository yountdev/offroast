import SwiftUI

/// App and account settings. The font is stored on the device; the rest are account settings shared with the website.
struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.brand

    @State private var settings: AccountSettings?
    @State private var account: Account?
    @State private var loadError: String?
    @State private var saveError: String?
    @State private var isConfirmingSignOut = false

    var body: some View {
        NavigationStack {
            Form {
                Group {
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

                    coffeeSection

                    Section("Account") {
                        if let account {
                            LabeledContent("Email", value: account.email)
                            LabeledContent("Time Zone", value: account.timeZone.replacing("_", with: " "))
                        }
                        Button("Sign Out", role: .destructive) { isConfirmingSignOut = true }
                            .confirmationDialog("Sign out of Off Roast?", isPresented: $isConfirmingSignOut, titleVisibility: .visible) {
                                Button("Sign Out", role: .destructive) {
                                    Task {
                                        await session.signOut()
                                        dismiss()
                                    }
                                }
                            }
                    }

                    Section {
                        Link("Help", destination: APIClient.configuredBaseURL.appending(path: "help"))
                        Link("Privacy", destination: APIClient.configuredBaseURL.appending(path: "privacy"))
                        LabeledContent("Version", value: Self.version)
                    } footer: {
                        Text("Restoring deleted bags, rest windows and lists are on the website for now.")
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) { dismiss() }
                }
            }
            .task { await load() }
        }
        // The sheet takes the face live, since it sits outside the root's environment once presented.
        .environment(\.typeface, typeface)
        .brandFont(.body)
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
        } header: {
            Text("Coffee")
        } footer: {
            if let saveError {
                Text(saveError).foregroundStyle(.red)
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
            } catch {
                settings = before
                saveError = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }

    private func load() async {
        loadError = nil
        do throws(APIError) {
            settings = try await session.client.settings()
            account = try? await session.client.account()
        } catch {
            loadError = error.localizedDescription
            session.handle(error)
        }
    }

    private static var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }
}
