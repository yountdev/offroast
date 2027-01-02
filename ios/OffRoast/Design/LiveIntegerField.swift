import SwiftUI

/// A number-pad text field bound to an optional integer that updates on every keystroke.
struct LiveIntegerField: View {
    let title: LocalizedStringKey
    @Binding var value: Int?
    var prompt: Text?

    init(_ title: LocalizedStringKey, value: Binding<Int?>, prompt: Text? = nil) {
        self.title = title
        _value = value
        self.prompt = prompt
    }

    var body: some View {
        TextField(title, text: textBinding, prompt: prompt)
            .keyboardType(.numberPad)
            .monospacedDigit()
    }

    private var textBinding: Binding<String> {
        Binding(
            get: { Self.format(value) },
            set: { value = Self.parse($0) }
        )
    }

    /// Formats an optional integer for display, leaving `nil` visually blank.
    nonisolated static func format(_ value: Int?) -> String {
        value.map(String.init) ?? ""
    }

    /// Parses ASCII digits from user input, returning `nil` when empty and clamping overflow to `Int.max`.
    nonisolated static func parse(_ text: String) -> Int? {
        let digits = text.filter { $0.isASCII && $0.isNumber }
        guard !digits.isEmpty else { return nil }
        return Int(digits) ?? Int.max
    }
}
