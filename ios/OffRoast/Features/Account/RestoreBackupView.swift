import Foundation
import OSLog
import SwiftUI
import UniformTypeIdentifiers

/// Imports, previews, and merges an Off Roast JSON backup file.
struct RestoreBackupView: View {
    private enum Anchor {
        static let banner = "restore-banner"
    }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var recent = RecentSignIn()
    @State private var state = RestoreBackupState()
    @State private var isPickingFile = false
    @State private var isConfirmingDiscard = false

    var body: some View {
        ScrollViewReader { proxy in
            Form {
                Group {
                    if let completionMessage = state.completionMessage {
                        completionSections(completionMessage)
                    } else if state.review != nil {
                        reviewSections
                    } else {
                        pickerSection
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .inlineTitleSpacing()
            .onChange(of: state.bannerRevision) {
                guard state.bannerNotice != nil else { return }
                withAnimation {
                    proxy.scrollTo(Anchor.banner, anchor: .top)
                }
            }
        }
        .navigationTitle("Restore Backup")
        .toolbarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(state.shouldGuardBack)
        .toolbar {
            if state.shouldGuardBack {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        if state.review != nil {
                            isConfirmingDiscard = true
                        } else {
                            dismiss()
                        }
                    } label: {
                        Label("Back", systemImage: "chevron.backward")
                    }
                    .disabled(state.isMerging)
                    .confirmationDialog(
                        "Discard your restore choices?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                    ) {
                        Button("Discard Choices", role: .destructive) {
                            state.resetSelection()
                            dismiss()
                        }
                        Button("Keep Reviewing", role: .cancel) {}
                    }
                }
            }
        }
        .task { await loadAccount() }
        .onChange(of: session.isSignedIn) { _, isSignedIn in
            if !isSignedIn { state.resetForSignOut() }
        }
        .onChange(of: store.generation) {
            state.resetForSignOut()
        }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.json]) { result in
            handleFileSelection(result)
        }
        .confirmsRecentSignIn(recent, email: state.email)
    }

    @ViewBuilder
    private var pickerSection: some View {
        Section {
            if state.hasRetainedBackup {
                if !state.fileName.isEmpty {
                    Text(state.fileName)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                Button {
                    retryPreview()
                } label: {
                    HStack {
                        Text(state.isReadingBackup ? "Reading Backup…" : "Retry Preview")
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if state.isReadingBackup { ProgressView() }
                    }
                }
                .disabled(state.isWorking)
                Button("Choose a Different File") {
                    isPickingFile = true
                }
                .disabled(state.isWorking)
            } else {
                Button {
                    isPickingFile = true
                } label: {
                    HStack {
                        Text(state.isReadingBackup ? "Reading Backup…" : "Choose JSON File")
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if state.isReadingBackup { ProgressView() }
                    }
                }
                .disabled(state.isWorking)
            }
            if state.canTryAgainAccount {
                Button("Try Again") {
                    Task { await loadAccount() }
                }
                .disabled(state.isLoadingAccount || state.isWorking)
            }
        } header: {
            SectionTitle(title: "Backup File")
        } footer: {
            if let actionError = state.actionError {
                SectionNote(error: actionError)
            } else if let accountError = state.accountLoadError {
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
                isPickingFile = true
            }
            Button("Done") { dismiss() }
        }
    }

    @ViewBuilder
    private var reviewSections: some View {
        if let review = state.review {
            if let bannerNotice = state.bannerNotice {
                Section {
                    SectionNote(error: bannerNotice)
                        .id(Anchor.banner)
                }
            }

            summarySection(review)

            if !review.plan.bags.changed.isEmpty {
                changedBagsSection(review)
            }

            if review.hasAdditions {
                additionsSection(review)
            }

            if !review.plan.settings.isEmpty {
                settingsSection(review)
            }

            if !review.plan.lists.isEmpty || review.sameSummary != nil {
                listsAndSameSection(review)
            }

            actionSection(review)
        }
    }

    private func summarySection(_ review: RestoreReviewState) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                if !state.fileName.isEmpty {
                    Text(state.fileName)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                Text(review.summaryText)
                    .brandFont(.headline)
                if !review.nothingNew {
                    Text(
                        review.updatingCount > 0
                            ? "Updating a bag overwrites its tasting notes and freeze history with the backup’s."
                            : (review.totalSelected > 0 || review.listsOnly)
                                ? "No bag or note is deleted."
                                : "Choose what to take from the backup."
                    )
                    .brandFont(.subheadline)
                    .foregroundStyle(review.updatingCount > 0 ? Color.primary : Color.inkMuted)
                }
            }
            .padding(.vertical, 2)

            ForEach(Array(review.plan.problems.enumerated()), id: \.offset) { _, problem in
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

    private func changedBagsSection(_ review: RestoreReviewState) -> some View {
        Section {
            if review.plan.bags.changed.count > 1 {
                HStack(spacing: 16) {
                    Button("Keep All Mine") { state.review?.setAllChangedBags(useBackup: false) }
                        .disabled(state.isWorking)
                    Spacer()
                    Button("Use Backup for All") { state.review?.setAllChangedBags(useBackup: true) }
                        .disabled(state.isWorking)
                }
                .buttonStyle(.borderless)
                .brandFont(.subheadline)
            }

            ForEach(review.plan.bags.changed) { bag in
                changedBagRow(bag, useBackup: bagUpdateBinding(bag.id))
            }
        } header: {
            SectionTitle(Text("Different from Yours"), count: review.plan.bags.changed.count)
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
            .disabled(state.isWorking)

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
                        self.state.review?.setAll(kind, included: chosen != total)
                    }
                    .buttonStyle(.borderless)
                    .brandFont(.subheadline)
                    .disabled(self.state.isWorking)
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
                .disabled(self.state.isWorking)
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
                        self.state.review?.setAll(.notes, included: chosen != total)
                    }
                    .buttonStyle(.borderless)
                    .brandFont(.subheadline)
                    .disabled(self.state.isWorking)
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
                .disabled(self.state.isWorking)
            }
        } label: {
            LabeledContent(RestoreReviewState.AdditionKind.notes.title) {
                Text(chosen == total ? "\(total)" : "\(chosen) of \(total)")
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }

    private func settingsSection(_ review: RestoreReviewState) -> some View {
        Section {
            if review.plan.settings.count > 1 {
                HStack(spacing: 16) {
                    Button("Keep All Mine") { state.review?.setAllSettings(useBackup: false) }
                        .disabled(state.isWorking)
                    Spacer()
                    Button("Use Backup for All") { state.review?.setAllSettings(useBackup: true) }
                        .disabled(state.isWorking)
                }
                .buttonStyle(.borderless)
                .brandFont(.subheadline)
            }

            ForEach(review.plan.settings) { setting in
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
                    .disabled(state.isWorking)
                }
                .padding(.vertical, 4)
            }
        } header: {
            SectionTitle(title: "Settings")
        } footer: {
            SectionNote("\(review.settingsSummary)")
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

    private func actionSection(_ review: RestoreReviewState) -> some View {
        Section {
            if !review.nothingNew {
                Button {
                    merge()
                } label: {
                    HStack {
                        Text(mergeButtonTitle(review))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if state.isMerging { ProgressView() }
                    }
                }
                .disabled(state.isMergeDisabled)
            }
            if state.canTryAgainAccount {
                Button("Try Again") {
                    Task { await loadAccount() }
                }
                .disabled(state.isLoadingAccount || state.isWorking)
            }
            Button("Choose a Different File") {
                isPickingFile = true
            }
            .disabled(state.isWorking)
        } footer: {
            if state.bannerNotice == nil, let accountError = state.accountLoadError {
                SectionNote(error: accountError)
            }
        }
    }

    private func mergeButtonTitle(_ review: RestoreReviewState) -> String {
        if state.isMerging { return "Merging…" }
        if review.totalSelected > 0 {
            return "Merge \(BackupRestore.plural(review.totalSelected, "Change"))"
        }
        return "Merge"
    }

    private func bagUpdateBinding(_ id: Int) -> Binding<Bool> {
        Binding {
            state.review?.updateBags.contains(id) ?? false
        } set: { useBackup in
            if useBackup {
                state.review?.updateBags.insert(id)
            } else {
                state.review?.updateBags.remove(id)
            }
        }
    }

    private func settingBinding(_ key: String) -> Binding<Bool> {
        Binding {
            state.review?.settings[key] ?? false
        } set: { useBackup in
            state.review?.settings[key] = useBackup
        }
    }

    private func includeBinding(kind: RestoreReviewState.AdditionKind, id: Int) -> Binding<Bool> {
        Binding {
            guard let review = state.review else { return true }
            switch kind {
            case .bags: return !review.skipBags.contains(id)
            case .notes: return !review.skipNotes.contains(id)
            case .orders: return !review.skipOrders.contains(id)
            case .subscriptions: return !review.skipSubscriptions.contains(id)
            }
        } set: { included in
            switch kind {
            case .bags:
                if included { state.review?.skipBags.remove(id) } else { state.review?.skipBags.insert(id) }
            case .notes:
                if included { state.review?.skipNotes.remove(id) } else { state.review?.skipNotes.insert(id) }
            case .orders:
                if included { state.review?.skipOrders.remove(id) } else { state.review?.skipOrders.insert(id) }
            case .subscriptions:
                if included {
                    state.review?.skipSubscriptions.remove(id)
                } else {
                    state.review?.skipSubscriptions.insert(id)
                }
            }
        }
    }

    private func loadAccount() async {
        guard state.beginAccountLoad() else { return }
        let generation = store.generation
        do throws(APIError) {
            let details = try await session.client.accountDetails()
            guard generation == store.generation, session.isSignedIn else {
                state.cancelAccountLoad()
                return
            }
            state.finishAccountLoad(email: details.email)
        } catch {
            guard generation == store.generation else {
                state.cancelAccountLoad()
                return
            }
            state.failAccountLoad(error)
            if error.isCancelled { return }
            Log.app.error(
                "Loading account for restore failed: \(error.localizedDescription, privacy: .private)"
            )
            session.handle(error)
        }
    }

    private func handleFileSelection(_ result: Result<URL, any Error>) {
        switch result {
        case .failure(let pickError):
            let nsError = pickError as NSError
            if nsError.domain == NSCocoaErrorDomain, nsError.code == NSUserCancelledError {
                return
            }
            state.failFileRead(pickError.localizedDescription)
            AccessibilityNotification.Announcement(pickError.localizedDescription).post()
        case .success(let url):
            state.beginFileRead(fileName: url.lastPathComponent)
            let generation = store.generation
            Task {
                do {
                    let validated = try await Self.readFileOffMain(url)
                    guard generation == store.generation, session.isSignedIn else {
                        state.cancelReadingBackup()
                        return
                    }
                    state.storeValidatedBackup(validated)
                    await loadPreview(data: validated, staleNotice: nil)
                } catch {
                    guard generation == store.generation else {
                        state.cancelReadingBackup()
                        return
                    }
                    state.failFileRead(error.localizedDescription)
                    AccessibilityNotification.Announcement(error.localizedDescription).post()
                }
            }
        }
    }

    private func retryPreview() {
        guard let data = state.backupData, !state.isWorking else { return }
        Task {
            await loadPreview(data: data, staleNotice: nil)
        }
    }

    @concurrent
    private nonisolated static func readFileOffMain(_ url: URL) async throws -> Data {
        try BackupRestore.readAndValidate(url: url)
    }

    private func loadPreview(data: Data, staleNotice: String?) async {
        state.beginPreview(preservingReview: staleNotice != nil)
        let generation = store.generation
        defer { state.cancelReadingBackup() }

        do throws(APIError) {
            let preview = try await session.client.previewRestore(backupData: data)
            guard generation == store.generation, session.isSignedIn else { return }
            state.finishPreview(preview, staleNotice: staleNotice)
            if let staleNotice {
                AccessibilityNotification.Announcement(staleNotice).post()
            }
        } catch {
            guard generation == store.generation else { return }
            if error.isCancelled { return }
            state.failPreview(error)
            AccessibilityNotification.Announcement(error.localizedDescription).post()
            session.handle(error)
        }
    }

    private func merge() {
        guard let payload = state.beginMerge() else { return }
        let generation = store.generation

        Task {
            defer { state.cancelMerge() }
            if state.email == nil {
                await loadAccount()
                guard generation == store.generation, session.isSignedIn else { return }
                guard state.email != nil else {
                    let message = state.blockMergeForMissingEmail()
                    AccessibilityNotification.Announcement(message).post()
                    return
                }
            }
            do throws(APIError) {
                guard
                    let summary = try await recent.run({ () async throws(APIError) in
                        return try await session.client.applyRestore(
                            backupData: payload.data,
                            reviewed: payload.reviewed,
                            choices: payload.choices
                        )
                    })
                else { return }
                guard generation == store.generation, session.isSignedIn else { return }
                let message = state.finishMerge(summary: summary)
                store.priceLists = nil
                AccessibilityNotification.Announcement(message).post()
                await store.sync(with: session, forceRefresh: true)
            } catch {
                guard generation == store.generation else { return }
                if error.isCancelled { return }
                if error.isReviewStale {
                    await loadPreview(data: payload.data, staleNotice: error.localizedDescription)
                    return
                }
                state.failMerge(error)
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}
