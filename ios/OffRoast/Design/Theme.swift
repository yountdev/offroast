import SwiftUI

/// Colors from DESIGN.md. State marks live in the asset catalog, so they adapt to dark mode.
extension BagState {
    var color: Color {
        switch self {
        case .sealed: .markSealed
        case .open: .markOpen
        case .frozen: .markFrozen
        case .empty: .markEmpty
        }
    }
}

/// A chip's background and ink, matching the website's `tone-*` utilities.
struct Tone {
    let name: String
    var background: Color { Color("Tone\(name)Bg") }
    var foreground: Color { Color("Tone\(name)Fg") }
}

extension Tag {
    /// The website's color for a tasting-note family. A family the app doesn't know gets none.
    var tone: Tone? {
        let name: String? = switch family {
        case "pink": "Pink"
        case "red": "Red"
        case "yellow": "Orange"
        case "stone": "Apricot"
        case "tropical": "Yellow"
        case "green_fruit": "Olive"
        case "green": "Green"
        case "purple": "Purple"
        case "brown": "Brown"
        case "sweet": "Slate"
        default: nil
        }
        return name.map(Tone.init)
    }
}

extension BagState {
    var tone: Tone {
        switch self {
        case .sealed: Tone(name: "Blue")
        case .open: Tone(name: "Green")
        case .frozen: Tone(name: "Purple")
        case .empty: Tone(name: "Gray")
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

/// Action buttons take the color of the state the bag ends up in. Each fill is deep enough for white text.
extension BagAction {
    var fill: Color {
        switch self {
        case .open: Color(red: 0x21 / 255, green: 0x6B / 255, blue: 0x40 / 255)
        case .freeze: Color(red: 0x64 / 255, green: 0x3B / 255, blue: 0xA3 / 255)
        case .thaw, .putBack: Color(red: 0x1B / 255, green: 0x5A / 255, blue: 0x96 / 255)
        // Neutral rather than the empty state's gray, which would look disabled.
        case .finish: Color(uiColor: .label)
        case .delete: .red
        }
    }

    var onFill: Color {
        self == .finish ? Color(uiColor: .systemBackground) : .white
    }

    /// Swipe actions always draw white on their tint, which `label` can't carry in dark mode.
    var swipeTint: Color {
        self == .finish ? Color(uiColor: .darkGray) : fill
    }
}
