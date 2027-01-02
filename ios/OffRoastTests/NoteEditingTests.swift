import Foundation
import SwiftUI
import Testing
import UIKit

@testable import OffRoast

struct NoteEditingTests {
    @Test func returnContinuesAList() {
        #expect(NoteFormat.continueList("- one", caret: 5)?.insert == "\n- ")
        #expect(NoteFormat.continueList("  9. one", caret: 8)?.insert == "\n  10. ")
        #expect(NoteFormat.continueList("- ", caret: 2)?.range == NSRange(location: 0, length: 2))
        #expect(NoteFormat.continueList("plain", caret: 5) == nil)
        #expect(NoteFormat.continueList("- one", caret: 0) == nil)
    }

    @Test func marksAreDimmedAndEmphasisStyled() {
        #expect(NoteFormat.styles("**bold**").map(\.kind) == [.mark, .bold, .mark])
        #expect(NoteFormat.styles("15g*2*3 finca_el_paraiso").isEmpty)
    }

    @Test func stylesAllFiveMarkdownPatterns() {
        let note = """
            ## Tasting Notes
            - **Bright** acidity
            2. *Juicy* plum and _floral_ finish
            """
        let styles = NoteFormat.styles(note)
        let text = note as NSString

        let marks = styles.filter { $0.kind == .mark }.map { text.substring(with: $0.range) }
        let bolds = styles.filter { $0.kind == .bold }.map { text.substring(with: $0.range) }
        let italics = styles.filter { $0.kind == .italic }.map { text.substring(with: $0.range) }

        #expect(marks == ["- ", "2. ", "## ", "**", "**", "*", "*", "_", "_"])
        #expect(bolds == ["Tasting Notes", "Bright"])
        #expect(italics == ["Juicy", "floral"])
    }

    @Test func rangeScopedStylesMatchFullNoteStyling() {
        let note = """
            # Morning V60
            - **Sweet** peach and *honey*
            2. _Clean_ jasmine finish
            Plain line without marks
            """
        let fullStyles = NoteFormat.styles(note)
        let nsNote = note as NSString
        var offset = 0

        while offset < nsNote.length {
            let lineRange = nsNote.lineRange(for: NSRange(location: offset, length: 0))
            let scoped = NoteFormat.styles(note, in: lineRange)
            let expected = fullStyles.filter { NSIntersectionRange($0.range, lineRange).length > 0 }
            #expect(scoped == expected)
            offset = NSMaxRange(lineRange)
        }

        // Empty and out-of-bounds ranges return no styles without crashing.
        #expect(NoteFormat.styles(note, in: NSRange(location: 0, length: 0)).isEmpty)
        #expect(NoteFormat.styles(note, in: NSRange(location: nsNote.length + 10, length: 5)).isEmpty)
    }

    @Test func lineRangeExpandsAcrossNewlineSplits() {
        let split = "**bo\nld**"
        let range = NoteFormat.lineRange(for: NSRange(location: 4, length: 1), in: split)
        #expect(range == NSRange(location: 0, length: (split as NSString).length))

        let multiLine = "First line\nSecond line\nThird line"
        let middleInsert = NoteFormat.lineRange(for: NSRange(location: 14, length: 1), in: multiLine)
        #expect((multiLine as NSString).substring(with: middleInsert) == "Second line\n")
    }

    @Test func coordinatorRestylesOnlyEditedLinesAndRecoversAfterComposition() {
        final class ComposingTextView: UITextView {
            var isComposing = false

            override var markedTextRange: UITextRange? {
                isComposing ? textRange(from: beginningOfDocument, to: beginningOfDocument) : nil
            }
        }

        var bindingText = "**First**\nSecond"
        let noteView = NoteTextView(
            text: Binding(get: { bindingText }, set: { bindingText = $0 }),
            typeface: .system
        )
        let coordinator = noteView.makeCoordinator()
        let textView = ComposingTextView()
        textView.delegate = coordinator
        textView.text = bindingText
        textView.textStorage.delegate = coordinator
        coordinator.style(textView)

        // Mark line 1 with a sentinel attribute to verify typing on line 2 does not reset line 1.
        let sentinelKey = NSAttributedString.Key("NoteEditingTests.sentinel")
        textView.textStorage.addAttribute(sentinelKey, value: true, range: NSRange(location: 2, length: 5))

        // Edit line 2 to add italic formatting.
        textView.textStorage.replaceCharacters(in: NSRange(location: 10, length: 6), with: "*Second*")
        coordinator.textViewDidChange(textView)

        #expect(textView.textStorage.attribute(sentinelKey, at: 2, effectiveRange: nil) as? Bool == true)
        let obliqueness = textView.textStorage.attribute(.obliqueness, at: 12, effectiveRange: nil) as? Double
        #expect(obliqueness == 0.18)

        // Splitting a bold span with a newline clears stale bold/mark attributes on both resulting lines.
        textView.textStorage.replaceCharacters(in: NSRange(location: 4, length: 0), with: "\n")
        coordinator.textViewDidChange(textView)

        let splitColor = textView.textStorage.attribute(.foregroundColor, at: 8, effectiveRange: nil) as? UIColor
        #expect(splitColor == UIColor.label)

        // During IME composition, restyling is deferred and then runs across the full document once composition ends.
        textView.isComposing = true
        textView.textStorage.addAttribute(sentinelKey, value: true, range: NSRange(location: 0, length: 1))
        let appendRange = NSRange(location: textView.textStorage.length, length: 0)
        textView.textStorage.replaceCharacters(in: appendRange, with: "!")
        coordinator.textViewDidChange(textView)
        #expect(textView.textStorage.attribute(sentinelKey, at: 0, effectiveRange: nil) as? Bool == true)

        textView.isComposing = false
        coordinator.textViewDidChange(textView)
        #expect(textView.textStorage.attribute(sentinelKey, at: 0, effectiveRange: nil) == nil)
    }

    @Test func lineScopedStylingIsFasterThanFullScanOnMaxLengthNote() {
        let sampleLine = "- **Ethiopia** *washed* with _bergamot_ and jasmine notes\n"
        let repeatCount = max(1, BagNote.maxLength / sampleLine.count)
        let longNote = String(repeating: sampleLine, count: repeatCount)
        let nsNote = longNote as NSString
        let lastLineOffset = max(0, nsNote.length - sampleLine.utf16.count)
        let lastLineRange = NoteFormat.lineRange(for: NSRange(location: lastLineOffset, length: 1), in: longNote)

        let iterations = 40
        let clock = ContinuousClock()

        var fullCount = 0
        let fullDuration = clock.measure {
            for _ in 0..<iterations {
                fullCount += NoteFormat.styles(longNote).count
            }
        }

        var scopedCount = 0
        let scopedDuration = clock.measure {
            for _ in 0..<iterations {
                scopedCount += NoteFormat.styles(longNote, in: lastLineRange).count
            }
        }

        #expect(fullCount > scopedCount)
        #expect(scopedCount > 0)
        #expect(scopedDuration < fullDuration)
    }
}
