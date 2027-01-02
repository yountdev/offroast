import OSLog
import SwiftUI
import UIKit

/// Downloads the website's JSON export and hands it to the share sheet.
struct ExportDataView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var recent = RecentSignIn()
    @State private var picked = ExportRequest()
    @State private var state = ExportDataState()
    @State private var file: ExportFile?

    private var request: ExportRequest {
        var request = picked
        request.parts.formIntersection(state.availableParts)
        return request
    }

    var body: some View {
        Form {
            Group {
                Section {
                    exportButton("Export Everything", isBusy: state.showsFullBackupProgress) { export(nil) }
                    if state.canTryAgain {
                        Button("Try Again") {
                            Task { await load() }
                        }
                        .disabled(state.isLoading)
                    }
                } header: {
                    SectionTitle(title: "Full Backup")
                } footer: {
                    if let fullBackupError = state.fullBackupError {
                        SectionNote(error: fullBackupError)
                    } else {
                        SectionNote(
                            "Every bag, freeze, tag, order and setting as one JSON file. Bag photos are not included. You can restore it under Settings, Data."
                        )
                    }
                }

                Section {
                    ForEach(state.availableParts, id: \.self) { part in
                        Toggle(title(for: part), isOn: membership(part, in: \.parts))
                    }
                } header: {
                    SectionTitle(title: "Pick What to Export")
                } footer: {
                    SectionNote("Narrow it down by section, bag state or roast date. Bag photos are not included.")
                }

                if request.parts.contains(.bags) {
                    roasted
                    Section(titled: "Bag State") {
                        ForEach(BagState.allCases, id: \.self) { state in
                            Toggle(state.title, isOn: membership(state, in: \.states))
                        }
                    }
                }

                Section {
                    exportButton("Export", isBusy: state.showsPickedProgress) { export(request) }
                        .disabled(state.isPickedExportDisabled(request: request))
                } footer: {
                    if let pickedError = state.pickedError {
                        SectionNote(error: pickedError)
                    } else {
                        SectionNote(summary)
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Export Data")
        .toolbarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .sheet(item: $file) { file in
            ShareSheet(url: file.url)
                .presentationDetents([.medium, .large])
                .onDisappear { ExportFile.removeAll() }
        }
        .confirmsRecentSignIn(recent, email: state.email ?? "")
    }

    private var roasted: some View {
        Section {
            Picker("Roast Date", selection: $picked.roasted) {
                ForEach(ExportRequest.Roasted.allCases) { Text(title(for: $0)).tag($0) }
            }
            if picked.roasted == .custom {
                DatePicker("From", selection: $picked.from, displayedComponents: .date)
                DatePicker("To", selection: $picked.to, displayedComponents: .date)
            }
        } header: {
            SectionTitle(title: "Roasted")
        } footer: {
            let undated = request.matching(store.bags).undated
            if request.isRangeBackwards {
                SectionNote(error: String(localized: "The start date is after the end date."))
            } else if undated > 0 {
                SectionNote("Bags without a roast date left out: \(undated)")
            }
        }
    }

    private var summary: LocalizedStringResource {
        if let problem = request.problem { return "\(problem)" }
        guard request.parts.contains(.bags) else { return "" }
        let count = request.matching(store.bags).count
        return count == 0 ? "No bags match." : "Bags to export: \(count)"
    }

    private func exportButton(_ title: LocalizedStringKey, isBusy: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title).frame(maxWidth: .infinity, alignment: .leading)
                if isBusy { ProgressView() }
            }
        }
        .disabled(state.isFullBackupDisabled)
    }

    private func membership<Value: Hashable>(_ value: Value, in keyPath: WritableKeyPath<ExportRequest, Set<Value>>)
        -> Binding<Bool>
    {
        Binding {
            picked[keyPath: keyPath].contains(value)
        } set: { isOn in
            if isOn { picked[keyPath: keyPath].insert(value) } else { picked[keyPath: keyPath].remove(value) }
        }
    }

    private func title(for part: ExportRequest.Part) -> LocalizedStringKey {
        switch part {
        case .bags: "Bags"
        case .places: "Roasters and Origins"
        case .tags: "Tag List"
        case .settings: "Settings"
        case .prices: "Orders and Subscriptions"
        }
    }

    private func title(for roasted: ExportRequest.Roasted) -> LocalizedStringKey {
        switch roasted {
        case .any: "Any Time"
        case .last90: "Last 90 Days"
        case .thisYear: "This Year"
        case .custom: "Custom"
        }
    }

    private func load() async {
        guard state.beginLoad() else { return }
        do throws(APIError) {
            let account = try await session.client.accountDetails()
            state.finishLoad(email: account.email, hasOrders: account.hasOrders)
        } catch {
            state.failLoad(error)
            if !error.isCancelled { session.handle(error) }
        }
    }

    private func export(_ request: ExportRequest?) {
        let isFullBackup = request == nil
        state.beginExport(isFullBackup: isFullBackup)
        let generation = store.generation
        Task {
            defer { state.finishExport() }
            do throws(APIError) {
                guard
                    let download = try await recent.run({ () async throws(APIError) in
                        var client = session.client
                        // Keeps the file out of the on-disk URL cache.
                        client.session = URLSession(configuration: .ephemeral)
                        defer { client.session.finishTasksAndInvalidate() }
                        return try await client.export(request)
                    })
                else { return }
                // Signed out while it downloaded, so nothing of the account goes to disk.
                guard generation == store.generation, session.isSignedIn else { return }
                do {
                    file = try ExportFile(data: download.data, name: download.filename)
                } catch {
                    if !(error is CancellationError) {
                        Log.app.error("Writing export file failed: \(error.localizedDescription, privacy: .private)")
                    }
                    state.failExport(error.localizedDescription, isFullBackup: isFullBackup)
                    AccessibilityNotification.Announcement(error.localizedDescription).post()
                }
            } catch {
                if !error.isCancelled {
                    Log.app.error("Exporting data failed: \(error.localizedDescription, privacy: .private)")
                }
                state.failExport(error.localizedDescription, isFullBackup: isFullBackup)
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}

/// Load, export progress, and section-scoped error state for `ExportDataView`.
nonisolated struct ExportDataState: Equatable, Sendable {
    var email: String?
    var hasOrders = false
    var isLoading = false
    var isExportingAll = false
    var isExportingPicked = false
    var fullBackupError: String?
    var pickedError: String?

    var isWorking: Bool { isExportingAll || isExportingPicked }
    var isInitialLoading: Bool { isLoading && email == nil }
    var canTryAgain: Bool { email == nil && fullBackupError != nil }
    var isFullBackupDisabled: Bool { isWorking || email == nil }
    var showsFullBackupProgress: Bool { isExportingAll || isInitialLoading }
    var showsPickedProgress: Bool { isExportingPicked || isInitialLoading }

    /// Orders are only offered to people who have some, since price tracking is optional.
    var availableParts: [ExportRequest.Part] {
        ExportRequest.Part.allCases.filter { $0 != .prices || hasOrders }
    }

    func isPickedExportDisabled(request: ExportRequest) -> Bool {
        isWorking || email == nil || request.problem != nil
    }

    mutating func beginLoad() -> Bool {
        guard !isLoading else { return false }
        isLoading = true
        fullBackupError = nil
        return true
    }

    mutating func finishLoad(email: String, hasOrders: Bool) {
        isLoading = false
        self.email = email
        self.hasOrders = hasOrders
    }

    mutating func failLoad(_ error: APIError) {
        isLoading = false
        if error.isCancelled { return }
        fullBackupError = error.localizedDescription
    }

    mutating func beginExport(isFullBackup: Bool) {
        if isFullBackup {
            isExportingAll = true
            fullBackupError = nil
        } else {
            isExportingPicked = true
            pickedError = nil
        }
    }

    mutating func finishExport() {
        isExportingAll = false
        isExportingPicked = false
    }

    mutating func failExport(_ message: String, isFullBackup: Bool) {
        if isFullBackup {
            fullBackupError = message
        } else {
            pickedError = message
        }
    }
}

/// The downloaded export, kept only while the share sheet is up.
struct ExportFile: Identifiable {
    let url: URL
    var id: URL { url }

    private static var folder: URL { .temporaryDirectory.appending(path: "export", directoryHint: .isDirectory) }

    init(data: Data, name: String) throws {
        Self.removeAll()
        try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
        url = Self.folder.appending(path: name)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
    }

    static func removeAll() {
        do {
            try FileManager.default.removeItem(at: folder)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // Export folder already absent.
        } catch {
            Log.app.error("Removing export files failed: \(error.localizedDescription, privacy: .private)")
        }
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
