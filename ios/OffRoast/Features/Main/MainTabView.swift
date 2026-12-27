import SwiftUI

/// The app's tabs, matching the website's bottom bar: Queue, Stats, History and Settings. Adding a bag is in Queue's toolbar.
struct MainTabView: View {
    enum AppTab: String, Hashable { case queue, stats, history, settings }

    @SceneStorage("tab") private var selection = AppTab.queue
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.brand
    /// UIKit styles only new navigation bars, so a font change rebuilds the stacks.
    @State private var barStyle = Typeface.current

    var body: some View {
        TabView(selection: $selection) {
            Tab("Queue", systemImage: "list.bullet.rectangle.portrait", value: .queue) {
                NavigationStack { QueueView() }
                    .handlesBagActions()
            }
            Tab("Stats", systemImage: "chart.bar", value: .stats) {
                NavigationStack { StatsView() }
            }
            Tab("History", systemImage: "clock.arrow.circlepath", value: .history) {
                NavigationStack { HistoryView() }
                    .handlesBagActions()
            }
            Tab("Settings", systemImage: "gearshape", value: .settings) {
                NavigationStack { SettingsView() }
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .id(barStyle)
        .onChange(of: typeface) { _, face in
            face.styleNavigationBars()
            barStyle = face
        }
    }
}
