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

/// A toned label for a bag's state: the state's tint behind ink text, like the web's state chips.
struct StateChip: View {
    let state: BagState

    var body: some View {
        HStack(spacing: 6) {
            StateDot(state: state)
            Text(state.title)
        }
        .brandFont(.subheadline)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(state.color.opacity(0.16), in: .rect(cornerRadius: 4))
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

extension View {
    /// Rows on the warm surface with warm hairlines (DESIGN.md's Warm Neutral Rule). Apply inside a List or Form.
    func warmRows() -> some View {
        listRowBackground(Color.surface)
            .listRowSeparatorTint(.hairline)
            .listSectionSeparatorTint(.hairline)
    }

    /// The warm canvas behind a List or Form, replacing the cool system grouped background.
    func warmBackground() -> some View {
        scrollContentBackground(.hidden)
            .background(Color.canvas)
    }
}
