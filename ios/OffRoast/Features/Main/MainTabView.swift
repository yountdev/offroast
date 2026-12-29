import SwiftUI

/// The app's tabs: Queue, Stats and History. Settings opens from each one's toolbar, and adding a bag is in Queue's.
struct MainTabView: View {
    enum AppTab: String, Hashable { case queue, stats, history }

    @SceneStorage("tab") private var selection = AppTab.queue
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.system
    @State private var historyQuery = ""
    /// Held here so choosing a font doesn't drop you out of Appearance.
    @State private var settingsPath: [SettingsRoute] = []
    @State private var isSearchingHistory = false
    @State private var isShowingSettings = false

    var body: some View {
        TabView(selection: $selection) {
            Tab("Queue", systemImage: "square.stack", value: .queue) {
                NavigationStack {
                    QueueView { query in
                        historyQuery = query
                        isSearchingHistory = true
                        selection = .history
                    }
                    .toolbar { settingsButton }
                }
                    .handlesBagActions()
            }
            Tab("Stats", systemImage: "chart.bar", value: .stats) {
                NavigationStack { StatsView().toolbar { settingsButton } }
                    .handlesBagActions()
            }
            Tab("History", systemImage: "book.closed", value: .history) {
                NavigationStack {
                    HistoryView(query: $historyQuery, isSearching: $isSearchingHistory)
                        .toolbar { settingsButton }
                }
                    .handlesBagActions()
            }
        }
        .sheet(isPresented: $isShowingSettings, onDismiss: { settingsPath = [] }) {
            NavigationStack(path: $settingsPath) {
                SettingsView()
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { isShowingSettings = false }
                        }
                    }
            }
        }
        .onChange(of: typeface) { _, face in
            face.styleSystemControls()
            UIApplication.shared.reapplyAppearance()
        }
    }

    private var settingsButton: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button("Settings", systemImage: "gearshape") { isShowingSettings = true }
                .accessibilityIdentifier("settings")
        }
    }
}
