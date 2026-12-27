import SwiftUI

/// Light, dark or following the iPhone. Stored on the device.
enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark

    static let storageKey = "appearance"
    /// True black behind dark mode instead of DESIGN.md's warm charcoal, for OLED screens.
    static let pureBlackKey = "pureBlack"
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

/// The canvas and row surface, with the pure black option applied in dark mode.
struct Palette {
    let isPureBlack: Bool

    var canvas: Color { isPureBlack ? .black : .canvas }
    var surface: Color { isPureBlack ? Color(white: 0.1) : .surface }
}

private struct PaletteReader<Content: View>: View {
    @Environment(\.colorScheme) private var colorScheme
    @AppStorage(Appearance.pureBlackKey) private var pureBlack = false
    @ViewBuilder let content: (Palette) -> Content

    var body: some View {
        content(Palette(isPureBlack: pureBlack && colorScheme == .dark))
    }
}

extension View {
    /// Rows on the warm surface with warm hairlines (DESIGN.md's Warm Neutral Rule). Apply inside a List or Form.
    func warmRows() -> some View {
        PaletteReader { palette in
            self.listRowBackground(palette.surface)
                .listRowSeparatorTint(.hairline)
                .listSectionSeparatorTint(.hairline)
        }
    }

    /// The warm canvas behind a List or Form, replacing the cool system grouped background.
    func warmBackground() -> some View {
        PaletteReader { palette in
            self.scrollContentBackground(.hidden)
                .background(palette.canvas)
        }
    }

    /// The canvas color behind a screen that isn't a List or Form.
    func canvasBackground() -> some View {
        PaletteReader { palette in
            self.background(palette.canvas.ignoresSafeArea())
        }
    }

    /// The row surface color behind a custom card or field.
    func surfaceBackground<S: Shape>(in shape: S) -> some View {
        PaletteReader { palette in
            self.background(palette.surface, in: shape)
        }
    }
}

/// The accent color, stored on the device. Off Roast brown is the default; the rest are iOS's system colors.
nonisolated enum AccentChoice: String, CaseIterable, Identifiable, Sendable {
    case brand, blue, indigo, purple, pink, red, orange, green, graphite

    static let storageKey = "accent"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .brand: "Off Roast Brown"
        case .blue: "Blue"
        case .indigo: "Indigo"
        case .purple: "Purple"
        case .pink: "Pink"
        case .red: "Red"
        case .orange: "Orange"
        case .green: "Green"
        case .graphite: "Graphite"
        }
    }

    /// Text, links and controls.
    var tint: Color {
        switch self {
        case .brand: .accentColor
        default: fill
        }
    }

    /// Filled buttons and selection marks.
    var fill: Color {
        switch self {
        case .brand: Color("BrandFill")
        case .blue: .blue
        case .indigo: .indigo
        case .purple: .purple
        case .pink: .pink
        case .red: .red
        case .orange: .orange
        case .green: .green
        case .graphite: .gray
        }
    }

    /// Text on `fill`.
    var onFill: Color {
        self == .brand ? Color("OnBrandFill") : .white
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

/// Text on the accent fill.
struct OnAccentStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> Color.Resolved {
        environment.accent.onFill.resolve(in: environment)
    }
}

extension ShapeStyle where Self == AccentFillStyle {
    static var accentFill: AccentFillStyle { AccentFillStyle() }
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
