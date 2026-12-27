import SwiftData
import SwiftUI

@main
struct OffRoastApp: App {
    private let container: ModelContainer
    @State private var session = SessionStore()
    @State private var bags: BagStore

    init() {
        do {
            container = try ModelContainer(for: CachedBag.self)
        } catch {
            // The cache can always be rebuilt from the server.
            container = try! ModelContainer(for: CachedBag.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        }
        _bags = State(initialValue: BagStore(context: container.mainContext))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .tint(.accentColor)
                .environment(session)
                .environment(bags)
        }
        .modelContainer(container)
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var bags

    var body: some View {
        Group {
            if session.isSignedIn {
                BagListView()
            } else {
                SignInView()
            }
        }
        .onChange(of: session.isSignedIn) { _, signedIn in
            if !signedIn {
                bags.clear()
                Task { await BagImageLoader.shared.removeAll() }
            }
        }
    }
}
