import SwiftUI

/// Light, dark or following the iPhone. Stored on the device.
enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark

    static let storageKey = "appearance"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

extension View {
    /// Rows and separators in the system's grouped colors. Apply inside a List or Form.
    func warmRows() -> some View {
        listRowBackground(Color.surface)
            .listRowSeparatorTint(.hairline)
            .listSectionSeparatorTint(.hairline)
    }

    /// The system's grouped background behind a List or Form.
    func warmBackground() -> some View {
        scrollContentBackground(.hidden)
            // Room for the last row to clear the floating tab bar.
            .contentMargins(.bottom, 32, for: .scrollContent)
            .labeledContentStyle(WarmValueStyle())
            .background(Color.canvas)
    }

    /// The same background behind a screen that isn't a List or Form.
    func canvasBackground() -> some View {
        background(Color.canvas.ignoresSafeArea())
    }

    /// The row color behind a custom card or field.
    func surfaceBackground<S: Shape>(in shape: S) -> some View {
        background(Color.surface, in: shape)
    }
}

/// The accent color, stored on the device: Apple's system colors, and a deeper brown by default.
nonisolated enum AccentChoice: String, CaseIterable, Identifiable, Sendable {
    case brand, red, orange, yellow, green, mint, teal, cyan, blue, indigo, purple, pink, graphite

    static let storageKey = "accent"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .brand: "Brown"
        case .red: "Red"
        case .orange: "Orange"
        case .yellow: "Yellow"
        case .green: "Green"
        case .mint: "Mint"
        case .teal: "Teal"
        case .cyan: "Cyan"
        case .blue: "Blue"
        case .indigo: "Indigo"
        case .purple: "Purple"
        case .pink: "Pink"
        case .graphite: "Gray"
        }
    }

    /// Text, links, controls and the tab bar.
    var tint: Color {
        switch self {
        // Darker than the system brown, which reads as too pale.
        case .brand:
            Color(uiColor: UIColor { @Sendable in UIColor(hex: $0.userInterfaceStyle == .dark ? 0xA87B5C : 0x7B553C) })
        case .red: .red
        case .orange: .orange
        case .yellow: .yellow
        case .green: .green
        case .mint: .mint
        case .teal: .teal
        case .cyan: .cyan
        case .blue: .blue
        case .indigo: .indigo
        case .purple: .purple
        case .pink: .pink
        case .graphite: .gray
        }
    }

    /// Filled buttons and selection marks.
    var fill: Color { tint }

    /// Text on the fill. White is unreadable on the three palest system colors.
    var onFill: Color {
        switch self {
        case .yellow, .mint, .cyan: .black
        default: .white
        }
    }
}

private nonisolated struct AccentKey: EnvironmentKey {
    static let defaultValue = AccentChoice.brand
}

extension EnvironmentValues {
    // A hand-written key: @Entry's key would be main-actor isolated, and ShapeStyle resolves off the main actor.
    nonisolated var accent: AccentChoice {
        get { self[AccentKey.self] }
        set { self[AccentKey.self] = newValue }
    }
}

/// The chosen accent's fill, resolved from the environment so views follow the setting.
struct AccentFillStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> Color.Resolved {
        environment.accent.fill.resolve(in: environment)
    }
}

extension ShapeStyle where Self == AccentFillStyle {
    static var accentFill: AccentFillStyle { AccentFillStyle() }
}

/// Text on the accent fill.
struct OnAccentStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> Color.Resolved {
        environment.accent.onFill.resolve(in: environment)
    }
}

extension ShapeStyle where Self == OnAccentStyle {
    static var onAccent: OnAccentStyle { OnAccentStyle() }
}

private struct AccentFillTint: ViewModifier {
    @Environment(\.accent) private var accent
    func body(content: Content) -> some View { content.tint(accent.fill) }
}

extension View {
    /// Tints a prominent control with the chosen accent's fill.
    func accentFillTint() -> some View { modifier(AccentFillTint()) }
}
