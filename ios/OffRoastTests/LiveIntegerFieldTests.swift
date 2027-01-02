import Foundation
import Testing

@testable import OffRoast

@Suite("Live integer field")
struct LiveIntegerFieldTests {
    @Test func parsesASCIIDigits() {
        #expect(LiveIntegerField.parse("0") == 0)
        #expect(LiveIntegerField.parse("7") == 7)
        #expect(LiveIntegerField.parse("007") == 7)
        #expect(LiveIntegerField.parse("250") == 250)
    }

    @Test func stripsNonASCIIDigitCharacters() {
        #expect(LiveIntegerField.parse(" 14 days ") == 14)
        #expect(LiveIntegerField.parse("12a3.5") == 1235)
        #expect(LiveIntegerField.parse("-42") == 42)
        #expect(LiveIntegerField.parse("١٢٣") == nil)
    }

    @Test func returnsNilForEmptyOrNonDigitInput() {
        #expect(LiveIntegerField.parse("") == nil)
        #expect(LiveIntegerField.parse("   ") == nil)
        #expect(LiveIntegerField.parse("abc") == nil)
    }

    @Test func clampsOverflowingDigitStringsToIntMax() {
        let huge = String(repeating: "9", count: 40)
        #expect(LiveIntegerField.parse(huge) == Int.max)
    }

    @Test func formatsNilAsEmptyStringAndIntegersAsDigits() {
        #expect(LiveIntegerField.format(nil) == "")
        #expect(LiveIntegerField.format(0) == "0")
        #expect(LiveIntegerField.format(14) == "14")
    }
}
