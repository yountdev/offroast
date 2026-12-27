import SwiftUI
import UIKit

/// Schibsted Grotesk is DESIGN.md's one typeface. Members can switch to the system font in Settings.
enum Typeface: String, CaseIterable, Identifiable {
    case brand, system

    static let storageKey = "typeface"
    var id: Self { self }

    var title: LocalizedStringResource {
        switch self {
        case .brand: "Schibsted Grotesk"
        case .system: "System"
        }
    }

    static var current: Typeface {
        UserDefaults.standard.string(forKey: storageKey).flatMap(Typeface.init) ?? .brand
    }

    func font(_ style: Font.TextStyle) -> Font {
        switch self {
        case .system:
            return .system(style)
        case .brand:
            // Apple's text-style sizes, so Dynamic Type scales the face like the system font.
            let font = Font.custom("SchibstedGrotesk-Regular", size: Self.size(for: style), relativeTo: style)
            return style == .headline ? font.weight(.semibold) : font
        }
    }

    /// Navigation titles come from UIKit, so they take the face through appearance: 700 for page titles, 600 inline.
    /// Bars made after this call pick it up.
    func styleNavigationBars() {
        let bar = UINavigationBar.appearance()
        switch self {
        case .system:
            bar.largeTitleTextAttributes = nil
            bar.titleTextAttributes = nil
        case .brand:
            bar.largeTitleTextAttributes = [.font: Self.uiFont(.largeTitle, weight: .bold)]
            bar.titleTextAttributes = [.font: Self.uiFont(.headline, weight: .semibold)]
        }
    }

    /// Apple's text-style sizes, less how much wider Schibsted sets than SF at each size (measured on sample UI text),
    /// so a line of brand text takes the same room as the system font's.
    private static func size(for style: Font.TextStyle) -> CGFloat {
        switch style {
        case .extraLargeTitle: 33
        case .largeTitle: 31.5
        case .title, .extraLargeTitle2: 26
        case .title2: 20.5
        case .title3: 18.75
        case .headline, .body: 16.5
        case .callout: 15.75
        case .subheadline: 14.85
        case .footnote: 13
        case .caption: 12
        case .caption2: 11
        @unknown default: 17
        }
    }

    private static func uiFont(_ style: UIFont.TextStyle, weight: UIFont.Weight) -> UIFont {
        let base = UIFontDescriptor.preferredFontDescriptor(withTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)).pointSize
        let size = (base * (style == .largeTitle ? 0.926 : 0.97)).rounded(.toNearestOrEven)
        let descriptor = UIFontDescriptor(fontAttributes: [.family: "Schibsted Grotesk", .traits: [UIFontDescriptor.TraitKey.weight: weight]])
        return UIFontMetrics(forTextStyle: style).scaledFont(for: UIFont(descriptor: descriptor, size: size))
    }
}

extension EnvironmentValues {
    @Entry var typeface: Typeface = .brand
}

private struct TypefaceFont: ViewModifier {
    @Environment(\.typeface) private var typeface
    let style: Font.TextStyle
    let weight: Font.Weight?
    let monospacedDigits: Bool

    func body(content: Content) -> some View {
        var font = typeface.font(style)
        if let weight { font = font.weight(weight) }
        if monospacedDigits { font = font.monospacedDigit() }
        return content.font(font)
    }
}

extension View {
    /// The member's chosen typeface at a text style.
    func brandFont(_ style: Font.TextStyle, weight: Font.Weight? = nil, monospacedDigits: Bool = false) -> some View {
        modifier(TypefaceFont(style: style, weight: weight, monospacedDigits: monospacedDigits))
    }
}
