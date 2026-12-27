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
        case "pink": .familyPink
        case "red": .familyRed
        case "yellow": .familyYellow
        case "stone": .familyStone
        case "tropical": .familyTropical
        case "green_fruit": .familyGreenFruit
        case "green": .familyGreen
        case "purple": .familyPurple
        case "brown": .familyBrown
        case "sweet": .familySweet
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
