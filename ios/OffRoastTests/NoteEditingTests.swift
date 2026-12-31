import Foundation
import Testing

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
}
