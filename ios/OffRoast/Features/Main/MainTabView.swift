import SwiftUI

/// The app's tabs, matching the website's bottom bar: Queue, Stats, History and Settings. Adding a bag is in Queue's toolbar.
struct MainTabView: View {
    enum AppTab: String, Hashable { case queue, stats, history, settings }

    @SceneStorage("tab") private var selection = AppTab.queue
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.brand
    /// UIKit styles only new navigation bars, so a font change rebuilds the stacks.
    @State private var barStyle = Typeface.current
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
        .id(barStyle)
        .onChange(of: typeface) { _, face in
            face.styleSystemControls()
            barStyle = face
        }
    }
}
