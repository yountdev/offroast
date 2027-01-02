import Combine
import Foundation
import OSLog
import SwiftData
import SwiftUI
import UIKit

@main
struct OffRoastApp: App {
    @UIApplicationDelegateAdaptor private var appDelegate: AppDelegate
    private let container: ModelContainer
    @State private var session = SessionStore()
    @State private var bags: BagStore
    @State private var connectivity = Connectivity()

    init() {
        let defaults: UserDefaults
        let persistsCursor: Bool
        do {
            container = try ModelContainer(for: CachedBag.self, CachedNote.self)
            defaults = .standard
            persistsCursor = true
        } catch {
            Log.app.error("Opening persistent ModelContainer failed: \(error)")
            // The cache can always be rebuilt from the server; keep this session's defaults ephemeral so it doesn't advance the persistent sync cursor.
            do {
                container = try ModelContainer(
                    for: CachedBag.self, CachedNote.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true)
                )
            } catch {
                Log.app.error("Opening in-memory ModelContainer failed: \(error)")
                fatalError("Unable to create in-memory ModelContainer: \(error)")
            }
            defaults = UserDefaults(suiteName: "app.offroast.ios.ephemeral.\(UUID().uuidString)") ?? .standard
            persistsCursor = false
        }
        _bags = State(initialValue: BagStore(container: container, defaults: defaults, persistsCursor: persistsCursor))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(bags)
                .environment(connectivity)
        }
        .modelContainer(container)
        .backgroundTask(.appRefresh(BackgroundRefresh.identifier)) {
            await backgroundSync()
        }
    }
}

extension OffRoastApp {
    private func backgroundSync() async {
        await BackgroundRefresh.schedule()
        await bags.sync(with: session)
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // After launch, so UIKit has set up the app's accent color first.
        Typeface.current.styleSystemControls()
        return true
    }
}

struct RootView: View {
    @AppStorage(Typeface.storageKey) private var typeface = Typeface.system
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.system
    @AppStorage(AccentChoice.storageKey) private var accent = AccentChoice.brand
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var bags
    @Environment(Connectivity.self) private var connectivity
    @Environment(\.scenePhase) private var scenePhase
    @State private var wasInBackground = false

    var body: some View {
        Group {
            if session.isSignedIn {
                MainTabView()
            } else {
                SignInView()
            }
        }
        .handlesAccountDeletion()
        .preferredColorScheme(appearance.colorScheme)
        .environment(\.accent, accent)
        .tint(accent.tint)
        // The font goes inside the choice it reads.
        .brandFont(.body)
        .environment(\.typeface, typeface)
        .task { await connectivity.monitor() }
        .task(id: session.isSignedIn) { await session.followDeviceTimeZone() }
        .task(id: session.isSignedIn) { await bags.sync(in: session) }
        .onChange(of: connectivity.isConnected) { _, connected in
            if connected, bags.isOffline { sync() }
        }
        .onChange(of: scenePhase) { _, phase in
            // Coming back from the background passes through inactive, so remember where it was.
            switch phase {
            case .background:
                wasInBackground = true
                if session.isSignedIn { Task { await BackgroundRefresh.schedule() } }
            case .active:
                session.reloadTokenIfNeeded()
                bags.retryPendingClearIfNeeded()
                if wasInBackground {
                    wasInBackground = false
                    sync()
                    Task { await session.followDeviceTimeZone() }
                }
            default:
                break
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in
            sync()
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange).receive(on: RunLoop.main)) {
            _ in
            sync()
            Task { await session.followDeviceTimeZone() }
        }
        // Also at launch: a restored phone brings the cache but not the sign-in.
        // Skip wiping caches if reading the Keychain failed transiently (e.g., locked-device wake).
        .onChange(of: !session.isSignedIn && !session.hasUnreadableSession, initial: true) { _, shouldClearCaches in
            if shouldClearCaches {
                bags.clear()
                URLCache.shared.removeAllCachedResponses()
                ExportFile.removeAll()
                RewindShareCard.removeFiles()
                Task { await BagImageLoader.shared.removeAll() }
            }
        }
    }
}

extension RootView {
    private func sync() {
        Task { await bags.sync(in: session) }
    }
}
