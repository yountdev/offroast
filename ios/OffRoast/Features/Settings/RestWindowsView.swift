import SwiftUI

/// When each roast level is ready, at its best and fading, as on the website's Rest page.
struct RestWindowsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    @State private var enabled = false
    @State private var windows: [String: RestConfig.Window] = [:]
    @State private var decaf = RestConfig.Decaf(start: 0)
    @State private var saved: RestConfig?
    @State private var errorMessage: String?
    @State private var isConfirmingReset = false
    @FocusState private var isTyping: Bool

    private var isChanged: Bool {
        guard let saved else { return false }
        return windows != saved.windows || decaf != saved.decaf
    }

    var body: some View {
        Form {
            Group {
                if let saved {
                    Section {
                        Toggle("Use Rest Windows", isOn: Binding(get: { enabled }, set: setEnabled))
                    } footer: {
                        SectionNote(
                            "Rest windows are rough estimates, not a measure of your coffee. The only way to know when it's at its best is to taste it."
                        )
                    }
                    if enabled {
                        ForEach(RoastLevel.allCases) { level in
                            if windows[level.rawValue] != nil {
                                Section {
                                    days("Ready", level, \.ready)
                                    days("Peak From", level, \.peakStart)
                                    days("Peak To", level, \.peakEnd)
                                } header: {
                                    SectionTitle(Text(level.title))
                                }
                            }
                        }
                        Section {
                            LabeledContent("Earlier Start") {
                                TextField("Percent", value: $decaf.start, format: .number)
                                    .keyboardType(.numberPad)
                                    .focused($isTyping)
                                    .multilineTextAlignment(.trailing)
                            }
                        } header: {
                            SectionTitle(title: "Decaf")
                        } footer: {
                            SectionNote("Percent, from 0 to 90.")
                        }
                        if saved.windows != saved.defaults.windows || saved.decaf != saved.defaults.decaf {
                            Section {
                                Button("Reset to Defaults") {
                                    isTyping = false
                                    isConfirmingReset = true
                                }
                                .frame(maxWidth: .infinity)
                                .confirmationDialog(
                                    "Reset rest windows to the defaults?", isPresented: $isConfirmingReset,
                                    titleVisibility: .visible
                                ) {
                                    Button("Reset", role: .destructive, action: reset)
                                }
                            }
                        }
                    }
                } else if errorMessage == nil {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    Button("Try Again") { Task { await load() } }
                }
                if let errorMessage {
                    Section { SectionNote(error: errorMessage) }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Rest Windows")
        .toolbarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { isTyping = false }
            }
            if isChanged {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        isTyping = false
                        perform { try await session.client.saveRestWindows(windows, decaf: decaf) }
                    }
                }
            }
        }
        .task { await load() }
    }

    private func days(_ title: LocalizedStringKey, _ level: RoastLevel, _ path: WritableKeyPath<RestConfig.Window, Int>)
        -> some View
    {
        LabeledContent(title) {
            TextField(
                "Days",
                value: Binding(
                    get: { windows[level.rawValue]?[keyPath: path] ?? 0 },
                    set: { windows[level.rawValue]?[keyPath: path] = $0 }),
                format: .number
            )
            .keyboardType(.numberPad)
            .focused($isTyping)
            .multilineTextAlignment(.trailing)
        }
    }

    private func load() async {
        errorMessage = nil
        do throws(APIError) {
            let config = try await session.client.restConfig()
            saved = config
            enabled = config.enabled
            windows = config.windows
            decaf = config.decaf
        } catch {
            if error.isCancelled { return }
            errorMessage = error.localizedDescription
            session.handle(error)
        }
    }

    private func setEnabled(_ value: Bool) {
        enabled = value
        perform(reload: false) { try await session.client.setRestWindowsEnabled(value) }
    }

    private func reset() {
        perform { try await session.client.resetRestWindows() }
    }

    private func perform(reload: Bool = true, _ work: @escaping () async throws -> Void) {
        errorMessage = nil
        Task {
            do {
                try await work()
                try? await store.refresh(using: session.client)
                if reload { await load() }
            } catch {
                if !reload { enabled.toggle() }
                errorMessage = error.localizedDescription
                if let error = error as? APIError { session.handle(error) }
            }
        }
    }
}
