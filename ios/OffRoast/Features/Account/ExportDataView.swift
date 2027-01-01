import SwiftUI
import UIKit

/// Downloads the website's JSON export and hands it to the share sheet.
struct ExportDataView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var recent = RecentSignIn()
    @State private var picked = ExportRequest()
    @State private var email: String?
    @State private var hasOrders = false
    @State private var isLoading = false
    @State private var isExportingAll = false
    @State private var isExportingPicked = false
    @State private var file: ExportFile?
    @State private var error: String?

    private var isWorking: Bool { isExportingAll || isExportingPicked }

    /// Orders are only offered to people who have some, since price tracking is optional.
    private var parts: [ExportRequest.Part] {
        ExportRequest.Part.allCases.filter { $0 != .prices || hasOrders }
    }

    private var request: ExportRequest {
        var request = picked
        request.parts.formIntersection(parts)
        return request
    }

    var body: some View {
        Form {
            Group {
                Section {
                    exportButton("Export Everything", isExporting: isExportingAll) { export(nil) }
                    if email == nil, error != nil {
                        Button("Try Again") {
                            error = nil
                            Task { await load() }
                        }
                        .disabled(isLoading)
                    }
                } header: {
                    SectionTitle(title: "Full Backup")
                } footer: {
                    if let error {
                        SectionNote(error: error)
                    } else {
                        SectionNote(
                            "Every bag, freeze, tag and setting as one JSON file. You can restore it anytime under Settings, Data."
                        )
                    }
                }

                Section {
                    ForEach(parts, id: \.self) { part in
                        Toggle(title(for: part), isOn: membership(part, in: \.parts))
                    }
                } header: {
                    SectionTitle(title: "Pick What to Export")
                } footer: {
                    SectionNote("Narrow it down by section, bag state or roast date. Not a full backup.")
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
                    exportButton("Export", isExporting: isExportingPicked) { export(request) }
                        .disabled(request.problem != nil || email == nil)
                } footer: {
                    SectionNote(summary)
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
        .confirmsRecentSignIn(recent, email: email ?? "")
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

    private func exportButton(_ title: LocalizedStringKey, isExporting: Bool, action: @escaping () -> Void) -> some View
    {
        Button(action: action) {
            HStack {
                Text(title).frame(maxWidth: .infinity, alignment: .leading)
                if isExporting { ProgressView() }
            }
        }
        .disabled(isWorking || email == nil)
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
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        error = nil
        do throws(APIError) {
            let account = try await session.client.accountDetails()
            email = account.email
            hasOrders = account.hasOrders
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
    }

    private func export(_ request: ExportRequest?) {
        if request == nil { isExportingAll = true } else { isExportingPicked = true }
        error = nil
        let generation = store.generation
        Task {
            defer {
                isExportingAll = false
                isExportingPicked = false
            }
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
                    self.error = error.localizedDescription
                }
            } catch {
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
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
        try? FileManager.default.removeItem(at: folder)
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
