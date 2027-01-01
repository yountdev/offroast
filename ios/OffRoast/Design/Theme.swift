import SwiftUI
import UIKit

/// The system color for each state.
extension BagState {
    var color: Color {
        switch self {
        case .sealed: .blue
        case .open: .green
        case .frozen: .frozen
        case .empty: .gray
        }
    }
}

/// A chip's background and ink.
struct Tone {
    let background: Color
    let foreground: Color

    /// The website's light and dark hex pairs (`tone-*` in global.css).
    init(ink: (light: UInt32, dark: UInt32), paper: (light: UInt32, dark: UInt32)) {
        background = Color(light: paper.light, dark: paper.dark)
        foreground = Color(light: ink.light, dark: ink.dark)
    }
}

extension UIColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(
            red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

extension Color {
    /// The website's frozen violet. The system purple reads as pink on a pale button.
    static let frozen = Color(light: 0x8B60CC, dark: 0x8461C4)

    nonisolated init(light: UInt32, dark: UInt32) {
        // UIKit resolves dynamic colors off the main thread too.
        self.init(
            uiColor: UIColor { @Sendable traits in
                UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light)
            })
    }
}

nonisolated extension NoteFamily {
    /// The website's `--tone-bar` for the family, light and dark.
    var barHex: (light: UInt32, dark: UInt32) {
        switch self {
        case .pink: (0xC94FA6, 0xD968BB)
        case .red: (0xD6453D, 0xE46057)
        case .yellow: (0xE36A25, 0xEA8048)
        case .stone: (0xC97512, 0xF0AB52)
        case .tropical: (0xA88500, 0xE0BA34)
        case .greenFruit: (0x759624, 0x98BC40)
        case .green: (0x3C9A62, 0x52B378)
        case .purple: (0x8B60CC, 0x9F78DB)
        case .brown: (0x8F5C3E, 0xA97657)
        case .sweet: (0x7D8A96, 0xB0BCC8)
        }
    }

    /// The website's bar color for the family (`--tone-bar`).
    var barColor: Color {
        Color(light: barHex.light, dark: barHex.dark)
    }
}

extension Tag {
    /// The website's color for a tasting-note family. A family the app doesn't know gets none.
    var tone: Tone? {
        switch family {
        case "pink": Tone(ink: (0x8C1F6E, 0xF5A8E0), paper: (0xF6D8F0, 0x4A1C40))
        case "red": Tone(ink: (0xA82924, 0xF6A59E), paper: (0xFAE1DF, 0x48211D))
        case "yellow": Tone(ink: (0x8A3F1C, 0xFFCBB0), paper: (0xFFCFB3, 0x633722))
        case "stone": Tone(ink: (0x994500, 0xF9BC7C), paper: (0xFDE7CE, 0x472C12))
        case "tropical": Tone(ink: (0x6B5700, 0xEED870), paper: (0xF7F0CD, 0x3C3412))
        case "green_fruit": Tone(ink: (0x4B6114, 0xBDD678), paper: (0xEAF0D1, 0x2B3414))
        case "green": Tone(ink: (0x216B40, 0x92DBB0), paper: (0xDCF0E4, 0x1A3827))
        case "purple": Tone(ink: (0x643BA3, 0xCBB4F2), paper: (0xECE3F8, 0x302349))
        case "brown": Tone(ink: (0x633B24, 0xD4AD93), paper: (0xEAD9CB, 0x36251B))
        case "sweet": Tone(ink: (0x4A5560, 0xC3CED9), paper: (0xE4E9EE, 0x28303A))
        default: nil
        }
    }
}

extension Tone {
    /// The website's `tone-brown`, used for the roast date in a bag's history.
    static let roasted = Tone(ink: (0x633B24, 0xD4AD93), paper: (0xEAD9CB, 0x36251B))
}

extension BagState {
    /// The website's state chip colors.
    var tone: Tone {
        switch self {
        case .sealed: Tone(ink: (0x1B5A96, 0x99C6F2), paper: (0xDDEBF7, 0x1B3048))
        case .open: Tone(ink: (0x216B40, 0x92DBB0), paper: (0xDCF0E4, 0x1A3827))
        case .frozen: Tone(ink: (0x643BA3, 0xCBB4F2), paper: (0xECE3F8, 0x302349))
        case .empty: Tone(ink: (0x57524C, 0xC2BAB0), paper: (0xEAE6E1, 0x2E2A26))
        }
    }
}

/// A bag's state in words, in the state's colors, like the website's state chips.
struct StateChip: View {
    let state: BagState

    var body: some View {
        Text(state.title)
            .brandFont(.subheadline, weight: .semibold)
            .foregroundStyle(state.tone.foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(state.tone.background, in: .rect(cornerRadius: 4))
    }
}

/// Marks a list row whose bag has doses in the freezer.
struct DosesChip: View {
    var body: some View {
        Text("Doses frozen")
            .brandFont(.caption2, weight: .semibold)
            .foregroundStyle(BagState.frozen.tone.foreground)
            .padding(.horizontal, 5)
            .padding(.vertical, 1)
            .background(BagState.frozen.tone.background, in: .rect(cornerRadius: 4))
            .lineLimit(1)
    }
}

struct StateDot: View {
    let state: BagState
    @ScaledMetric(relativeTo: .caption) private var size = 12.0

    var body: some View {
        Circle()
            .fill(state.color)
            .frame(width: min(size, 20), height: min(size, 20))
            .accessibilityHidden(true)
    }
}

/// Action buttons take the system color of the state the bag ends up in.
extension BagAction {
    var fill: Color {
        switch self {
        case .open: .green
        case .freeze, .freezeDoses: .frozen
        case .thaw, .thawDoses, .putBack, .seal: .blue
        // Finished bags are gray, but a light gray button reads as disabled.
        case .finish: Color(light: 0x48484A, dark: 0x636366)
        case .delete: .red
        }
    }

    var onFill: Color { .white }

    var swipeTint: Color { fill }
}
