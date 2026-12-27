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
                .labeledContentStyle(WarmValueStyle())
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

/// The accent color, stored on the device. Off Roast brown is the default. The rest are hues
/// that can't be mistaken for a bag's state (blue, purple, green) or a destructive action (red),
/// deep enough that white text on them and accent text on a light canvas both read well.
nonisolated enum AccentChoice: String, CaseIterable, Identifiable, Sendable {
    case brand, pink, graphite

    static let storageKey = "accent"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .brand: "Off Roast Brown"
        case .pink: "Pink"
        case .graphite: "Graphite"
        }
    }

    /// Text, links and controls.
    var tint: Color {
        switch self {
        case .brand: .accentColor
        case .pink: .adaptive(light: Self.deepPink, dark: .systemPink)
        case .graphite: .adaptive(light: Self.deepGraphite, dark: .systemGray)
        }
    }

    /// Filled buttons and selection marks.
    var fill: Color {
        switch self {
        case .brand: Color("BrandFill")
        case .pink: Color(uiColor: Self.deepPink)
        case .graphite: Color(uiColor: Self.deepGraphite)
        }
    }

    private static let deepPink = UIColor(red: 0.82, green: 0.07, blue: 0.29, alpha: 1)
    private static let deepGraphite = UIColor(red: 0.39, green: 0.39, blue: 0.41, alpha: 1)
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

extension ShapeStyle where Self == Color {
    /// Text on the accent fill, in both themes. The system's own prominent buttons use white too.
    static var onAccent: Color { .white }
}

private nonisolated extension Color {
    static func adaptive(light: UIColor, dark: UIColor) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}

private struct AccentFillTint: ViewModifier {
    @Environment(\.accent) private var accent
    func body(content: Content) -> some View { content.tint(accent.fill) }
}

extension View {
    /// Tints a prominent control with the chosen accent's fill.
    func accentFillTint() -> some View { modifier(AccentFillTint()) }
}
