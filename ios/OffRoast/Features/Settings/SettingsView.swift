import SwiftUI

/// Pages the tab view keeps track of, so they survive its rebuild on a font change.
enum SettingsRoute: Hashable { case app }

/// App and account settings, laid out like the iPhone's Settings: a short list that leads to each area.
struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @State private var isConfirmingSignOut = false

    var body: some View {
        Form {
            Group {
                // The website's two groups, in its order.
                Section(titled: "Coffee") {
                    NavigationLink {
                        SharedSettingsView(page: .bags)
                    } label: {
                        SettingsLabel("Bags", systemImage: "bag")
                    }
                    NavigationLink {
                        RestWindowsView()
                    } label: {
                        SettingsLabel("Rest Windows", systemImage: "hourglass")
                    }
                    NavigationLink {
                        PricesView()
                    } label: {
                        SettingsLabel("Prices", systemImage: "tag")
                    }
                    NavigationLink {
                        CoffeeListsView()
                    } label: {
                        SettingsLabel("Coffee Lists", systemImage: "list.bullet")
                    }
                }

                Section(titled: "App and Account") {
                    NavigationLink(value: SettingsRoute.app) {
                        SettingsLabel("App Preferences", systemImage: "slider.horizontal.3")
                    }
                    NavigationLink {
                        DataSettingsView()
                    } label: {
                        SettingsLabel("Data", systemImage: "externaldrive")
                    }
                    NavigationLink {
                        AccountView()
                    } label: {
                        SettingsLabel("Account", systemImage: "person.crop.circle")
                    }
                }

                Section {
                    NavigationLink {
                        HelpListView()
                    } label: {
                        SettingsLabel("Help", systemImage: "questionmark.circle")
                    }
                    NavigationLink {
                        HelpPageView(page: .privacy)
                    } label: {
                        SettingsLabel("Privacy", systemImage: "hand.raised")
                    }
                    Link(destination: Self.issue("feature")) {
                        SettingsLabel("Suggest a Feature", systemImage: "lightbulb")
                    }
                    .tint(.primary)
                    Link(destination: Self.issue("bug")) {
                        SettingsLabel("Report an Issue", systemImage: "ladybug")
                    }
                    .tint(.primary)
                } header: {
                    SectionTitle(title: "Support")
                } footer: {
                    SectionNote("Suggestions and issues open GitHub, where you'll need an account. Issues are public.")
                }

                Section {
                    Button("Sign Out", role: .destructive) { isConfirmingSignOut = true }
                        .foregroundStyle(Color.danger)
                        .frame(maxWidth: .infinity)
                        .confirmationDialog(
                            "Sign out of Off Roast?", isPresented: $isConfirmingSignOut, titleVisibility: .visible
                        ) {
                            Button("Sign Out", role: .destructive) {
                                Task { await session.signOut() }
                            }
                        }
                } footer: {
                    SectionNote("Off Roast \(Self.version)")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 8)
                }
            }
            .warmRows()
        }
        .warmBackground()
        .navigationDestination(for: SettingsRoute.self) { _ in SharedSettingsView(page: .app) }
        .navigationTitle("Settings")
        .toolbarTitleDisplayMode(.large)
    }

    /// The website's feedback links, with this app's version filled in on bug reports.
    private static func issue(_ kind: String) -> URL {
        var url = URLComponents(string: "https://github.com/yountdev/offroast/issues/new")!
        url.queryItems = [URLQueryItem(name: "template", value: "\(kind).yml")]
        if kind == "bug" { url.queryItems?.append(URLQueryItem(name: "version", value: "iOS \(version)")) }
        return url.url!
    }

    private static var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }
}

private struct DataSettingsView: View {
    var body: some View {
        Form {
            Group {
                Section {
                    NavigationLink {
                        ExportDataView()
                    } label: {
                        SettingsLabel("Export Data", systemImage: "square.and.arrow.up")
                    }
                    NavigationLink {
                        RestoreBackupView()
                    } label: {
                        SettingsLabel("Restore Backup", systemImage: "square.and.arrow.down")
                    }
                    NavigationLink {
                        RecentlyDeletedView()
                    } label: {
                        SettingsLabel("Recently Deleted", systemImage: "trash")
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Data")
        .toolbarTitleDisplayMode(.inline)
    }
}

private struct CoffeeListsView: View {
    var body: some View {
        Form {
            Group {
                Section {
                    ForEach(OptionList.allCases) { list in
                        NavigationLink {
                            OptionListView(list: list)
                        } label: {
                            SettingsLabel(list.title, systemImage: list.systemImage)
                        }
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Coffee Lists")
        .toolbarTitleDisplayMode(.inline)
    }
}

/// Theme, accent color and font. These stay on this iPhone.
private struct AppearanceSections: View {
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.system
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.system
    @AppStorage(AccentChoice.storageKey) private var accent = AccentChoice.brand
    @AppStorage(BagPhoto.showsInListsKey) private var showsListPhotos = true

    var body: some View {
        Section {
            Toggle("Bag Photos in Lists", isOn: $showsListPhotos)
        } header: {
            SectionTitle(title: "Lists")
        }

        Section {
            Picker("Theme", selection: $appearance) {
                ForEach(Appearance.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
        } header: {
            SectionTitle(title: "Theme")
        }

        Section {
            AccentPicker(selection: $accent)
                .padding(.vertical, 4)
        } header: {
            SectionTitle(title: "Accent Color")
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
            SectionTitle(title: "Font")
        } footer: {
            SectionNote("Schibsted Grotesk is the Off Roast typeface. System uses your iPhone's font.")
        }
    }
}

/// Account settings shared with the website.
private struct SharedSettingsView: View {
    enum Page {
        case bags
        case app
    }

    private nonisolated enum SettingField: Hashable, Sendable {
        case coffeeNameEnabled
        case showRoastLevel
        case agtronEnabled
        case upNextEnabled
        case weeklyGrams
        case rewindEnabled
        case otherThreshold
    }

    let page: Page
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var coordinator = OptimisticMutationCoordinator<AccountSettings, SettingField>()
    @State private var loadError: String?
    @State private var saveError: String?

    private var settings: AccountSettings? { coordinator.value }

    var body: some View {
        Form {
            Group {
                if page == .app { AppearanceSections() }
                sections
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle(page == .bags ? "Bags" : "App Preferences")
        .toolbarTitleDisplayMode(.inline)
        .task { await load() }
    }

    /// Grouped under the website's headings, on its two pages.
    @ViewBuilder private var sections: some View {
        if let settings {
            switch page {
            case .bags: bagSections(settings)
            case .app: appSections(settings)
            }
        } else {
            Section {
                if let loadError {
                    Label(loadError, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(Color.inkMuted)
                    Button("Try Again") { Task { await load() } }
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            }
        }
    }

    @ViewBuilder private func bagSections(_ settings: AccountSettings) -> some View {
        Section(titled: "Bag Details") {
            Toggle(isOn: binding(\.coffeeNameEnabled, field: .coffeeNameEnabled, step: \.coffeeNameEnabled)) {
                Text("Coffee Name")
                Text("Turn off to identify bags by origin, process and variety.").foregroundStyle(Color.inkMuted)
            }
            Toggle(isOn: binding(\.showRoastLevel, field: .showRoastLevel, step: \.showRoastLevel)) {
                Text("Roast Level")
                Text("Shows light to dark roast on bags.").foregroundStyle(Color.inkMuted)
            }
            Toggle(isOn: binding(\.showsAgtron, field: .agtronEnabled, step: \.agtronEnabled)) {
                Text("Agtron")
                Text("Adds an Agtron field to bags and uses it in the rest window.").foregroundStyle(Color.inkMuted)
            }
        }
        Section {
            Toggle(isOn: binding(\.upNextEnabled, field: .upNextEnabled, step: \.upNextEnabled)) {
                Text("Up Next")
                Text("Suggests the next bag to open.").foregroundStyle(Color.inkMuted)
            }
            let grams = binding(\.weeklyGrams, field: .weeklyGrams, step: \.weeklyGrams)
            let label = LabeledContent("Grams per Week") {
                Text("\(settings.weeklyGrams, format: .number)g")
                    .foregroundStyle(Color.inkMuted)
            }
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 8) {
                    label
                    Stepper("Grams per Week", value: grams, in: AccountSettings.weeklyGramsRange, step: 10)
                        .labelsHidden()
                }
            } else {
                Stepper(value: grams, in: AccountSettings.weeklyGramsRange, step: 10) { label }
            }
        } header: {
            SectionTitle(title: "Queue")
        } footer: {
            saveNote
        }
    }

    private var hasRewindHistory: Bool {
        Rewind.hasHistory(firstRoast: store.bags.compactMap(\.roastDate).min(), today: LocalDate.today)
    }

    @ViewBuilder private func appSections(_ settings: AccountSettings) -> some View {
        Section {
            Toggle(isOn: binding(\.showsRewind, field: .rewindEnabled, step: \.rewindEnabled)) {
                Text("Yearly Rewind")
                if hasRewindHistory {
                    Text("Your year-in-coffee recap, on Stats.").foregroundStyle(Color.inkMuted)
                } else {
                    Text("Your year-in-coffee recap. It appears once your oldest bag was roasted over a month ago.")
                        .foregroundStyle(Color.inkMuted)
                }
            }
        } header: {
            SectionTitle(title: "Rewind")
        }
        Section {
            let cutoff = binding(\.roasterCutoff, field: .otherThreshold, step: \.otherThreshold)
            Stepper(value: cutoff, in: 0...100) {
                Text("Roasters Chart Cutoff")
                Text("\(settings.roasterCutoff) bags or fewer fold away in Stats. 0 shows all.").foregroundStyle(
                    Color.inkMuted)
            }
        } header: {
            SectionTitle(title: "Charts")
        } footer: {
            saveNote
        }
        RewindPrompt(isDismissable: false)
    }

    @ViewBuilder private var saveNote: some View {
        if let saveError {
            SectionNote(error: saveError)
        } else {
            SectionNote("Shared with the website.")
        }
    }

    /// A binding that shows the change right away and saves it serially,
    /// reverting only un-superseded fields on failure.
    private func binding<Value: Equatable & Sendable>(
        _ keyPath: WritableKeyPath<AccountSettings, Value>,
        field: SettingField,
        step changeKeyPath: WritableKeyPath<AccountSettingsChange, Value?>
    ) -> Binding<Value> {
        Binding {
            coordinator.value![keyPath: keyPath]
        } set: { value in
            guard let current = coordinator.value, current[keyPath: keyPath] != value else { return }
            saveError = nil
            var change = AccountSettingsChange()
            change[keyPath: changeKeyPath] = value
            let patch = change
            coordinator.enqueue(
                field: field,
                applyOptimistic: { $0[keyPath: keyPath] = value },
                perform: { () async throws(APIError) in try await session.client.updateSettings(patch) },
                onConfirmed: { store.settingsChanged($0) },
                onError: { error in
                    saveError = error.localizedDescription
                    AccessibilityNotification.Announcement(error.localizedDescription).post()
                    session.handle(error)
                }
            )
        }
    }

    private func load() async {
        loadError = nil
        let baseline = coordinator.currentSequence
        do throws(APIError) {
            let loaded = try await session.client.settings()
            coordinator.receiveServerState(loaded, since: baseline)
        } catch {
            if error.isCancelled { return }
            loadError = error.localizedDescription
            session.handle(error)
        }
    }

}

/// A Settings row with a plain symbol in the accent color.
private struct SettingsLabel: View {
    let title: LocalizedStringResource
    let systemImage: String
    // Read directly, since a Link's own tint would recolor `.tint`.
    @Environment(\.accent) private var accent

    init(_ title: LocalizedStringResource, systemImage: String) {
        self.title = title
        self.systemImage = systemImage
    }

    var body: some View {
        Label {
            Text(title).foregroundStyle(.primary)
        } icon: {
            Image(systemName: systemImage)
                .foregroundStyle(accent.tint)
        }
        .labelStyle(RoomyLabelStyle())
    }
}

/// Swatches for the accent color, like the system's own accent pickers.
private struct AccentPicker: View {
    @Binding var selection: AccentChoice

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 44, maximum: 52), spacing: 4)], alignment: .leading, spacing: 8)
        {
            ForEach(AccentChoice.allCases) { choice in
                Button {
                    selection = choice
                } label: {
                    Circle()
                        .fill(choice.fill)
                        .frame(width: 30, height: 30)
                        .padding(4)
                        .overlay {
                            Circle().strokeBorder(choice == selection ? Color.primary : .clear, lineWidth: 2)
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
