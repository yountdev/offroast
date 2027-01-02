import SwiftUI

/// When each roast level is ready, at its best and fading, as on the website's Rest page.
struct RestWindowsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    private nonisolated enum Action: Equatable, Sendable {
        case toggle
        case save
    }

    @State private var enabled = false
    @State private var draft = RestWindowsDraft()
    @State private var saved: RestConfig?
    @State private var errorMessage: String?
    @State private var savedMessage: String?
    @State private var saveSuccesses = 0
    @State private var runner = ExclusiveActionRunner<Action>()
    @State private var isConfirmingReset = false
    @State private var isConfirmingDiscard = false
    @State private var isConfirmingDisable = false
    @FocusState private var isTyping: Bool

    private var isChanged: Bool {
        draft.isChanged(from: saved, enabled: enabled)
    }

    private var isBusy: Bool { runner.isBusy }
    private var isSaving: Bool { runner.activeAction == .save }
    private var shouldGuardBack: Bool { isChanged || isSaving }

    private var validation: RestWindowsValidation {
        RestWindowsValidation.validate(draft: draft)
    }

    var body: some View {
        Form {
            Group {
                if let saved {
                    if let errorMessage {
                        Section {
                            SectionNote(error: errorMessage)
                        }
                    } else if let savedMessage {
                        Section {
                            Label(savedMessage, systemImage: "checkmark.circle.fill")
                                .brandFont(.footnote)
                                .foregroundStyle(Color.inkMuted)
                        }
                    }
                    Section {
                        Toggle("Use Rest Windows", isOn: Binding(get: { enabled }, set: setEnabled))
                            .disabled(isBusy)
                            .confirmationDialog(
                                "Discard your changes?", isPresented: $isConfirmingDisable, titleVisibility: .visible
                            ) {
                                Button("Discard and Turn Off", role: .destructive, action: discardAndDisable)
                                Button("Keep Editing", role: .cancel) {}
                            }
                    } footer: {
                        SectionNote(
                            "Rest windows are rough estimates, not a measure of your coffee. The only way to know when it's at its best is to taste it."
                        )
                    }
                    if enabled {
                        ForEach(RoastLevel.allCases) { level in
                            if draft.windows[level.rawValue] != nil {
                                Section {
                                    days("Ready", level, \.ready)
                                    days("Peak From", level, \.peakStart)
                                    days("Peak To", level, \.peakEnd)
                                } header: {
                                    SectionTitle(Text(level.title))
                                } footer: {
                                    if let error = validation.error(for: level) {
                                        SectionNote(error: error)
                                    }
                                }
                            }
                        }
                        Section {
                            LabeledContent("Earlier Start") {
                                LiveIntegerField("Percent", value: $draft.decafStart)
                                    .focused($isTyping)
                                    .multilineTextAlignment(.trailing)
                                    .disabled(isSaving)
                            }
                        } header: {
                            SectionTitle(title: "Decaf")
                        } footer: {
                            if let decafError = validation.decafError {
                                SectionNote(error: decafError)
                            } else {
                                SectionNote("Percent, from 0 to 90.")
                            }
                        }
                        if saved.windows != saved.defaults.windows || saved.decaf != saved.defaults.decaf {
                            Section {
                                Button("Reset to Defaults") {
                                    isTyping = false
                                    isConfirmingReset = true
                                }
                                .frame(maxWidth: .infinity)
                                .disabled(isBusy)
                                .confirmationDialog(
                                    "Reset rest windows to the defaults?", isPresented: $isConfirmingReset,
                                    titleVisibility: .visible
                                ) {
                                    Button("Reset", role: .destructive, action: reset)
                                }
                            }
                        }
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if saved == nil, errorMessage == nil {
                ProgressView()
            } else if saved == nil, let errorMessage {
                LoadErrorView("Couldn't Load Rest Windows", message: errorMessage) {
                    await load()
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Rest Windows")
        .toolbarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(shouldGuardBack)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { isTyping = false }
            }
            if shouldGuardBack {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        isTyping = false
                        if isChanged {
                            isConfirmingDiscard = true
                        } else {
                            dismiss()
                        }
                    } label: {
                        Label("Back", systemImage: "chevron.backward")
                    }
                    .disabled(isSaving)
                    .confirmationDialog(
                        "Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                    ) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
            }
            if isSaving {
                ToolbarItem(placement: .confirmationAction) {
                    ProgressView().accessibilityLabel("Saving")
                }
            } else if isChanged {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(isBusy)
                }
            }
        }
        .sensoryFeedback(.success, trigger: saveSuccesses)
        .onChange(of: isChanged) {
            if isChanged { savedMessage = nil }
        }
        .task(id: saveSuccesses) {
            guard saveSuccesses > 0, (try? await Task.sleep(for: .seconds(4))) != nil else { return }
            savedMessage = nil
        }
        .task { await load() }
    }

    private func days(
        _ title: LocalizedStringKey, _ level: RoastLevel, _ path: WritableKeyPath<RestWindowsDraft.Window, Int?>
    ) -> some View {
        LabeledContent(title) {
            LiveIntegerField(
                "Days",
                value: Binding(
                    get: { draft.windows[level.rawValue].flatMap { $0[keyPath: path] } },
                    set: { draft.windows[level.rawValue]?[keyPath: path] = $0 })
            )
            .focused($isTyping)
            .multilineTextAlignment(.trailing)
            .disabled(isSaving)
        }
    }

    private func load() async {
        errorMessage = nil
        do throws(APIError) {
            let config = try await session.client.restConfig()
            saved = config
            enabled = config.enabled
            store.setRestWindowsEnabled(config.enabled)
            draft = RestWindowsDraft(config: config)
        } catch {
            if error.isCancelled { return }
            errorMessage = error.localizedDescription
            if saved != nil {
                AccessibilityNotification.Announcement(error.localizedDescription).post()
            }
            session.handle(error)
        }
    }

    private func setEnabled(_ value: Bool) {
        guard !isBusy, value != enabled else { return }
        if !value, isChanged {
            isTyping = false
            isConfirmingDisable = true
            return
        }
        persistEnabled(value)
    }

    private func discardAndDisable() {
        guard !isBusy else { return }
        if let saved {
            draft = RestWindowsDraft(config: saved)
        }
        persistEnabled(false)
    }

    private func persistEnabled(_ value: Bool) {
        enabled = value
        errorMessage = nil
        savedMessage = nil
        runner.start(.toggle) {
            do throws(APIError) {
                try await session.client.setRestWindowsEnabled(value)
                saved?.enabled = value
                store.setRestWindowsEnabled(value)
            } catch {
                enabled = saved?.enabled ?? false
                reportError(error)
                return
            }
            await store.refreshAfterMutation(with: session)
        }
    }

    private func save() {
        isTyping = false
        guard !isBusy else { return }
        let result = validation
        guard result.isValid, let resolved = draft.resolved else {
            if let firstError = result.firstError {
                AccessibilityNotification.Announcement(firstError).post()
            }
            return
        }
        let message = String(localized: "Rest windows saved.")
        performSave(confirmation: message) { () async throws(APIError) in
            try await session.client.saveRestWindows(resolved.windows, decaf: resolved.decaf)
        }
    }

    private func reset() {
        isTyping = false
        guard !isBusy else { return }
        let message = String(localized: "Rest windows reset to defaults.")
        performSave(confirmation: message) { () async throws(APIError) in
            try await session.client.resetRestWindows()
        }
    }

    private func performSave(confirmation: String, _ work: @escaping () async throws(APIError) -> Void) {
        guard !isBusy else { return }
        errorMessage = nil
        savedMessage = nil
        runner.start(.save) {
            do throws(APIError) {
                try await work()
            } catch {
                reportError(error)
                return
            }
            // Saved either way, so a failed refresh doesn't hold back the reload and confirmation.
            await store.refreshAfterMutation(with: session)
            await load()
            if errorMessage == nil {
                savedMessage = confirmation
                saveSuccesses += 1
                AccessibilityNotification.Announcement(confirmation).post()
            }
        }
    }

    private func reportError(_ error: APIError) {
        errorMessage = error.localizedDescription
        AccessibilityNotification.Announcement(error.localizedDescription).post()
        session.handle(error)
    }
}
