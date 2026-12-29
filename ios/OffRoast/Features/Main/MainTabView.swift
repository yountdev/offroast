import SwiftUI

/// The app's tabs, matching the website's bottom bar: Queue, Stats, History and Settings. Adding a bag is in Queue's toolbar.
struct MainTabView: View {
    enum AppTab: String, Hashable { case queue, stats, history, settings }

    @SceneStorage("tab") private var selection = AppTab.queue
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.system
    @State private var historyQuery = ""
    /// Held here so choosing a font doesn't drop you out of Appearance.
    @State private var settingsPath: [SettingsRoute] = []
    @State private var isSearchingHistory = false

    var body: some View {
        TabView(selection: $selection) {
            Tab("Queue", systemImage: "square.stack", value: .queue) {
                NavigationStack {
                    QueueView { query in
                        historyQuery = query
                        isSearchingHistory = true
                        selection = .history
                    }
                }
                    .handlesBagActions()
            }
            Tab("Stats", systemImage: "chart.bar", value: .stats) {
                NavigationStack { StatsView() }
                    .handlesBagActions()
            }
            Tab("History", systemImage: "book.closed", value: .history) {
                NavigationStack { HistoryView(query: $historyQuery, isSearching: $isSearchingHistory) }
                    .handlesBagActions()
            }
            Tab("Settings", systemImage: "gearshape", value: .settings) {
                NavigationStack(path: $settingsPath) { SettingsView() }
            }
        }
        .onChange(of: typeface) { _, face in
            face.styleSystemControls()
            UIApplication.shared.reapplyAppearance()
        }
    }
}
