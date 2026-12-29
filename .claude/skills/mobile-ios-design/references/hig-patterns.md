# iOS Human Interface Guidelines Patterns (iOS 27.3)

Reference patterns aligned with Apple's **Liquid Glass HIG** (Hierarchy, Harmony, Consistency) and **SwiftUI on iOS 27.3 / iPadOS 27.3**.

## Layout, Concentric Geometry, and Safe Areas

### Standard Spacing and Concentric Shapes

Prefer concentric shapes (`ConcentricRectangle` in iOS 26+, `GeometryProxy.concentricCornerRadii` in iOS 27+) over arbitrary hardcoded corner radii so inner views align optically with parent containers and display corners.

```swift
import SwiftUI

enum LayoutMetrics {
    static let compactSpacing: CGFloat = 8
    static let standardSpacing: CGFloat = 16
    static let sectionSpacing: CGFloat = 24
    static let minimumTapTarget: CGFloat = 44
}

struct ConcentricCard<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(LayoutMetrics.standardSpacing)
            .background(
                Color(uiColor: .secondarySystemGroupedBackground),
                in: ConcentricRectangle()
            )
    }
}

// iOS 27+: read system-computed concentric radii for custom drawing
struct CustomConcentricHighlight: View {
    var body: some View {
        GeometryReader { proxy in
            UnevenRoundedRectangle(cornerRadii: proxy.concentricCornerRadii)
                .strokeBorder(.tint.opacity(0.35), lineWidth: 1)
        }
    }
}
```

### Safe Area Bars and Scroll Edge Effects (iOS 26+)

Use `.safeAreaBar(edge:)` paired with `.scrollEdgeEffectStyle(_:for:)` for floating controls over scrolling content instead of wrapping views in manual `.regularMaterial` bars.

```swift
struct SafeAreaBarView: View {
    let items: [Item]
    let onCancel: () -> Void
    let onConfirm: () -> Void

    var body: some View {
        ScrollView {
            LazyVStack(spacing: LayoutMetrics.standardSpacing) {
                ForEach(items) { item in
                    ItemRow(item: item)
                }
            }
            .padding(.horizontal)
        }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
        .safeAreaBar(edge: .bottom) {
            HStack {
                Button("Cancel", role: .cancel, action: onCancel)
                    .buttonStyle(.glass)

                Spacer()

                Button("Confirm", action: onConfirm)
                    .buttonStyle(.glassProminent)
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
        }
    }
}
```

Use `.safeAreaInset(edge:)` when pinning a solid, non-floating banner (such as an offline warning bar) that should push scroll content rather than float over a soft scroll edge blur.

### Adaptive Layouts and Multi-Window Support

Because iPadOS 26/27 supports freeform resizable windows and iOS 27 supports resizable iPhone apps, prefer adaptive column sizing and geometry-driven layouts over binary `compact` / `regular` assumptions. Respect `@Environment(\.appearsActive)` so custom chrome dims when a window loses focus.

```swift
struct AdaptiveGridView: View {
    let items: [Item]
    @Environment(\.appearsActive) private var appearsActive

    private let columns = [
        GridItem(.adaptive(minimum: 170, maximum: 240), spacing: 16)
    ]

    var body: some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(items) { item in
                    ItemCard(item: item)
                }
            }
            .padding()
        }
        .opacity(appearsActive ? 1.0 : 0.85)
    }
}
```

## Liquid Glass Material Guidelines

Liquid Glass is a real-time refractive material strictly reserved for the **floating navigation and control layer** (bars, floating toolbars, popovers, transient controls).

- **Do use Liquid Glass for:** Floating buttons, custom floating toolbars, HUD controls, and compact media overlays.
- **Do not use Liquid Glass for:** List rows, content cards, text containers, or full-bleed backgrounds.
- **Variants:**
  - `.regular` (default): Adaptive translucency for standard floating controls over scrolling content.
  - `.clear`: Small floating controls over rich media (photos, video, maps). Pair with a dark dimming scrim (around 35% opacity) when underlying media is bright.
  - `.identity`: Conditionally disables glass without breaking view identity (`.glassEffect(isFloating ? .regular : .identity)`).
- **Accessibility Fallbacks:** When **Reduce Transparency** or **Increase Contrast** is enabled, SwiftUI automatically replaces Liquid Glass refraction with high-contrast solid fills.

```swift
struct FloatingActionCluster: View {
    @Namespace private var namespace
    @State private var isExpanded = false

    var body: some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 12) {
                if isExpanded {
                    Button("Filter", systemImage: "line.3.horizontal.decrease") { }
                        .labelStyle(.iconOnly)
                        .padding(12)
                        .glassEffect(.regular.interactive(), in: .circle)
                        .glassEffectID("filter", in: namespace)

                    Button("Sort", systemImage: "arrow.up.arrow.down") { }
                        .labelStyle(.iconOnly)
                        .padding(12)
                        .glassEffect(.regular.interactive(), in: .circle)
                        .glassEffectID("sort", in: namespace)
                }

                Button(isExpanded ? "Close" : "Tools", systemImage: isExpanded ? "xmark" : "slider.horizontal.3") {
                    withAnimation(.snappy) {
                        isExpanded.toggle()
                    }
                }
                .labelStyle(.iconOnly)
                .padding(12)
                .glassEffect(.regular.interactive(), in: .circle)
                .glassEffectID("toggle", in: namespace)
            }
        }
    }
}
```

## Typography Hierarchy

Apple's system font is **San Francisco (SF Pro)**, switching automatically between SF Pro Text (19 pt and smaller) and SF Pro Display (20 pt and larger). All semantic text styles scale automatically with **Dynamic Type** across standard sizes and five Accessibility tiers (AX1 to AX5).

### HIG Default vs. Emphasized Text Styles (Default "Large" Dynamic Type)

| Text Style | Default Size / Leading | Default Weight | Emphasized Weight |
| :--- | :--- | :--- | :--- |
| `.largeTitle` | 34 pt / 41 pt | Regular | Bold |
| `.title` | 28 pt / 34 pt | Regular | Bold |
| `.title2` | 22 pt / 28 pt | Regular | Bold |
| `.title3` | 20 pt / 25 pt | Regular | Semibold |
| `.headline` | 17 pt / 22 pt | Semibold | Semibold |
| `.body` | 17 pt / 22 pt | Regular | Semibold |
| `.callout` | 16 pt / 21 pt | Regular | Semibold |
| `.subheadline` | 15 pt / 20 pt | Regular | Semibold |
| `.footnote` | 13 pt / 18 pt | Regular | Semibold |
| `.caption` | 12 pt / 16 pt | Regular | Medium |
| `.caption2` | 11 pt / 13 pt | Regular | Semibold |

```swift
// Use system semantic styles directly; add .bold() only for intentional emphasis
VStack(alignment: .leading, spacing: 6) {
    Text("Screen Heading")
        .font(.largeTitle)
        .bold()

    Text("Section Title")
        .font(.title2)
        .bold()

    Text("Body copy stays regular at 17 pt default for optimal legibility.")
        .font(.body)
}

// Custom font that scales with Dynamic Type
extension Font {
    static func customBody(_ name: String) -> Font {
        .custom(name, size: 17, relativeTo: .body)
    }

    static func customHeadline(_ name: String) -> Font {
        .custom(name, size: 17, relativeTo: .headline)
            .weight(.semibold)
    }
}
```

Avoid ultra-light, thin, or light weights for small text and never drop below 11 pt for readable content.

## Color System

### Semantic Colors and Hierarchical Styles

Prefer SwiftUI's cross-platform semantic styles (`.primary`, `.secondary`, `.tertiary`, `.quaternary`, `.background`, `.tint`) first. When you need UIKit grouped surface colors, gate them for UIKit platforms if building multiplatform targets.

```swift
// Cross-platform SwiftUI semantic styles (preferred whenever sufficient)
VStack(alignment: .leading, spacing: 4) {
    Text("Primary label").foregroundStyle(.primary)
    Text("Secondary label").foregroundStyle(.secondary)
    Text("Tertiary label").foregroundStyle(.tertiary)
}

#if canImport(UIKit)
import UIKit

extension Color {
    static let systemBackground = Color(uiColor: .systemBackground)
    static let secondarySystemBackground = Color(uiColor: .secondarySystemBackground)
    static let groupedBackground = Color(uiColor: .systemGroupedBackground)
    static let secondaryGroupedBackground = Color(uiColor: .secondarySystemGroupedBackground)
    static let separator = Color(uiColor: .separator)
}
#endif
```

### App Tint

```swift
// Apply an app-wide accent/tint at the root scene or container
ContentView()
    .tint(.indigo)
```

Reserve color tints for interactive elements and semantic status (`.green` success, `.orange` warning, `.red` destructive/error). Never rely on color alone to convey state; pair with SF Symbols or text.

## Toolbars and Search Integration

### Liquid Glass Toolbars (`ToolbarSpacer` and Semantic Button Roles)

On iOS 26+, toolbar items placed side by side automatically merge into cohesive Liquid Glass capsules. Do **not** force opaque `.toolbarBackground(.visible, ...)` overrides or insert raw `Spacer()` views inside toolbars. Use **`ToolbarSpacer`** (`.fixed` or `.flexible`) to separate capsule groups, and use **`Button(role: .close)`** / **`Button(role: .confirm)`** for standard modal actions.

```swift
struct LibraryToolbarView: View {
    let itemCount: Int
    @State private var searchText = ""

    var body: some View {
        NavigationStack {
            List {
                // Content rows
            }
            .navigationTitle("Library")
            .searchable(text: $searchText)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    EditButton()
                }

                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Filter", systemImage: "line.3.horizontal.decrease") { }
                    Button("Add", systemImage: "plus") { }
                }

                ToolbarItem(placement: .bottomBar) {
                    Button("Archive", systemImage: "archivebox") { }
                }

                ToolbarSpacer(.flexible, placement: .bottomBar)

                // System-managed search item integrated into the bottom Liquid Glass bar
                DefaultToolbarItem(kind: .search, placement: .bottomBar)

                ToolbarSpacer(.fixed, placement: .bottomBar)

                ToolbarItem(placement: .bottomBar) {
                    Button("Share", systemImage: "square.and.arrow.up") { }
                }
            }
        }
    }
}
```

### Search Placement and Scopes

Prefer `.searchable(text:placement:)` with default `.automatic` placement (or `Tab(value:role:.search)` inside a `TabView`) so iOS 27 positions search natively at the bottom on iPhone and in the toolbar/sidebar on iPad.

```swift
struct SearchableLibraryView: View {
    enum SearchScope: String, CaseIterable {
        case all, titles, notes
    }

    let items: [Item]
    @State private var searchText = ""
    @State private var searchScope: SearchScope = .all

    var body: some View {
        NavigationStack {
            List(filteredItems) { item in
                ItemRow(item: item)
            }
            .navigationTitle("Library")
            .searchable(text: $searchText, prompt: "Search library")
            .searchScopes($searchScope) {
                ForEach(SearchScope.allCases, id: \.self) { scope in
                    Text(scope.rawValue.capitalized).tag(scope)
                }
            }
        }
    }

    private var filteredItems: [Item] {
        guard !searchText.isEmpty else { return items }
        return items.filter { $0.title.localizedStandardContains(searchText) }
    }
}
```

## Sensory and Visual Feedback

### Native SwiftUI Haptics (`.sensoryFeedback`)

Use `.sensoryFeedback(_:trigger:)` instead of UIKit `UIImpactFeedbackGenerator` wrappers. It is declarative, cross-platform, and managed by the system haptic engine.

```swift
struct SubmitButton: View {
    let action: () -> Void
    @State private var submitCount = 0

    var body: some View {
        Button("Submit") {
            action()
            submitCount += 1
        }
        .buttonStyle(.glassProminent)
        .sensoryFeedback(.success, trigger: submitCount)
    }
}
```

Common feedback values: `.success`, `.warning`, `.error`, `.selection`, `.increase`, `.decrease`, `.impact(weight:intensity:)`. Use sensory feedback sparingly for meaningful state transitions.

### Structured Concurrency Visual Feedback

Use `.task(id:)` with `Task.sleep(for:)` instead of `DispatchQueue.main.asyncAfter` so timed UI feedback cancels cleanly if the user taps again or leaves the screen.

```swift
struct FeedbackButton: View {
    let title: String
    let action: () -> Void
    @State private var showSuccess = false

    var body: some View {
        Button {
            action()
            withAnimation(.snappy) {
                showSuccess = true
            }
        } label: {
            Label(
                showSuccess ? "Saved" : title,
                systemImage: showSuccess ? "checkmark.circle.fill" : "square.and.arrow.down"
            )
            .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.glassProminent)
        .sensoryFeedback(.success, trigger: showSuccess) { _, newValue in
            newValue
        }
        .task(id: showSuccess) {
            guard showSuccess else { return }
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            withAnimation(.snappy) {
                showSuccess = false
            }
        }
    }
}
```

## Accessibility

### Minimum Tap Targets and Real Interactive Controls

- Every tappable control must have a hit target of at least **44 x 44 pt** on iOS and iPadOS (**60 x 60 pt** on visionOS).
- Use real `Button` or `NavigationLink` containers rather than faking `.accessibilityAddTraits(.isButton)` on a plain `VStack`.
- Format numbers with `.formatted()` / `format:` rather than C-style `%f` specifiers so output is localized and read naturally by VoiceOver.

```swift
struct AccessibleItemButton: View {
    let item: Item
    let onSelect: () -> Void

    var body: some View {
        Button(action: onSelect) {
            VStack(alignment: .leading, spacing: 8) {
                Text(item.title)
                    .font(.headline)
                Text(item.subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                HStack(spacing: 4) {
                    Image(systemName: "star.fill")
                        .foregroundStyle(.orange)
                        .accessibilityHidden(true)
                    Text(item.rating, format: .number.precision(.fractionLength(1)))
                }
                .font(.subheadline)
            }
            .frame(maxWidth: .infinity, minHeight: LayoutMetrics.minimumTapTarget, alignment: .leading)
            .padding()
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: ConcentricRectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(item.title), \(item.subtitle)")
        .accessibilityValue(
            "Rated \(item.rating.formatted(.number.precision(.fractionLength(1)))) out of 5 stars"
        )
        .accessibilityHint("Opens item details")
    }
}
```

### Dynamic Type Reflow

Use `AnyLayout` to transition smoothly between horizontal and vertical layouts at accessibility text sizes (`AX1` to `AX5`) without destroying view identity.

```swift
struct DynamicTypeRow: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))

        layout {
            Label("Documents", systemImage: "folder")
            if !dynamicTypeSize.isAccessibilitySize {
                Spacer()
            }
            Text(12, format: .number)
                .foregroundStyle(.secondary)
        }
    }
}
```

## Error and Empty States

Use `ContentUnavailableView` for empty states, search zero-results (`ContentUnavailableView.search`), and recoverable errors.

```swift
struct ErrorStateView: View {
    let error: Error
    let retryAction: () async -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Unable to Load", systemImage: "exclamationmark.triangle")
        } description: {
            Text(error.localizedDescription)
        } actions: {
            Button("Try Again") {
                Task { await retryAction() }
            }
            .buttonStyle(.glassProminent)
        }
    }
}

struct EmptyStateView: View {
    let title: String
    let description: String
    let systemImage: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: systemImage)
        } description: {
            Text(description)
        } actions: {
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(.glassProminent)
            }
        }
    }
}
```
