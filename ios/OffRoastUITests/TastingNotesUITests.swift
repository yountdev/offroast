import XCTest

final class TastingNotesUITests: XCTestCase {
    @MainActor private var app: XCUIApplication!

    @MainActor
    override func setUp() async throws {
        continueAfterFailure = false
        let token = try XCTUnwrap(ProcessInfo.processInfo.environment["OFFROAST_DEV_TOKEN"], "Set OFFROAST_DEV_TOKEN.")
        app = XCUIApplication()
        app.launchArguments = ["-devToken", token]
        app.launch()
        app.showQueueTab()
        XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testAddAndRemoveNote() throws {
        app.showFilter("Open")
        openBag(at: 0)

        openEditor()
        XCTAssertTrue(app.navigationBars["Tasting Notes"].waitForExistence(timeout: 5))
        attach("notes editor")

        let note = "Test Note \(Int.random(in: 1000...9999))"
        let field = app.textFields["new-note"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(note + "\n")
        // In edit mode a row reads as "Remove, <note>".
        XCTAssertTrue(
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", note)).firstMatch.waitForExistence(
                timeout: 5))
        attach("note added")

        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Tasting Notes"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts[note].waitForExistence(timeout: 5))
        attach("bag with note")

        // Cleanup: remove the note again so the test leaves the bag as it found it.
        openEditor()
        XCTAssertTrue(app.navigationBars["Tasting Notes"].waitForExistence(timeout: 5))
        // The editor is always in edit mode. The row reads "Remove, <note>", and its red button on the leading edge reveals Delete.
        let row = app.staticTexts["Remove, \(note)"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.5)).tap()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 3))
        delete.tap()
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Tasting Notes"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts[note].waitForNonExistence(timeout: 5))
    }

    /// Opens the Tasting Notes editor from whichever entry point the bag shows.
    @MainActor
    private func openEditor() {
        let edit = app.otherElements["edit-notes"]
        let add = app.buttons["Add Tasting Notes"].firstMatch
        // The section starts below the fold, and the list only builds it once it's scrolled near.
        for _ in 0..<4 where !(edit.exists && edit.isHittable) && !(add.exists && add.isHittable) {
            app.swipeUp()
        }
        if edit.exists { edit.tap() } else { add.tap() }
    }

    /// Opens the row at `index` and returns its title. The bag's page stays open.
    @MainActor
    @discardableResult
    private func openBag(at index: Int) -> String {
        let row = app.buttons.matching(identifier: "bag-row").element(boundBy: index)
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let titles = row.staticTexts.matching(identifier: "bag-title")
        let title = titles.element(boundBy: titles.count - 1).label
        row.tap()
        XCTAssertTrue(app.buttons["edit-bag"].waitForExistence(timeout: 5))
        return title
    }

    @MainActor
    private func goBack() {
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons.matching(identifier: "bag-row").firstMatch.waitForExistence(timeout: 5))
    }

    @MainActor
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
