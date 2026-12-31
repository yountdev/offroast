import SwiftUI
import UIKit

/// The system font by default. Members can switch to Schibsted Grotesk, the website's typeface, in Settings.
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
        UserDefaults.standard.string(forKey: storageKey).flatMap(Typeface.init) ?? .system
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

    /// Bars, tabs, segments and the search field are drawn by UIKit, so they take the face through appearance.
    /// Views made after this call pick it up.
    func styleSystemControls() {
        let bar = UINavigationBar.appearance()
        let buttons = UIBarButtonItem.appearance()
        let tabs = UITabBarItem.appearance()
        let segments = UISegmentedControl.appearance()
        let search = UITextField.appearance(whenContainedInInstancesOf: [UISearchBar.self])
        let states: [UIControl.State] = [.normal, .highlighted, .selected, .disabled]
        switch self {
        case .system:
            bar.largeTitleTextAttributes = nil
            bar.titleTextAttributes = nil
            for state in states {
                buttons.setTitleTextAttributes(nil, for: state)
                tabs.setTitleTextAttributes(nil, for: state)
                segments.setTitleTextAttributes(nil, for: state)
            }
            search.font = nil
        case .brand:
            bar.largeTitleTextAttributes = [.font: Self.uiFont(.largeTitle, weight: .bold)]
            bar.titleTextAttributes = [.font: Self.uiFont(.headline, weight: .semibold)]
            for state in states {
                buttons.setTitleTextAttributes([.font: Self.fixedFont(17, weight: .medium)], for: state)
                tabs.setTitleTextAttributes([.font: Self.fixedFont(10, weight: .medium)], for: state)
                segments.setTitleTextAttributes([.font: Self.fixedFont(13, weight: .medium)], for: state)
            }
            search.font = Self.uiFont(.body, weight: .regular)
        }
        styleTabBar()
    }

    /// The floating tab bar takes its labels' font from the bar's appearance, not the items'.
    private func styleTabBar() {
        let appearance = UITabBarAppearance()
        if self == .brand {
            let font = Self.fixedFont(10, weight: .medium)
            for items in [
                appearance.stackedLayoutAppearance, appearance.inlineLayoutAppearance,
                appearance.compactInlineLayoutAppearance,
            ] {
                items.normal.titleTextAttributes = [.font: font]
                items.selected.titleTextAttributes = [.font: font]
            }
        }
        UITabBar.appearance().standardAppearance = appearance
        UITabBar.appearance().scrollEdgeAppearance = appearance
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

    /// For tab, segment and bar button labels, which iOS keeps one size whatever the text size.
    private static func fixedFont(_ size: CGFloat, weight: UIFont.Weight) -> UIFont {
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: "Schibsted Grotesk", .traits: [UIFontDescriptor.TraitKey.weight: weight],
        ])
        return UIFont(descriptor: descriptor, size: size)
    }

    private static func uiFont(_ style: UIFont.TextStyle, weight: UIFont.Weight) -> UIFont {
        let base = UIFontDescriptor.preferredFontDescriptor(
            withTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)
        ).pointSize
        let size = (base * (style == .largeTitle ? 0.926 : 0.97)).rounded(.toNearestOrEven)
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: "Schibsted Grotesk", .traits: [UIFontDescriptor.TraitKey.weight: weight],
        ])
        return UIFontMetrics(forTextStyle: style).scaledFont(for: UIFont(descriptor: descriptor, size: size))
    }
}

extension EnvironmentValues {
    @Entry var typeface: Typeface = .system
}

private struct TypefaceFont: ViewModifier {
    @Environment(\.typeface) private var typeface
    let style: Font.TextStyle
    let weight: Font.Weight?
    let monospacedDigits: Bool

    func body(content: Content) -> some View {
        var font = typeface.font(style)
        if let weight { font = font.weight(weight) }
        // Schibsted's fixed-width digits widen commas and periods too.
        if monospacedDigits, typeface == .system { font = font.monospacedDigit() }
        return content.font(font)
    }
}

extension View {
    /// The member's chosen typeface at a text style.
    func brandFont(_ style: Font.TextStyle, weight: Font.Weight? = nil, monospacedDigits: Bool = false) -> some View {
        modifier(TypefaceFont(style: style, weight: weight, monospacedDigits: monospacedDigits))
    }
}

extension UIApplication {
    /// Appearance proxies reach only views added afterwards, so take every window's views out and put them back.
    /// Unlike rebuilding them, this keeps each screen where it was.
    func reapplyAppearance() {
        for case let scene as UIWindowScene in connectedScenes {
            for window in scene.windows {
                for view in window.subviews {
                    view.removeFromSuperview()
                    window.addSubview(view)
                }
            }
        }
    }
}
