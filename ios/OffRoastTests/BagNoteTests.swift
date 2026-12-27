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

    @Test func showsInlineMarkdownAsFormatting() {
        let formatted = note("**Bright** and *juicy*").formatted
        #expect(String(formatted.characters) == "Bright and juicy")
        let bold = formatted.runs.first { $0.inlinePresentationIntent == .stronglyEmphasized }
        #expect(bold.map { String(formatted[$0.range].characters) } == "Bright")
    }

    @Test func keepsLineBreaks() {
        #expect(String(note("Day 1\nDay 2").formatted.characters) == "Day 1\nDay 2")
    }

    @Test func plainTextStaysAsWritten() {
        #expect(String(note("1. Not a list, just text").formatted.characters) == "1. Not a list, just text")
    }
}
