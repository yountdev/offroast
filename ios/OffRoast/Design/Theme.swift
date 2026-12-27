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

extension Tag {
    /// Tints for tasting-note families. A family the app doesn't know gets none.
    var familyColor: Color {
        switch family {
        case "pink": Color(red: 0.85, green: 0.47, blue: 0.61)
        case "red": Color(red: 0.78, green: 0.27, blue: 0.24)
        case "yellow": Color(red: 0.85, green: 0.66, blue: 0.17)
        case "stone": Color(red: 0.88, green: 0.54, blue: 0.33)
        case "tropical": Color(red: 0.90, green: 0.71, blue: 0.23)
        case "green_fruit": Color(red: 0.55, green: 0.69, blue: 0.29)
        case "green": Color(red: 0.37, green: 0.60, blue: 0.43)
        case "purple": Color(red: 0.43, green: 0.29, blue: 0.56)
        case "brown": Color(red: 0.48, green: 0.32, blue: 0.21)
        case "sweet": Color(red: 0.72, green: 0.53, blue: 0.29)
        default: .secondary
        }
    }
}

struct StateDot: View {
    let state: BagState

    var body: some View {
        Circle()
            .fill(state.color)
            .frame(width: 10, height: 10)
            .accessibilityHidden(true)
    }
}
