# SwiftUI Component Library (iOS 27.3 / Swift 6.4)

Modern SwiftUI components and patterns covering iOS 26 Liquid Glass controls, iOS 27 container interactions (`reorderContainer`, `swipeActionsContainer`, item-bound alerts/dialogs, `AsyncImage` sessions, new `Document` protocols), and Swift 6.4 conveniences.

## Lists, Collections, and iOS 27 Container Interactions

### Basic and Sectioned Lists

Use modern `Section("Title") { ... }` syntax rather than legacy `Section(header: Text(...))`.

```swift
import SwiftUI

struct ItemListView: View {
    @State private var items: [Item] = []

    var body: some View {
        List {
            ForEach(items) { item in
                ItemRow(item: item)
            }
            .onDelete(perform: deleteItems)
            .onMove(perform: moveItems)
        }
        .listStyle(.insetGrouped)
        .refreshable {
            await loadItems()
        }
    }

    private func deleteItems(at offsets: IndexSet) {
        items.remove(atOffsets: offsets)
    }

    private func moveItems(from source: IndexSet, to destination: Int) {
        items.move(fromOffsets: source, toOffset: destination)
    }
}

struct SectionedListView: View {
    let groupedItems: [String: [Item]]

    var body: some View {
        List {
            ForEach(groupedItems.keys.sorted(), id: \.self) { key in
                Section(key) {
                    ForEach(groupedItems[key] ?? []) { item in
                        ItemRow(item: item)
                    }
                }
            }
        }
        .listStyle(.sidebar)
    }
}
```

### Universal Reordering Outside `List` (iOS 27+)

Reordering is no longer restricted to `List`. Attach `.reorderable()` to `ForEach` (a `DynamicViewContent`) and `.reorderContainer(for:isEnabled:move:)` to the enclosing stack, grid, or custom layout. SwiftUI passes a `ReorderDifference` containing `sources` (item IDs moved) and `destination` so you can update your backing model.

```swift
struct ReorderableGridView: View {
    @State private var tiles: [Tile] = Tile.samples
    @State private var isReorderingEnabled = true

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 110))], spacing: 12) {
                ForEach(tiles) { tile in
                    TileCard(tile: tile)
                }
                .reorderable()
            }
            .padding()
            .reorderContainer(for: Tile.self, isEnabled: isReorderingEnabled) { difference in
                applyReorder(difference)
            }
        }
    }

    private func applyReorder(
        _ difference: ReorderDifference<Tile.ID, ReorderableSingleCollectionIdentifier>
    ) {
        // Use difference.sources and difference.destination to update `tiles`
    }
}
```

### Swipe Actions in Any `ScrollView` (iOS 27+)

Add `.swipeActionsContainer()` to a `ScrollView` or lazy container to enable native `.swipeActions` outside `List` with automatic mutual exclusion and scroll-to-dismiss behavior.

```swift
struct SwipeableCardFeed: View {
    @State private var items: [Item] = []

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                ForEach(items) { item in
                    ItemCard(item: item)
                        .swipeActions(edge: .trailing) {
                            Button("Delete", systemImage: "trash", role: .destructive) {
                                items.removeAll { $0.id == item.id }
                            }
                        }
                        .swipeActions(edge: .leading) {
                            Button("Pin", systemImage: "pin") {
                                pin(item)
                            }
                            .tint(.orange)
                        }
                }
            }
            .padding(.horizontal)
        }
        .swipeActionsContainer()
    }

    private func pin(_ item: Item) { /* ... */ }
}
```

### Searchable List with Suggestions

```swift
struct SearchableListView: View {
    let searchSuggestions: [String]
    @State private var searchText = ""
    @State private var items: [Item] = []

    private var filteredItems: [Item] {
        guard !searchText.isEmpty else { return items }
        return items.filter { $0.name.localizedStandardContains(searchText) }
    }

    var body: some View {
        NavigationStack {
            List(filteredItems) { item in
                ItemRow(item: item)
            }
            .overlay {
                if filteredItems.isEmpty && !searchText.isEmpty {
                    ContentUnavailableView.search(text: searchText)
                }
            }
            .searchable(text: $searchText, prompt: "Search items")
            .searchSuggestions {
                ForEach(searchSuggestions, id: \.self) { suggestion in
                    Text(suggestion)
                        .searchCompletion(suggestion)
                }
            }
            .navigationTitle("Items")
        }
    }
}
```

## Forms and Input

### Settings Form

```swift
struct SettingsView: View {
    @AppStorage("notifications") private var notificationsEnabled = true
    @AppStorage("soundEnabled") private var soundEnabled = true
    @State private var selectedTheme = Theme.system
    @State private var username = ""

    private let privacyURL = URL(string: "https://example.com/privacy")

    var body: some View {
        Form {
            Section("Account") {
                TextField("Username", text: $username)
                    .textContentType(.username)
                    .autocorrectionDisabled()
            }

            Section("Preferences") {
                Toggle("Enable Notifications", isOn: $notificationsEnabled)
                Toggle("Sound Effects", isOn: $soundEnabled)

                Picker("Theme", selection: $selectedTheme) {
                    ForEach(Theme.allCases) { theme in
                        Text(theme.rawValue).tag(theme)
                    }
                }
            }

            Section("About") {
                LabeledContent("Version", value: "1.0.0")

                if let privacyURL {
                    Link("Privacy Policy", destination: privacyURL)
                }
            }
        }
        .navigationTitle("Settings")
    }
}
```

### Validated Input Field

Pair error state with text and SF Symbols rather than relying on border color alone.

```swift
struct ValidatedTextField: View {
    let title: String
    @Binding var text: String
    let errorMessage: String
    let validation: (String) -> Bool

    @State private var isValid = true
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)

            TextField(title, text: $text)
                .textFieldStyle(.roundedBorder)
                .focused($isFocused)
                .onChange(of: text) { _, newValue in
                    isValid = validation(newValue)
                }

            if !isValid && !text.isEmpty {
                Label(errorMessage, systemImage: "exclamationmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.red)
            }
        }
    }
}
```

## Buttons, Semantic Roles, and Menus

### Liquid Glass and Standard Button Styles (iOS 26+)

```swift
// Primary floating Liquid Glass CTA
Button("Continue") { }
    .buttonStyle(.glassProminent)
    .controlSize(.large)

// Secondary floating Liquid Glass button
Button("Cancel", role: .cancel) { }
    .buttonStyle(.glass)

// Circular Liquid Glass icon button
Button("Next", systemImage: "chevron.forward") { }
    .labelStyle(.iconOnly)
    .buttonBorderShape(.circle)
    .buttonStyle(.glass)

// Semantic modal toolbar actions (system icon and localization)
Button(role: .close) { }
Button(role: .confirm) { }

// Standard content-layer buttons (when inside cards or forms)
Button("Save") { }
    .buttonStyle(.borderedProminent)

Button("Delete", role: .destructive) { }
    .buttonStyle(.bordered)
```

### Menu and Context Menu

In iOS 27, menus default to clean label layouts; apply `.labelStyle(.titleAndIcon)` explicitly when an icon must always appear alongside text.

```swift
Menu {
    Button("Edit", systemImage: "pencil") { }
    Button("Duplicate", systemImage: "doc.on.doc") { }
    Divider()
    Button("Delete", systemImage: "trash", role: .destructive) { }
} label: {
    Label("More Options", systemImage: "ellipsis")
        .labelStyle(.iconOnly)
}

ItemCard(item: item)
    .contextMenu {
        Button("Copy", systemImage: "doc.on.doc") { }
        Button("Share", systemImage: "square.and.arrow.up") { }
    } preview: {
        ItemPreviewView(item: item)
    }
```

## Item-Bound Alerts, Confirmation Dialogs, and Sheets

### Item-Bound Alerts and Confirmation Dialogs (iOS 27+)

Bind `.alert` and `.confirmationDialog` directly to an optional item (`Binding<Item?>`). Presenting and resetting to `nil` on dismissal happen automatically without a separate `Bool` flag.

```swift
struct ItemBoundDialogView: View {
    @State private var itemToDelete: Item?
    @State private var activeError: AppError?

    var body: some View {
        VStack(spacing: 12) {
            Button("Delete Item", role: .destructive) {
                itemToDelete = sampleItem
            }

            Button("Trigger Error") {
                activeError = AppError(message: "Unable to reach the server.")
            }
        }
        .confirmationDialog(
            "Delete Item",
            item: $itemToDelete,
            titleVisibility: .visible
        ) { item in
            Button("Delete \(item.name)", role: .destructive) {
                delete(item)
            }
            Button("Cancel", role: .cancel) { }
        } message: { item in
            Text("Deleting \(item.name) cannot be undone.")
        }
        .alert("Request Failed", item: $activeError) { error in
            Button("Retry") {
                retry(after: error)
            }
            Button("OK", role: .cancel) { }
        } message: { error in
            Text(error.message)
        }
    }

    private func delete(_ item: Item) { /* ... */ }
    private func retry(after error: AppError) { /* ... */ }
}
```

## Loading, Progress, and Async Content

### Progress Indicators and Liquid Glass HUD

Prefer `.controlSize(.large)` over `.scaleEffect(...)` on `ProgressView`, and use `.glassEffect` for floating HUD overlays.

```swift
// Indeterminate progress
ProgressView()
    .controlSize(.large)

// Determinate progress
ProgressView(value: downloadProgress, total: 1.0) {
    Text("Downloading...")
} currentValueLabel: {
    Text(downloadProgress, format: .percent.precision(.fractionLength(0)))
}

// Floating Liquid Glass loading HUD
struct LoadingOverlay: View {
    let message: String

    var body: some View {
        VStack(spacing: 12) {
            ProgressView()
                .controlSize(.large)
            Text(message)
                .font(.subheadline)
        }
        .padding(24)
        .glassEffect(.regular, in: .rect(corners: .concentric))
    }
}
```

### Idiomatic Skeleton Loading (`.redacted`)

Use `.redacted(reason: .placeholder)` on your real row view so placeholder geometry automatically tracks Dynamic Type and layout changes.

```swift
struct RedactedFeedRow: View {
    let item: Item
    let isLoading: Bool

    var body: some View {
        ItemRow(item: item)
            .redacted(reason: isLoading ? .placeholder : [])
            .disabled(isLoading)
    }
}
```

### `AsyncImage` with Built-In HTTP Caching and Custom `URLSession` (iOS 27+)

In iOS 27, `AsyncImage` honors standard HTTP cache headers automatically. Inject a custom `URLSession` (for custom `URLCache`, timeouts, or auth headers) with `.asyncImageURLSession(_:)`.

```swift
struct AvatarImage: View {
    let imageURL: URL?

    var body: some View {
        AsyncImage(url: imageURL) { phase in
            switch phase {
            case .empty:
                ProgressView()
            case .success(let image):
                image
                    .resizable()
                    .scaledToFill()
            case .failure:
                Image(systemName: "photo")
                    .foregroundStyle(.secondary)
            @unknown default:
                EmptyView()
            }
        }
        .frame(width: 88, height: 88)
        .clipShape(ConcentricRectangle())
    }
}

// Attach a tailored URLSession to any parent view subtree (iOS 27+)
struct MediaGalleryContainer: View {
    let authenticatedSession: URLSession

    var body: some View {
        MediaGalleryView()
            .asyncImageURLSession(authenticatedSession)
    }
}
```

### Task-Based Async Loading

```swift
struct AsyncContentView: View {
    let api: ItemsAPI
    @State private var items: [Item] = []
    @State private var isLoading = true
    @State private var loadError: Error?

    var body: some View {
        Group {
            if isLoading {
                ProgressView("Loading...")
            } else if let loadError {
                ContentUnavailableView {
                    Label("Failed to Load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(loadError.localizedDescription)
                } actions: {
                    Button("Try Again") {
                        Task { await loadItems() }
                    }
                    .buttonStyle(.glassProminent)
                }
            } else if items.isEmpty {
                ContentUnavailableView(
                    "No Items",
                    systemImage: "tray",
                    description: Text("Add your first item to get started.")
                )
            } else {
                List(items) { item in
                    ItemRow(item: item)
                }
            }
        }
        .task {
            await loadItems()
        }
    }

    private func loadItems() async {
        isLoading = true
        loadError = nil
        defer { isLoading = false }

        do {
            items = try await api.fetchItems()
        } catch is CancellationError {
            return
        } catch {
            loadError = error
        }
    }
}
```

## Animations, Transitions, and Reduce Motion

### Modern Springs and the `Transition` Protocol

Prefer `.spring(duration:bounce:)` or presets (`.snappy`, `.smooth`, `.bouncy`) over legacy `response`/`dampingFraction`, and conform to `Transition` for reusable custom transitions. Always honor `@Environment(\.accessibilityReduceMotion)` for looping or large spatial animations.

```swift
struct ScaleAndFadeTransition: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .opacity(phase.isIdentity ? 1 : 0)
            .scaleEffect(phase.isIdentity ? 1 : 0.88)
    }
}

struct AnimatedCard: View {
    @State private var isExpanded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? .default : .spring(duration: 0.35, bounce: 0.25)) {
                isExpanded.toggle()
            }
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text("Tap to expand")
                    .font(.headline)

                if isExpanded {
                    Text("Additional content here")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .transition(ScaleAndFadeTransition())
                }
            }
            .padding()
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: ConcentricRectangle())
        }
        .buttonStyle(.plain)
    }
}

// SF Symbols 7 path-tracing draw transition (iOS 26+)
struct StatusBadge: View {
    let isVerified: Bool

    var body: some View {
        if isVerified {
            Image(systemName: "checkmark.seal.fill")
                .foregroundStyle(.green)
                .transition(.symbolEffect(.drawOn))
        }
    }
}
```

## Gestures

### Drag Gesture

```swift
struct DraggableCard: View {
    @State private var offset = CGSize.zero
    @State private var isDragging = false

    var body: some View {
        ConcentricRectangle()
            .fill(.tint)
            .frame(width: 200, height: 150)
            .offset(offset)
            .scaleEffect(isDragging ? 1.04 : 1.0)
            .gesture(
                DragGesture()
                    .onChanged { value in
                        offset = value.translation
                        isDragging = true
                    }
                    .onEnded { _ in
                        withAnimation(.snappy) {
                            offset = .zero
                            isDragging = false
                        }
                    }
            )
    }
}
```

### Simultaneous Gestures (`MagnifyGesture` + Double Tap)

Use **`MagnifyGesture()`** (replaces deprecated `MagnificationGesture`) and attach secondary gestures with **`.simultaneousGesture(...)`** so both gestures are recognized together.

```swift
struct ZoomableImage: View {
    @State private var settledScale: CGFloat = 1.0
    @State private var activeMagnification: CGFloat = 1.0

    var body: some View {
        Image("photo")
            .resizable()
            .scaledToFit()
            .scaleEffect(settledScale * activeMagnification)
            .gesture(
                MagnifyGesture()
                    .onChanged { value in
                        activeMagnification = value.magnification
                    }
                    .onEnded { value in
                        settledScale = max(1.0, min(settledScale * value.magnification, 4.0))
                        activeMagnification = 1.0
                    }
            )
            .simultaneousGesture(
                TapGesture(count: 2)
                    .onEnded {
                        withAnimation(.snappy) {
                            settledScale = 1.0
                            activeMagnification = 1.0
                        }
                    }
            )
    }
}
```

## Document-Based Apps (iOS 27+)

For new document-based SwiftUI apps, prefer the iOS 27 **`ReadableDocument`**, **`WritableDocument`**, and **`Document`** protocols paired with `@Observable` reference types rather than legacy `FileDocument`. They support incremental async disk I/O and Foundation progress reporting without reconstructing the entire document model on each edit.

## Swift 6.4 Patterns in SwiftUI Codebases

```swift
// 1. Unified Apple platform availability (Swift 6.4)
@available(anyAppleOS 27, *)
func configureModernDocumentPipeline() { /* ... */ }

// 2. Async cleanup with await inside defer (Swift 6.4)
func syncRemoteRecords(using client: SyncClient) async throws {
    let session = try await client.openSession()
    defer {
        await session.close()
    }
    try await session.uploadPendingChanges()
}

// 3. Optional opaque and existential types without parentheses (Swift 6.4)
func makeOptionalBadge(show: Bool) -> some View? {
    show ? Image(systemName: "star.fill") : nil
}
```
