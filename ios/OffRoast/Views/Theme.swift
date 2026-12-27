import SwiftUI

/// Colors from DESIGN.md.
enum Theme {
    static let accent = Color("AccentColor")

    static func color(for state: BagState) -> Color {
        switch state {
        case .sealed: Color(hex: 0x2F6DB5)
        case .open: Color(hex: 0x47A36B)
        case .frozen: Color(hex: 0x9B6FD6)
        case .empty: Color(hex: 0x8C8279)
        }
    }

    static func color(forFamily family: String?) -> Color {
        switch family {
        case "pink": Color(hex: 0xD9779B)
        case "red": Color(hex: 0xC8463D)
        case "yellow": Color(hex: 0xD9A82B)
        case "stone": Color(hex: 0xE08A55)
        case "tropical": Color(hex: 0xE5B53A)
        case "green_fruit": Color(hex: 0x8DB04A)
        case "green": Color(hex: 0x5E9A6E)
        case "purple": Color(hex: 0x6E4A8E)
        case "brown": Color(hex: 0x7A5136)
        case "sweet": Color(hex: 0xB8864B)
        default: Color.secondary
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
