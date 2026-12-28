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

/// The accent color, stored on the device. Off Roast brown is the default. Each light value is deep
/// enough that white text on it and accent text on a light canvas both read well.
nonisolated enum AccentChoice: String, CaseIterable, Identifiable, Sendable {
    case brand, red, orange, green, teal, blue, indigo, purple, pink, graphite

    static let storageKey = "accent"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .brand: "Off Roast Brown"
        case .red: "Red"
        case .orange: "Orange"
        case .green: "Green"
        case .teal: "Teal"
        case .blue: "Blue"
        case .indigo: "Indigo"
        case .purple: "Purple"
        case .pink: "Pink"
        case .graphite: "Graphite"
        }
    }

    /// Light and dark hues. The brand's come from the asset catalog.
    private var hues: (light: UInt32, dark: UInt32)? {
        switch self {
        case .brand: nil
        case .red: (0xB3261E, 0xFF6961)
        case .orange: (0xA84B00, 0xFF9F0A)
        case .green: (0x1F7A47, 0x4FD08A)
        case .teal: (0x00707A, 0x40C8D0)
        case .blue: (0x1D5FB0, 0x64A8FF)
        case .indigo: (0x4B45C6, 0x8F8BFF)
        case .purple: (0x7A3DB8, 0xC08BF0)
        case .pink: (0xD1124A, 0xFF5C8A)
        case .graphite: (0x636368, 0x98989D)
        }
    }

    /// Text, links and controls.
    var tint: Color {
        guard let hues else { return .accentColor }
        return .adaptive(light: UIColor(hex: hues.light), dark: UIColor(hex: hues.dark))
    }

    /// Filled buttons and selection marks, which carry white text in both themes.
    var fill: Color {
        guard let hues else { return Color("BrandFill") }
        return Color(uiColor: UIColor(hex: hues.light))
    }
}

private nonisolated extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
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
