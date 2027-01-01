import Foundation
import Testing

@testable import OffRoast

@Suite("Bag notes")
struct BagNoteTests {
    private func note(_ body: String = "", createdAt: String = "2026-12-27T14:50:52.063Z") -> BagNote {
        BagNote(id: 1, body: body, createdAt: createdAt)
    }

    @Test func readsTheServerTimestampAsUTC() throws {
        let created = try #require(note().created)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: created)
        #expect(parts == DateComponents(year: 2026, month: 12, day: 27, hour: 14, minute: 50, second: 52))
    }

    @Test func readsTimestampsWithoutMilliseconds() {
        #expect(note(createdAt: "2026-12-27T14:50:52Z").created != nil)
    }

    @Test func unreadableTimestampIsNil() {
        #expect(note(createdAt: "yesterday").created == nil)
    }

    private func text(_ line: NoteFormat.Line) -> String { String(line.text.characters) }

    @Test func showsInlineMarkdownAsFormatting() throws {
        let line = try #require(NoteFormat.lines("**Bright** and *juicy*").first)
        #expect(text(line) == "Bright and juicy")
        let bold = line.text.runs.first { $0.inlinePresentationIntent == .stronglyEmphasized }
        #expect(bold.map { String(line.text[$0.range].characters) } == "Bright")
    }

    @Test func keepsLineBreaks() {
        #expect(NoteFormat.lines("Day 1\n\nDay 2").map(text) == ["Day 1", "", "Day 2"])
    }

    @Test func readsHeadings() {
        let lines = NoteFormat.lines("## From H&S\nHello")
        #expect(lines.map(\.kind) == [.heading, .text])
        #expect(text(lines[0]) == "From H&S")
    }

    @Test func nestsListsByIndent() {
        let lines = NoteFormat.lines("- **Kojafah**\n  - Yemen\n  - Nectar\n- Abel\nDone")
        #expect(lines.map(\.depth) == [0, 1, 1, 0, 0])
        #expect(lines.map(text) == ["Kojafah", "Yemen", "Nectar", "Abel", "Done"])
        #expect(lines[1].kind == .item(marker: "•"))
    }

    @Test func keepsNumbersAsTyped() {
        #expect(NoteFormat.lines("3. Third").first?.kind == .item(marker: "3."))
    }

    @Test func starsInARecipeStayAsTyped() {
        #expect(NoteFormat.lines("15g*2*3").map(text) == ["15g*2*3"])
    }
}
