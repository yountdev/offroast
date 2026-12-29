---
name: mobile-ios-design
description: Master Apple's modern iOS/iPadOS 27.3 Human Interface Guidelines (Liquid Glass), SwiftUI, and Swift 6.4 patterns for building native Apple platform apps. Use when designing iOS interfaces, implementing SwiftUI views, or ensuring apps follow current HIG and Xcode 27.3 standards.
---

# iOS Mobile Design (iOS 27.3 / Swift 6.4)

Build polished, native iOS and iPadOS applications aligned with Apple's **Liquid Glass Human Interface Guidelines**, **SwiftUI (iOS 27.3)**, and **Swift 6.4 (Xcode 27.3)**.

## Target Baseline

- **OS / SDK:** iOS 27.3 and iPadOS 27.3 (building on the iOS 26 Liquid Glass architecture)
- **Toolchain:** Xcode 27.3 with Swift 6.4
- **Reference Docs:**
  - [hig-patterns.md](references/hig-patterns.md): Liquid Glass rules, concentric geometry, typography, color, toolbars, search, haptics, and accessibility
  - [ios-navigation.md](references/ios-navigation.md): `NavigationStack`, `NavigationSplitView`, `TabView` (search role, minimize behavior, bottom accessories), sheets, zoom morphing, deep links, and `@Observable` routers
  - [swiftui-components.md](references/swiftui-components.md): Lists, iOS 27 universal reordering and `ScrollView` swipe actions, forms, Liquid Glass buttons, item-bound alerts/dialogs, `AsyncImage` sessions, animations, gestures, and Swift 6.4 patterns

## When to Use This Skill

- Designing iOS and iPadOS interfaces following the Liquid Glass HIG
- Writing modern SwiftUI views, layouts, and controls with Swift 6.4 concurrency
- Implementing navigation (`NavigationStack`, `NavigationSplitView`, `TabView`, sheets, zoom transitions)
- Building adaptive layouts for resizable iPhone apps and iPadOS freeform windows
- Applying SF Symbols (through SF Symbols 7), Dynamic Type, semantic colors, and accessibility

## Core Concepts

### 1. Human Interface Guidelines Principles (Liquid Glass)

Apple's current HIG is organized around three pillars:

- **Hierarchy:** Interactive controls and navigation float on a translucent **Liquid Glass** layer above the app's content. Keep content on the base layer so actions and content never compete.
- **Harmony:** Controls adapt optically to surrounding content, scroll position, lighting, and concentric device/container curvature.
- **Consistency:** Rely on native SwiftUI containers and controls so bars, buttons, sheets, and sidebars inherit system Liquid Glass behavior automatically across platforms.

**Critical Liquid Glass Rule:** Reserve Liquid Glass strictly for **floating navigation and controls** (tab bars, toolbars, sidebars, floating action controls, sheets, popovers). **Never** apply `.glassEffect()` to content surfaces such as list rows, content cards, or media containers.

**Platform Considerations:**

- **iOS 27:** Touch-first, 44 x 44 pt minimum tap targets, bottom-reachable controls and search, and native app resizability (supporting iPad multitasking and iPhone Mirroring).
- **iPadOS 27:** Freeform resizable windowing (traffic-light window controls, tiling, Exposé, top menu bar) alongside Slide Over and split snapping, plus pointer, keyboard, and Apple Pencil input. Respond to continuous window resizing and window focus state (`@Environment(\.appearsActive)`).
- **visionOS:** Spatial glass surfaces, eye and hand input, 60 x 60 pt minimum tap targets.

### 2. Modern Swift 6.4 and SwiftUI State Essentials

- **Observation (`@Observable` + `@State`):** Prefer `@Observable` classes over `ObservableObject`/`@Published`. In iOS 27, `@State` uses macro-backed lazy initialization for classes when initialized inline, running once per view identity:
  ```swift
  @Observable
  @MainActor
  final class FeedModel {
      var items: [Item] = []
  }

  struct FeedView: View {
      @State private var model = FeedModel()
      var body: some View { /* ... */ }
  }
  ```
- **Concurrency (Swift 6.4):** Annotate UI-bound models with `@MainActor` (or rely on module-wide default `@MainActor` isolation when enabled in Xcode 27). Use `.task` and `Task.sleep(for:)` instead of `DispatchQueue.main.asyncAfter`.
- **Swift 6.4 Language Conveniences:**
  - Unified cross-platform availability: `@available(anyAppleOS 27, *)`
  - Async cleanup: `await` is supported directly inside `defer` blocks
  - Optional opaque/existential types without parentheses: `some View?`
  - Fine-grained warning control: `@diagnose`
- **Document-Based Apps (iOS 27):** Use `ReadableDocument`, `WritableDocument`, and `Document` with `@Observable` instead of legacy `FileDocument`.

### 3. Layout and Concentric Geometry

```swift
// Stack-based content layout
VStack(alignment: .leading, spacing: 12) {
    Text("Title")
        .font(.headline)
    Text("Subtitle")
        .font(.subheadline)
        .foregroundStyle(.secondary)
}

// Adaptive grid that scales smoothly across resizable windows
LazyVGrid(columns: [
    GridItem(.adaptive(minimum: 160, maximum: 220))
], spacing: 16) {
    ForEach(items) { item in
        ItemCard(item: item)
    }
}
```

Use **concentric shapes** instead of arbitrary hardcoded corner radii so inner corners align optically with their parent container or display corners:

```swift
// iOS 26+: automatically matches parent container curvature
ConcentricRectangle()
    .fill(.tint.opacity(0.12))

// iOS 27+: read calculated concentric radii for custom drawing/layout
GeometryReader { proxy in
    let radii = proxy.concentricCornerRadii
    UnevenRoundedRectangle(cornerRadii: radii)
        .fill(.secondary.opacity(0.15))
}
```

### 4. Navigation Patterns

**`NavigationStack` (Value-Based Routing):**

```swift
struct ContentView: View {
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            List(items) { item in
                NavigationLink(value: item) {
                    ItemRow(item: item)
                }
            }
            .navigationTitle("Items")
            .navigationDestination(for: Item.self) { item in
                ItemDetailView(item: item)
            }
        }
    }
}
```

**`TabView` (iOS 18 to iOS 27):**

```swift
struct MainTabView: View {
    enum AppTab: Hashable { case home, library, search, profile }
    @State private var selectedTab: AppTab = .home

    var body: some View {
        TabView(selection: $selectedTab) {
            Tab("Home", systemImage: "house", value: .home) {
                NavigationStack { HomeView() }
            }
            Tab("Library", systemImage: "books.vertical", value: .library) {
                NavigationStack { LibraryView() }
            }
            // Dedicated search role renders as the system floating search tab
            Tab("Search", systemImage: "magnifyingglass", value: .search, role: .search) {
                NavigationStack { SearchView() }
            }
            Tab("Profile", systemImage: "person", value: .profile) {
                NavigationStack { ProfileView() }
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .tabViewStyle(.sidebarAdaptable)
    }
}
```

### 5. Liquid Glass Controls and Visual Design

```swift
// Standard Liquid Glass buttons (iOS 26+)
HStack(spacing: 12) {
    Button("Cancel", role: .cancel) { }
        .buttonStyle(.glass)

    Button("Continue") { }
        .buttonStyle(.glassProminent)
}

// Grouped floating custom controls that blend and morph smoothly
GlassEffectContainer(spacing: 16) {
    HStack(spacing: 16) {
        Button("Share", systemImage: "square.and.arrow.up") { }
            .labelStyle(.iconOnly)
            .padding(12)
            .glassEffect(.regular.interactive(), in: .circle)

        Button("Bookmark", systemImage: "bookmark") { }
            .labelStyle(.iconOnly)
            .padding(12)
            .glassEffect(.regular.interactive(), in: .circle)
    }
}
```

- Use `.regular` for standard floating controls, `.clear` only for small controls over media (paired with a dark dimming scrim when backgrounds are bright), and `.identity` to disable glass conditionally.
- When **Reduce Transparency** or **Increase Contrast** is enabled, the system automatically replaces Liquid Glass refraction with opaque high-contrast fills.

### 6. SF Symbols (Through SF Symbols 7) and Dynamic Type

```swift
// Rendering modes and variable fill
Image(systemName: "cloud.sun.fill")
    .symbolRenderingMode(.multicolor)

Image(systemName: "speaker.wave.3.fill", variableValue: volume)

// Discrete and continuous effects (iOS 17 to iOS 26+)
Image(systemName: "bell.fill")
    .symbolEffect(.bounce, value: notificationCount)

Image(systemName: "sparkles")
    .symbolEffect(.wiggle, value: refreshToken)

// Path-tracing draw animation (SF Symbols 7 / iOS 26+)
Image(systemName: "checkmark.circle.fill")
    .symbolEffect(.drawOn.byLayer, isActive: isCompleted)

// Dynamic Type: semantic styles and scaling custom fonts
Text("Body text scales with user accessibility preferences")
    .font(.body)

Text("Custom font that respects Dynamic Type")
    .font(.custom("Avenir Next", size: 17, relativeTo: .body))
```

## Quick Start Component

A content-layer card following current HIG rules (semantic surface fill, concentric corners, RTL-safe `chevron.forward`, no Liquid Glass on content, no dark drop shadow):

```swift
import SwiftUI

struct FeatureCard: View {
    let title: String
    let description: String
    let systemImage: String

    var body: some View {
        HStack(spacing: 16) {
            Image(systemName: systemImage)
                .font(.title2)
                .foregroundStyle(.tint)
                .frame(width: 44, height: 44)
                .background(.tint.opacity(0.12), in: .circle)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                Text(description)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }

            Spacer(minLength: 8)

            Image(systemName: "chevron.forward")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding()
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: ConcentricRectangle())
        .accessibilityElement(children: .combine)
    }
}
```

Wrap `FeatureCard` inside a `Button` or `NavigationLink` so VoiceOver announces it as an interactive control automatically.

## Avoid Legacy and Deprecated APIs

| Do Not Use | Use Instead |
| :--- | :--- |
| `.tabItem { ... }.tag(...)` (deprecated) | `Tab("Title", systemImage: ..., value: ...)` and `Tab(..., role: .search)` |
| `MagnificationGesture()` (deprecated) | `MagnifyGesture()` (`value.magnification`) |
| `ObservableObject`, `@StateObject`, `@EnvironmentObject` | `@Observable`, `@State`, `.environment(...)`, `@Environment(Type.self)`, `@Bindable` |
| `UIImpactFeedbackGenerator` / UIKit haptics | `.sensoryFeedback(_:trigger:)` |
| `DispatchQueue.main.asyncAfter` in views | `.task` / `.task(id:)` with `try? await Task.sleep(for:)` |
| `Section(header: Text(...))` | `Section("Title") { ... }` or `Section { ... } header: { ... }` |
| Forced `.toolbarBackground(.visible)` and toolbar `Spacer()` | Native Liquid Glass toolbars with `ToolbarSpacer(.flexible / .fixed)` |
| Hardcoded `.presentationCornerRadius(...)` on standard sheets | Default system concentric sheet geometry |
| `onContinueUserActivity(NSUserActivityTypeBrowsingWeb)` for Universal Links | `.onOpenURL { url in ... }` |
| `FileDocument` for new document apps | `ReadableDocument` / `WritableDocument` / `Document` (iOS 27) |
| `.glassEffect()` on cards or list rows | Semantic background fills on content; Liquid Glass only on floating controls |

## Best Practices

1. **Separate Controls from Content:** Keep Liquid Glass on floating navigation and controls; use semantic fills for content surfaces.
2. **Use Semantic Roles and System Components:** Use `Button(role: .close)`, `Button(role: .confirm)`, `Tab(role: .search)`, and standard toolbars so the OS handles styling, icons, and accessibility.
3. **Design for Continuous Resizing:** Prefer adaptive grids, `ConcentricRectangle`, and `@Environment(\.appearsActive)` over hardcoded device widths or binary iPad assumptions.
4. **Respect Safe Areas and Scroll Edges:** Use `.safeAreaBar(edge:)` + `.scrollEdgeEffectStyle` for floating edge bars over scrolling views, and `.safeAreaInset` for opaque pinned banners.
5. **Support Accessibility by Default:** Maintain 44 x 44 pt minimum tap targets, semantic Dynamic Type fonts, localized `.formatted()` strings, VoiceOver labels on real interactive controls, and checks for `accessibilityReduceMotion`.
6. **Follow Swift 6.4 Concurrency Rules:** Isolate UI state to `@MainActor`, initialize `@Observable` classes inline with `@State`, and cancel async work via `.task` rather than untracked detached tasks.
7. **Test on Physical Hardware:** Verify Liquid Glass legibility, Reduce Transparency/Increase Contrast fallbacks, Dynamic Type accessibility sizes (AX1 to AX5), VoiceOver, and haptics on real devices.
