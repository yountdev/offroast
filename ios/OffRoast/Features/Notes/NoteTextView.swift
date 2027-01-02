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
        view.textStorage.delegate = context.coordinator
        view.accessibilityIdentifier = "note-text"
        view.accessibilityLabel = String(localized: "Note")
        context.coordinator.style(view)
        DispatchQueue.main.async { view.becomeFirstResponder() }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        let typefaceChanged = context.coordinator.parent.typeface != typeface
        context.coordinator.parent = self
        let isEditable = context.environment.isEnabled
        if view.isEditable != isEditable { view.isEditable = isEditable }
        if view.text != text {
            view.text = text
            context.coordinator.style(view)
        } else if typefaceChanged {
            context.coordinator.style(view)
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate, NSTextStorageDelegate {
        private struct CachedFonts {
            let typeface: Typeface
            let bodySize: CGFloat
            let regular: UIFont
            let bold: UIFont
        }

        var parent: NoteTextView
        private var cachedFonts: CachedFonts?
        private var pendingEditedRange: NSRange?
        private var needsFullRestyle = false

        init(_ parent: NoteTextView) { self.parent = parent }

        private func fonts() -> (regular: UIFont, bold: UIFont, changed: Bool) {
            let base = UIFont.preferredFont(forTextStyle: .body)
            if let cached = cachedFonts, cached.typeface == parent.typeface, cached.bodySize == base.pointSize {
                return (cached.regular, cached.bold, false)
            }
            let regular: UIFont
            let bold: UIFont
            if parent.typeface == .brand,
                let brand = UIFont(name: "SchibstedGrotesk-Regular", size: base.pointSize - 0.5)
            {
                regular = brand
                let descriptor = UIFontDescriptor(fontAttributes: [
                    .family: brand.familyName,
                    .traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.bold],
                ])
                bold = UIFont(descriptor: descriptor, size: brand.pointSize)
            } else {
                regular = base
                bold = .boldSystemFont(ofSize: base.pointSize)
            }
            let changed = cachedFonts != nil
            cachedFonts = CachedFonts(typeface: parent.typeface, bodySize: base.pointSize, regular: regular, bold: bold)
            return (regular, bold, changed)
        }

        private func recordEditedRange(_ range: NSRange, changeInLength delta: Int) {
            guard let existing = pendingEditedRange else {
                pendingEditedRange = range
                return
            }
            let start = min(existing.location, range.location)
            let existingEnd = NSMaxRange(existing)
            let preEditEnd = NSMaxRange(range) - delta
            let shiftedExistingEnd: Int
            if existingEnd <= range.location {
                shiftedExistingEnd = existingEnd
            } else if existingEnd >= preEditEnd {
                shiftedExistingEnd = existingEnd + delta
            } else {
                shiftedExistingEnd = NSMaxRange(range)
            }
            let end = max(shiftedExistingEnd, NSMaxRange(range))
            pendingEditedRange = NSRange(location: start, length: max(0, end - start))
        }

        nonisolated func textStorage(
            _ textStorage: NSTextStorage,
            didProcessEditing editedMask: NSTextStorage.EditActions,
            range editedRange: NSRange,
            changeInLength delta: Int
        ) {
            guard editedMask.contains(.editedCharacters) else { return }
            MainActor.assumeIsolated {
                recordEditedRange(editedRange, changeInLength: delta)
            }
        }

        func style(_ view: UITextView, in range: NSRange? = nil) {
            // Restyling mid-composition would drop the marked text.
            guard view.markedTextRange == nil else {
                needsFullRestyle = true
                return
            }
            let shouldRestyleAll = needsFullRestyle
            needsFullRestyle = false
            pendingEditedRange = nil

            let resolved = fonts()
            let plain: [NSAttributedString.Key: Any] = [.font: resolved.regular, .foregroundColor: UIColor.label]
            let storage = view.textStorage
            let targetRange: NSRange
            if let range, !shouldRestyleAll, !resolved.changed {
                targetRange = NoteFormat.lineRange(for: range, in: storage.string)
            } else {
                targetRange = NSRange(location: 0, length: storage.length)
            }

            storage.beginEditing()
            storage.setAttributes(plain, range: targetRange)
            for style in NoteFormat.styles(storage.string, in: targetRange) {
                switch style.kind {
                case .mark:
                    storage.addAttribute(.foregroundColor, value: UIColor.tertiaryLabel, range: style.range)
                case .bold:
                    storage.addAttribute(.font, value: resolved.bold, range: style.range)
                case .italic:
                    // Schibsted ships without an italic, so slant it.
                    storage.addAttribute(.obliqueness, value: 0.18, range: style.range)
                }
            }
            storage.endEditing()
            view.typingAttributes = plain
        }

        func textViewDidChange(_ view: UITextView) {
            let editedRange = pendingEditedRange
            pendingEditedRange = nil
            style(view, in: editedRange)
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
