import SwiftUI

/// The system color for each state.
extension BagState {
    var color: Color {
        switch self {
        case .sealed: .blue
        case .open: .green
        case .frozen: .purple
        case .empty: .gray
        }
    }
}

/// A chip's background and ink from one system color. The ink leans toward the label color so
/// pale hues such as yellow stay readable.
struct Tone {
    let color: Color
    var background: Color { color.opacity(0.2) }
    var foreground: Color { color.mix(with: .primary, by: 0.35) }
}

extension Tag {
    /// The color for a tasting-note family, following the website's hues. A family the app doesn't know gets none.
    var tone: Tone? {
        let color: Color? = switch family {
        case "pink": .pink
        case "red": .red
        case "yellow": .orange
        case "stone": .orange.mix(with: .yellow, by: 0.5)
        case "tropical": .yellow
        case "green_fruit": .green.mix(with: .yellow, by: 0.5)
        case "green": .green
        case "purple": .purple
        case "brown": .brown
        case "sweet": .gray
        default: nil
        }
        return color.map(Tone.init)
    }
}

extension BagState {
    var tone: Tone { Tone(color: color) }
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

/// Action buttons take the system color of the state the bag ends up in.
extension BagAction {
    var fill: Color {
        switch self {
        case .open: .green
        case .freeze: .purple
        case .thaw, .putBack: .blue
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
