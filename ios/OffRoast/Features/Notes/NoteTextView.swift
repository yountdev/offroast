import SwiftUI
import UIKit

/// The note box: formatting shows as it's typed, and Return continues a list, as on the website.
struct NoteTextView: UIViewRepresentable {
    @Binding var text: String
    let typeface: Typeface

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.backgroundColor = .clear
        view.delegate = context.coordinator
        view.text = text
        view.accessibilityIdentifier = "note-text"
        view.accessibilityLabel = String(localized: "Note")
        context.coordinator.style(view)
        DispatchQueue.main.async { view.becomeFirstResponder() }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        let isEditable = context.environment.isEnabled
        if view.isEditable != isEditable { view.isEditable = isEditable }
        if view.text != text {
            view.text = text
            context.coordinator.style(view)
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: NoteTextView

        init(_ parent: NoteTextView) { self.parent = parent }

        private var font: UIFont {
            let base = UIFont.preferredFont(forTextStyle: .body)
            guard parent.typeface == .brand,
                let brand = UIFont(name: "SchibstedGrotesk-Regular", size: base.pointSize - 0.5)
            else { return base }
            return brand
        }

        func style(_ view: UITextView) {
            // Restyling mid-composition would drop the marked text.
            guard view.markedTextRange == nil else { return }
            let font = font
            let plain: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor.label]
            let storage = view.textStorage
            storage.beginEditing()
            storage.setAttributes(plain, range: NSRange(location: 0, length: storage.length))
            for style in NoteFormat.styles(view.text) {
                switch style.kind {
                case .mark:
                    storage.addAttribute(.foregroundColor, value: UIColor.tertiaryLabel, range: style.range)
                case .bold:
                    let bold = UIFontDescriptor(fontAttributes: [
                        .family: font.familyName, .traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.bold],
                    ])
                    storage.addAttribute(
                        .font,
                        value: parent.typeface == .brand
                            ? UIFont(descriptor: bold, size: font.pointSize) : .boldSystemFont(ofSize: font.pointSize),
                        range: style.range)
                case .italic:
                    // Schibsted ships without an italic, so slant it.
                    storage.addAttribute(.obliqueness, value: 0.18, range: style.range)
                }
            }
            storage.endEditing()
            view.typingAttributes = plain
        }

        func textViewDidChange(_ view: UITextView) {
            style(view)
            parent.text = view.text
        }

        func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText: String) -> Bool {
            guard replacementText == "\n", range.length == 0, view.markedTextRange == nil,
                let change = NoteFormat.continueList(view.text, caret: range.location),
                let start = view.position(from: view.beginningOfDocument, offset: change.range.location),
                let end = view.position(from: start, offset: change.range.length),
                let target = view.textRange(from: start, to: end)
            else { return true }
            view.replace(target, withText: change.insert)
            textViewDidChange(view)
            return false
        }
    }
}
