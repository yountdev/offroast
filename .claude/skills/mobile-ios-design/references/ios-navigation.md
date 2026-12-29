# iOS Navigation Patterns (iOS 27.3 / Swift 6.4)

Modern SwiftUI navigation patterns using `NavigationStack`, `NavigationSplitView`, the `Tab` builder (iOS 18 to iOS 27), Liquid Glass sheets and zoom morphing, `.onOpenURL`, and `@Observable` routing.

## NavigationStack

### Value-Based Navigation

```swift
import SwiftUI

struct BasicNavigationView: View {
    let items: [Item]

    var body: some View {
        NavigationStack {
            List(items) { item in
                NavigationLink(item.title, value: item)
            }
            .navigationTitle("Items")
            .navigationDestination(for: Item.self) { item in
                ItemDetailView(item: item)
            }
        }
    }
}
```

### Programmatic Navigation

```swift
struct ProgrammaticNavigationView: View {
    enum Destination: Hashable {
        case settings
        case profile
        case itemDetail(id: Int)
    }

    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            VStack(spacing: 16) {
                Button("Go to Settings") {
                    path.append(Destination.settings)
                }

                Button("Go to Profile") {
                    path.append(Destination.profile)
                }

                Button("Deep Link to Item 123") {
                    path.append(Destination.settings)
                    path.append(Destination.itemDetail(id: 123))
                }
            }
            .navigationTitle("Home")
            .navigationDestination(for: Destination.self) { destination in
                switch destination {
                case .settings:
                    SettingsView()
                case .profile:
                    ProfileView()
                case .itemDetail(let id):
                    ItemDetailView(itemId: id)
                }
            }
        }
    }
}
```

### Navigation State Persistence

```swift
struct PersistentNavigationView: View {
    @SceneStorage("navigationPath") private var pathData: Data?
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            ContentView()
                .navigationDestination(for: Item.self) { item in
                    ItemDetailView(item: item)
                }
        }
        .task {
            restorePath()
        }
        .onChange(of: path) { _, newPath in
            savePath(newPath)
        }
    }

    private func savePath(_ path: NavigationPath) {
        guard let representation = path.codable else { return }
        pathData = try? JSONEncoder().encode(representation)
    }

    private func restorePath() {
        guard let data = pathData,
              let representation = try? JSONDecoder().decode(
                  NavigationPath.CodableRepresentation.self,
                  from: data
              ) else { return }
        path = NavigationPath(representation)
    }
}
```

## NavigationSplitView

On iPadOS 26/27, `NavigationSplitView` renders the sidebar as a floating Liquid Glass column automatically. Avoid attaching custom opaque sidebar backgrounds so system glass and edge-to-edge alignment work cleanly.

### Two-Column Layout

```swift
struct TwoColumnView: View {
    let categories: [Category]
    @State private var selectedCategory: Category?
    @State private var columnVisibility: NavigationSplitViewVisibility = .all

    var body: some View {
        NavigationSplitView(columnVisibility: $columnVisibility) {
            List(categories, selection: $selectedCategory) { category in
                NavigationLink(value: category) {
                    Label(category.name, systemImage: category.icon)
                }
            }
            .navigationTitle("Categories")
        } detail: {
            if let category = selectedCategory {
                CategoryDetailView(category: category)
            } else {
                ContentUnavailableView(
                    "Select a Category",
                    systemImage: "sidebar.leading"
                )
            }
        }
        .navigationSplitViewStyle(.balanced)
    }
}
```

### Three-Column Layout

```swift
struct ThreeColumnView: View {
    let folders: [Folder]
    @State private var selectedFolder: Folder?
    @State private var selectedDocument: Document?

    var body: some View {
        NavigationSplitView {
            List(folders, selection: $selectedFolder) { folder in
                NavigationLink(value: folder) {
                    Label(folder.name, systemImage: "folder")
                }
            }
            .navigationTitle("Folders")
        } content: {
            if let folder = selectedFolder {
                List(folder.documents, selection: $selectedDocument) { document in
                    NavigationLink(value: document) {
                        DocumentRow(document: document)
                    }
                }
                .navigationTitle(folder.name)
            } else {
                ContentUnavailableView("Select a Folder", systemImage: "folder")
            }
        } detail: {
            if let document = selectedDocument {
                DocumentDetailView(document: document)
            } else {
                ContentUnavailableView("Select a Document", systemImage: "doc")
            }
        }
    }
}
```

## Tab Navigation (iOS 18 to iOS 27)

Always use the strongly typed `Tab` builder instead of the deprecated `.tabItem` modifier. On iOS 26+, use:

- `Tab(..., role: .search)` so the system renders a dedicated floating search tab.
- `.tabBarMinimizeBehavior(.onScrollDown)` to collapse the tab bar into a compact Liquid Glass control during scrolling.
- `.tabViewBottomAccessory` paired with `@Environment(\.tabViewBottomAccessoryPlacement)` for persistent accessories (such as a media mini-player) that adapt between `.expanded` and `.inline`.
- `TabSection` and `.tabViewStyle(.sidebarAdaptable)` for iPadOS sidebar adaptation.

```swift
struct MainTabView: View {
    enum AppTab: Hashable {
        case home, library, search, profile
    }

    @State private var selectedTab: AppTab = .home
    @State private var unreadCount = 3

    var body: some View {
        TabView(selection: $selectedTab) {
            Tab("Home", systemImage: "house", value: .home) {
                NavigationStack { HomeView() }
            }

            Tab("Library", systemImage: "books.vertical", value: .library) {
                NavigationStack { LibraryView() }
            }

            Tab("Search", systemImage: "magnifyingglass", value: .search, role: .search) {
                NavigationStack { SearchView() }
            }

            TabSection("Account") {
                Tab("Profile", systemImage: "person", value: .profile) {
                    NavigationStack { ProfileView() }
                }
                .badge(unreadCount)
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .tabBarMinimizeBehavior(.onScrollDown)
        .tabViewBottomAccessory {
            MiniPlayerAccessoryView()
        }
    }
}

struct MiniPlayerAccessoryView: View {
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    var body: some View {
        switch placement {
        case .inline:
            HStack(spacing: 8) {
                Image(systemName: "waveform")
                Text("Now Playing")
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
        case .expanded:
            HStack {
                Label("Now Playing", systemImage: "music.note")
                Spacer()
                Button("Play", systemImage: "play.fill") { }
                    .labelStyle(.iconOnly)
            }
            .padding(.horizontal)
        case .none:
            EmptyView()
        @unknown default:
            EmptyView()
        }
    }
}
```

## Sheets, Semantic Close/Confirm Roles, and Morphing Transitions

### Modal Presentation and Toolbar-to-Sheet Zoom Morph (iOS 26+)

Use `Button(role: .close)` and `Button(role: .confirm)` in sheet toolbars so the system renders Liquid Glass `xmark` and checkmark buttons automatically. Connect a toolbar button to a presented sheet with `.matchedTransitionSource(id:in:)` and `.navigationTransition(.zoom(sourceID:in:))` for fluid morphing and gesture-driven dismissal.

```swift
struct SheetNavigationView: View {
    @Namespace private var morphNamespace
    @State private var showSettings = false
    @State private var showCompose = false
    @State private var editingItem: Item?

    var body: some View {
        NavigationStack {
            ContentView()
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Settings", systemImage: "gear") {
                            showSettings = true
                        }
                    }

                    ToolbarItem(placement: .primaryAction) {
                        Button("Compose", systemImage: "square.and.pencil") {
                            showCompose = true
                        }
                        .matchedTransitionSource(id: "composeButton", in: morphNamespace)
                    }
                }
        }
        .sheet(isPresented: $showSettings) {
            NavigableSettingsSheet()
        }
        .sheet(isPresented: $showCompose) {
            ComposeSheet()
                .navigationTransition(.zoom(sourceID: "composeButton", in: morphNamespace))
        }
        .sheet(item: $editingItem) { item in
            EditItemSheet(item: item)
        }
    }
}

struct NavigableSettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("General") {
                    NavigationLink("Account", value: SettingsRoute.account)
                    NavigationLink("Notifications", value: SettingsRoute.notifications)
                }
                Section("Privacy") {
                    NavigationLink("Permissions", value: SettingsRoute.privacy)
                }
            }
            .navigationTitle("Settings")
            .navigationDestination(for: SettingsRoute.self) { route in
                route.destinationView
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(role: .confirm) {
                        dismiss()
                    }
                }
            }
        }
    }
}
```

### Sheet Detents and Interactive Dismissal

Avoid hardcoding `.presentationCornerRadius(...)` on standard iOS 26/27 sheets so the system applies concentric corner radii that match device curvature and morphing transitions.

```swift
struct CustomSheetView: View {
    @State private var showSheet = false
    @State private var selectedDetent: PresentationDetent = .medium
    @State private var hasUnsavedChanges = false

    var body: some View {
        Button("Show Sheet") {
            showSheet = true
        }
        .buttonStyle(.glass)
        .sheet(isPresented: $showSheet) {
            SheetContent(hasUnsavedChanges: $hasUnsavedChanges)
                .presentationDetents([.medium, .large], selection: $selectedDetent)
                .presentationDragIndicator(.visible)
                .presentationBackgroundInteraction(.enabled(upThrough: .medium))
                .interactiveDismissDisabled(hasUnsavedChanges)
        }
    }
}
```

## Deep Linking and Universal Links

In SwiftUI, `.onOpenURL` handles **both** custom URL schemes (`myapp://...`) and **Universal Links** (`https://yourdomain.com/...` once Associated Domains and `apple-app-site-association` are configured). Reserve `.onContinueUserActivity` for Handoff and Spotlight activities rather than Universal Links.

```swift
@main
struct DeepLinkableApp: App {
    // iOS 27 @State initializes @Observable classes lazily once per app/view identity
    @State private var router = NavigationRouter()

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .environment(router)
                .onOpenURL { url in
                    router.handle(url: url)
                }
        }
    }
}
```

## Modern `@Observable` Navigation Router and Coordinator

Prefer `@Observable` with `@MainActor` (Swift 6.4 strict concurrency safe) over legacy `ObservableObject`, `@StateObject`, and `@EnvironmentObject`. Use `@Bindable` inside views that need bindings to router properties.

```swift
import Observation
import SwiftUI

@Observable
@MainActor
final class NavigationRouter {
    enum AppTab: Hashable {
        case home, search, profile
    }

    enum Destination: Hashable {
        case settings
        case itemDetail(id: Int)
    }

    enum Sheet: Identifiable {
        case settings
        case newItem
        case editItem(Item)

        var id: String {
            switch self {
            case .settings: "settings"
            case .newItem: "newItem"
            case .editItem(let item): "editItem-\(item.id)"
            }
        }
    }

    enum FullScreenCover: Identifiable {
        case onboarding
        case camera

        var id: String {
            switch self {
            case .onboarding: "onboarding"
            case .camera: "camera"
            }
        }
    }

    var selectedTab: AppTab = .home
    var path = NavigationPath()
    var sheet: Sheet?
    var fullScreenCover: FullScreenCover?

    func push(_ destination: Destination) {
        path.append(destination)
    }

    func pop() {
        guard !path.isEmpty else { return }
        path.removeLast()
    }

    func popToRoot() {
        path = NavigationPath()
    }

    func handle(url: URL) {
        let components = url.pathComponents.filter { $0 != "/" }

        // Handles both myapp://item/42 and https://example.com/item/42
        if url.host() == "item" || components.first == "item",
           let idString = components.last,
           let id = Int(idString) {
            selectedTab = .home
            path = NavigationPath()
            path.append(Destination.itemDetail(id: id))
        } else if url.host() == "settings" || components.first == "settings" {
            selectedTab = .profile
            path = NavigationPath()
            path.append(Destination.settings)
        }
    }
}

struct RootTabView: View {
    @Environment(NavigationRouter.self) private var router

    var body: some View {
        @Bindable var router = router

        TabView(selection: $router.selectedTab) {
            Tab("Home", systemImage: "house", value: NavigationRouter.AppTab.home) {
                NavigationStack(path: $router.path) {
                    HomeView()
                        .navigationDestination(for: NavigationRouter.Destination.self) { destination in
                            switch destination {
                            case .settings: SettingsView()
                            case .itemDetail(let id): ItemDetailView(itemId: id)
                            }
                        }
                }
            }

            Tab("Search", systemImage: "magnifyingglass", value: NavigationRouter.AppTab.search, role: .search) {
                NavigationStack { SearchView() }
            }

            Tab("Profile", systemImage: "person", value: NavigationRouter.AppTab.profile) {
                NavigationStack { ProfileView() }
            }
        }
        .sheet(item: $router.sheet) { sheet in
            switch sheet {
            case .settings: NavigableSettingsSheet()
            case .newItem: ComposeSheet()
            case .editItem(let item): EditItemSheet(item: item)
            }
        }
        .fullScreenCover(item: $router.fullScreenCover) { cover in
            switch cover {
            case .onboarding: OnboardingView()
            case .camera: CameraView()
            }
        }
    }
}
```

## Navigation and Hero Zoom Transitions

Use `.matchedTransitionSource(id:in:)` with `.navigationTransition(.zoom(sourceID:in:))` for hero transitions across `NavigationStack`, `.sheet`, and `.fullScreenCover`. It provides native interactive swipe-back and pinch-to-dismiss gestures without manual `ZStack` overlays.

```swift
struct ZoomGalleryView: View {
    let items: [Item]
    @Namespace private var galleryNamespace

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150))], spacing: 16) {
                    ForEach(items) { item in
                        NavigationLink(value: item) {
                            ItemCard(item: item)
                                .matchedTransitionSource(id: item.id, in: galleryNamespace)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding()
            }
            .navigationTitle("Gallery")
            .navigationDestination(for: Item.self) { item in
                ItemDetailView(item: item)
                    .navigationTransition(.zoom(sourceID: item.id, in: galleryNamespace))
            }
        }
    }
}
```
