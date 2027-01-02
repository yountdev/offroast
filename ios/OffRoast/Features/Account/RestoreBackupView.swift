import Foundation
import OSLog
import SwiftUI
import UniformTypeIdentifiers

/// Imports, previews, and merges an Off Roast JSON backup file.
struct RestoreBackupView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var recent = RecentSignIn()
    @State private var account = RestoreAccountState()
    @State private var isPickingFile = false
    @State private var isReadingBackup = false
    @State private var isMerging = false
    @State private var fileName = ""
    @State private var backupData: Data?
    @State private var review: RestoreReviewState?
    @State private var completionMessage: String?
    @State private var error: String?

    private var isWorking: Bool { isReadingBackup || isMerging }

    var body: some View {
        Form {
            Group {
                if let completionMessage {
                    completionSections(completionMessage)
                } else if review != nil {
                    reviewSections
                } else {
                    pickerSection
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Restore Backup")
        .toolbarTitleDisplayMode(.inline)
        .task { await loadAccount() }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.json]) { result in
            handleFileSelection(result)
        }
        .confirmsRecentSignIn(recent, email: account.email)
    }

    @ViewBuilder
    private var pickerSection: some View {
        Section {
            Button {
                isPickingFile = true
            } label: {
                HStack {
                    Text(isReadingBackup ? "Reading Backup…" : "Choose JSON File")
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if isReadingBackup { ProgressView() }
                }
            }
            .disabled(isWorking)
            if account.canTryAgain {
                Button("Try Again") {
                    Task { await loadAccount() }
                }
                .disabled(account.isLoading)
            }
        } header: {
            SectionTitle(title: "Backup File")
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if let accountError = account.loadError {
                SectionNote(error: accountError)
            } else {
                SectionNote(
                    "Full or partial exports up to 5 MB. You review every change before anything is saved. Bag photos aren’t in the file."
                )
            }
        }
    }

    @ViewBuilder
    private func completionSections(_ message: String) -> some View {
        Section {
            Label {
                Text(message)
                    .brandFont(.body)
            } icon: {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(.green)
            }
            .padding(.vertical, 4)
        } header: {
            SectionTitle(title: "Backup Restored")
        }

        Section {
            Button("Restore Another Backup") {
                resetSelection()
                isPickingFile = true
            }
            Button("Done") { dismiss() }
        }
    }

    @ViewBuilder
    private var reviewSections: some View {
        if let state = review {
            summarySection(state)

            if !state.plan.bags.changed.isEmpty {
                changedBagsSection(state)
            }

            if state.hasAdditions {
                additionsSection(state)
            }

            if !state.plan.settings.isEmpty {
                settingsSection(state)
            }

            if !state.plan.lists.isEmpty || state.sameSummary != nil {
                listsAndSameSection(state)
            }

            actionSection(state)
        }
    }

    private func summarySection(_ state: RestoreReviewState) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                if !fileName.isEmpty {
                    Text(fileName)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                Text(state.summaryText)
                    .brandFont(.headline)
                if !state.nothingNew {
                    Text(
                        state.updatingCount > 0
                            ? "Updating a bag overwrites its tasting notes and freeze history with the backup’s."
                            : (state.totalSelected > 0 || state.listsOnly)
                                ? "No bag or note is deleted."
                                : "Choose what to take from the backup."
                    )
                    .brandFont(.subheadline)
                    .foregroundStyle(state.updatingCount > 0 ? Color.primary : Color.inkMuted)
                }
            }
            .padding(.vertical, 2)

            ForEach(Array(state.plan.problems.enumerated()), id: \.offset) { _, problem in
                VStack(alignment: .leading, spacing: 2) {
                    Text(problem.title)
                        .brandFont(.subheadline, weight: .semibold)
                    Text(problem.reason)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
            }
        } header: {
            SectionTitle(title: "Review Changes")
        }
    }

    private func changedBagsSection(_ state: RestoreReviewState) -> some View {
        Section {
            if state.plan.bags.changed.count > 1 {
                HStack(spacing: 16) {
                    Button("Keep All Mine") { review?.setAllChangedBags(useBackup: false) }
                        .disabled(isWorking)
                    Spacer()
                    Button("Use Backup for All") { review?.setAllChangedBags(useBackup: true) }
                        .disabled(isWorking)
                }
                .buttonStyle(.borderless)
                .brandFont(.subheadline)
            }

            ForEach(state.plan.bags.changed) { bag in
                changedBagRow(bag, useBackup: bagUpdateBinding(bag.id))
            }
        } header: {
            SectionTitle(Text("Different from Yours"), count: state.plan.bags.changed.count)
        }
    }

    private func changedBagRow(_ bag: RestorePlanChangedBag, useBackup: Binding<Bool>) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(bag.title)
                    .brandFont(.headline)
                if !bag.detail.isEmpty {
                    Text(bag.detail)
                        .brandFont(.subheadline)
                        .foregroundStyle(Color.inkMuted)
                }
            }

            Picker("Version of \(bag.title)", selection: useBackup) {
                Text("Keep Mine").tag(false)
                Text("Use Backup").tag(true)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .disabled(isWorking)

            VStack(alignment: .leading, spacing: 6) {
                ForEach(bag.differences, id: \.label) { diff in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(diff.label)
                            .brandFont(.caption, weight: .semibold)
                            .foregroundStyle(Color.inkMuted)
                        Text("Yours: \(diff.yours)")
                            .brandFont(.footnote, weight: useBackup.wrappedValue ? .regular : .semibold)
                            .foregroundStyle(useBackup.wrappedValue ? Color.inkMuted : Color.primary)
                        Text("Backup: \(diff.backup)")
                            .brandFont(.footnote, weight: useBackup.wrappedValue ? .semibold : .regular)
                            .foregroundStyle(useBackup.wrappedValue ? Color.primary : Color.inkMuted)
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func additionsSection(_ state: RestoreReviewState) -> some View {
        Section(titled: "Will Be Added") {
            if !state.plan.bags.new.isEmpty {
                additionGroup(state: state, kind: .bags, items: state.plan.bags.new)
            }
            if !state.plan.bags.notes.isEmpty {
                noteAdditionGroup(state: state, items: state.plan.bags.notes)
            }
            if !state.plan.orders.new.isEmpty {
                additionGroup(state: state, kind: .orders, items: state.plan.orders.new)
            }
            if !state.plan.subscriptions.new.isEmpty {
                additionGroup(state: state, kind: .subscriptions, items: state.plan.subscriptions.new)
            }
        }
    }

    private func additionGroup(
        state: RestoreReviewState,
        kind: RestoreReviewState.AdditionKind,
        items: [RestorePlanItem]
    ) -> some View {
        let chosen = state.chosenCount(for: kind)
        let total = items.count
        return DisclosureGroup {
            if total > 1 {
                HStack {
                    Button(chosen == total ? "Skip All" : "Include All") {
                        review?.setAll(kind, included: chosen != total)
                    }
                    .buttonStyle(.borderless)
                    .brandFont(.subheadline)
                    .disabled(isWorking)
                    Spacer()
                }
            }
            ForEach(items) { item in
                Toggle(isOn: includeBinding(kind: kind, id: item.id)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title)
                            .brandFont(.body)
                        if !item.detail.isEmpty {
                            Text(item.detail)
                                .brandFont(.footnote)
                                .foregroundStyle(Color.inkMuted)
                        }
                    }
                }
                .disabled(isWorking)
            }
        } label: {
            LabeledContent(kind.title) {
                Text(chosen == total ? "\(total)" : "\(chosen) of \(total)")
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }

    private func noteAdditionGroup(state: RestoreReviewState, items: [RestorePlanNoteItem]) -> some View {
        let chosen = state.chosenCount(for: .notes)
        let total = items.count
        return DisclosureGroup {
            if total > 1 {
                HStack {
                    Button(chosen == total ? "Skip All" : "Include All") {
                        review?.setAll(.notes, included: chosen != total)
                    }
                    .buttonStyle(.borderless)
                    .brandFont(.subheadline)
                    .disabled(isWorking)
                    Spacer()
                }
            }
            ForEach(items) { item in
                Toggle(isOn: includeBinding(kind: .notes, id: item.id)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title)
                            .brandFont(.body)
                        if !item.detail.isEmpty {
                            Text(item.detail)
                                .brandFont(.footnote)
                                .foregroundStyle(Color.inkMuted)
                        }
                        ForEach(Array(item.notes.enumerated()), id: \.offset) { _, note in
                            Text(note)
                                .brandFont(.footnote)
                                .foregroundStyle(Color.primary)
                        }
                    }
                }
                .disabled(isWorking)
            }
        } label: {
            LabeledContent(RestoreReviewState.AdditionKind.notes.title) {
                Text(chosen == total ? "\(total)" : "\(chosen) of \(total)")
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }

    private func settingsSection(_ state: RestoreReviewState) -> some View {
        Section {
            if state.plan.settings.count > 1 {
                HStack(spacing: 16) {
                    Button("Keep All Mine") { review?.setAllSettings(useBackup: false) }
                        .disabled(isWorking)
                    Spacer()
                    Button("Use Backup for All") { review?.setAllSettings(useBackup: true) }
                        .disabled(isWorking)
                }
                .buttonStyle(.borderless)
                .brandFont(.subheadline)
            }

            ForEach(state.plan.settings) { setting in
                let binding = settingBinding(setting.key)
                VStack(alignment: .leading, spacing: 8) {
                    Text(setting.label)
                        .brandFont(.headline)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Yours: \(setting.yours)")
                            .brandFont(.footnote, weight: binding.wrappedValue ? .regular : .semibold)
                            .foregroundStyle(binding.wrappedValue ? Color.inkMuted : Color.primary)
                        Text("Backup: \(setting.backup)")
                            .brandFont(.footnote, weight: binding.wrappedValue ? .semibold : .regular)
                            .foregroundStyle(binding.wrappedValue ? Color.primary : Color.inkMuted)
                    }
                    Picker(setting.label, selection: binding) {
                        Text("Keep Mine").tag(false)
                        Text("Use Backup").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .disabled(isWorking)
                }
                .padding(.vertical, 4)
            }
        } header: {
            SectionTitle(title: "Settings")
        } footer: {
            SectionNote("\(state.settingsSummary)")
        }
    }

    private func listsAndSameSection(_ state: RestoreReviewState) -> some View {
        Section {
            ForEach(state.plan.lists) { list in
                VStack(alignment: .leading, spacing: 2) {
                    Text("New \(list.label.lowercased())\(listCaveat(for: list, in: state))")
                        .brandFont(.footnote, weight: .semibold)
                    Text(list.names.joined(separator: ", "))
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
            }
            if let same = state.sameSummary {
                Text("Already the same, so left alone: \(same).")
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }

    private func listCaveat(for list: RestorePlanList, in state: RestoreReviewState) -> String {
        guard state.isTiedToItems(list) else { return "" }
        return list.label == "Sellers" ? ", if their orders or subscriptions are added" : ", if their bags are added"
    }

    private func actionSection(_ state: RestoreReviewState) -> some View {
        Section {
            if !state.nothingNew {
                Button {
                    merge()
                } label: {
                    HStack {
                        Text(mergeButtonTitle(state))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if isMerging { ProgressView() }
                    }
                }
                .disabled(isWorking || !state.canMerge)
            }
            if account.canTryAgain {
                Button("Try Again") {
                    Task { await loadAccount() }
                }
                .disabled(account.isLoading || isWorking)
            }
            Button("Choose a Different File") {
                resetSelection()
                isPickingFile = true
            }
            .disabled(isWorking)
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if let accountError = account.loadError {
                SectionNote(error: accountError)
            }
        }
    }

    private func mergeButtonTitle(_ state: RestoreReviewState) -> String {
        if isMerging { return "Merging…" }
        if state.totalSelected > 0 {
            return "Merge \(BackupRestore.plural(state.totalSelected, "Change"))"
        }
        return "Merge"
    }

    private func bagUpdateBinding(_ id: Int) -> Binding<Bool> {
        Binding {
            review?.updateBags.contains(id) ?? false
        } set: { useBackup in
            if useBackup {
                review?.updateBags.insert(id)
            } else {
                review?.updateBags.remove(id)
            }
        }
    }

    private func settingBinding(_ key: String) -> Binding<Bool> {
        Binding {
            review?.settings[key] ?? false
        } set: { useBackup in
            review?.settings[key] = useBackup
        }
    }

    private func includeBinding(kind: RestoreReviewState.AdditionKind, id: Int) -> Binding<Bool> {
        Binding {
            guard let review else { return true }
            switch kind {
            case .bags: return !review.skipBags.contains(id)
            case .notes: return !review.skipNotes.contains(id)
            case .orders: return !review.skipOrders.contains(id)
            case .subscriptions: return !review.skipSubscriptions.contains(id)
            }
        } set: { included in
            switch kind {
            case .bags:
                if included { review?.skipBags.remove(id) } else { review?.skipBags.insert(id) }
            case .notes:
                if included { review?.skipNotes.remove(id) } else { review?.skipNotes.insert(id) }
            case .orders:
                if included { review?.skipOrders.remove(id) } else { review?.skipOrders.insert(id) }
            case .subscriptions:
                if included { review?.skipSubscriptions.remove(id) } else { review?.skipSubscriptions.insert(id) }
            }
        }
    }

    private func resetSelection() {
        fileName = ""
        backupData = nil
        review = nil
        completionMessage = nil
        error = nil
    }

    private func loadAccount() async {
        guard account.beginLoad() else { return }
        do throws(APIError) {
            let details = try await session.client.accountDetails()
            account.finishLoad(email: details.email)
        } catch {
            account.failLoad(error)
            if error.isCancelled { return }
            Log.app.error(
                "Loading account for restore failed: \(error.localizedDescription, privacy: .private)"
            )
            session.handle(error)
        }
    }

    private func handleFileSelection(_ result: Result<URL, any Error>) {
        error = nil
        completionMessage = nil
        review = nil
        backupData = nil

        switch result {
        case .failure(let pickError):
            let nsError = pickError as NSError
            if nsError.domain == NSCocoaErrorDomain, nsError.code == NSUserCancelledError {
                return
            }
            error = pickError.localizedDescription
            AccessibilityNotification.Announcement(pickError.localizedDescription).post()
        case .success(let url):
            fileName = url.lastPathComponent
            isReadingBackup = true
            let generation = store.generation
            Task {
                do {
                    let validated = try await Self.readFileOffMain(url)
                    guard generation == store.generation, session.isSignedIn else {
                        isReadingBackup = false
                        return
                    }
                    backupData = validated
                    await loadPreview(data: validated, staleNotice: nil)
                } catch {
                    isReadingBackup = false
                    self.error = error.localizedDescription
                    AccessibilityNotification.Announcement(error.localizedDescription).post()
                }
            }
        }
    }

    @concurrent
    private nonisolated static func readFileOffMain(_ url: URL) async throws -> Data {
        try BackupRestore.readAndValidate(url: url)
    }

    private func loadPreview(data: Data, staleNotice: String?) async {
        isReadingBackup = true
        if staleNotice == nil { error = nil }
        let generation = store.generation
        defer { isReadingBackup = false }

        do throws(APIError) {
            let preview = try await session.client.previewRestore(backupData: data)
            guard generation == store.generation, session.isSignedIn else { return }
            review = RestoreReviewState(preview: preview)
            error = staleNotice
            if let staleNotice {
                AccessibilityNotification.Announcement(staleNotice).post()
            }
        } catch {
            guard generation == store.generation else { return }
            if error.isCancelled { return }
            review = nil
            self.error = error.localizedDescription
            AccessibilityNotification.Announcement(error.localizedDescription).post()
            session.handle(error)
        }
    }

    private func merge() {
        guard let data = backupData, let state = review else { return }
        isMerging = true
        error = nil
        let generation = store.generation
        let reviewed = state.reviewed
        let choices = state.choices

        Task {
            defer { isMerging = false }
            if account.email == nil {
                await loadAccount()
            }
            do throws(APIError) {
                guard
                    let summary = try await recent.run({ () async throws(APIError) in
                        return try await session.client.applyRestore(
                            backupData: data,
                            reviewed: reviewed,
                            choices: choices
                        )
                    })
                else { return }
                guard generation == store.generation, session.isSignedIn else { return }
                let message = BackupRestore.formatCompletion(summary)
                completionMessage = message
                backupData = nil
                review = nil
                error = nil
                store.priceLists = nil
                AccessibilityNotification.Announcement(message).post()
                await store.sync(with: session, forceRefresh: true)
            } catch {
                guard generation == store.generation else { return }
                if error.isCancelled { return }
                if error.isReviewStale {
                    await loadPreview(data: data, staleNotice: error.localizedDescription)
                    return
                }
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}

/// Account email lookup state for `RestoreBackupView`, kept separate from backup preview and merge errors.
nonisolated struct RestoreAccountState: Equatable, Sendable {
    var email: String?
    var isLoading = false
    var loadError: String?

    var canTryAgain: Bool { email == nil && loadError != nil }

    mutating func beginLoad() -> Bool {
        guard !isLoading else { return false }
        isLoading = true
        loadError = nil
        return true
    }

    mutating func finishLoad(email: String) {
        isLoading = false
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        self.email = trimmed.isEmpty ? nil : trimmed
        loadError = nil
    }

    mutating func failLoad(_ error: APIError) {
        isLoading = false
        if error.isCancelled { return }
        if error.isUnauthorized {
            loadError = nil
            return
        }
        loadError = error.localizedDescription
    }
}
