import XCTest

final class NotesUITests: XCTestCase {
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
    func testAddEditAndDeleteNote() throws {
        app.showFilter("Sealed")
        openBag(at: 0)

        // Add a note.
        let addNote = app.buttons["add-note"]
        scrollUntilHittable(addNote, maxSwipes: 5)
        XCTAssertTrue(addNote.isHittable)
        addNote.tap()
        XCTAssertTrue(app.navigationBars["New Note"].waitForExistence(timeout: 5))
        attach("new note")

        let text = "UI test note \(Int.random(in: 1000...9999))"
        let editor = app.textViews["note-text"]
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        editor.tap()
        editor.typeText(text)
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["New Note"].waitForNonExistence(timeout: 5))

        let saved = noteText(containing: text)
        scrollUntilHittable(saved, maxSwipes: 3)
        XCTAssertTrue(saved.exists)
        attach("note saved")

        // Edit the note by appending text.
        // Newest first, so the note just added has the first menu.
        app.buttons["note-actions"].firstMatch.tap()
        app.buttons["Edit"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Edit Note"].waitForExistence(timeout: 5))
        let editText = app.textViews["note-text"]
        XCTAssertTrue(editText.waitForExistence(timeout: 5))
        editText.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.9)).tap()
        editText.typeText(" edited")
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Edit Note"].waitForNonExistence(timeout: 5))

        let edited = noteText(containing: "\(text) edited")
        XCTAssertTrue(edited.waitForExistence(timeout: 5))
        attach("note edited")

        // Delete the note through the swipe action and confirmation dialog.
        // Clear of the floating tab bar, which would take the swipe.
        app.swipeUp()
        edited.swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 3))
        delete.tap()
        let confirm = app.alerts.buttons["Delete"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()
        XCTAssertTrue(noteText(containing: text).waitForNonExistence(timeout: 5))
    }

    @MainActor
    private func noteText(containing text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    /// Swipes up until `element` is on screen and hittable, or gives up after `maxSwipes`.
    @MainActor
    private func scrollUntilHittable(_ element: XCUIElement, maxSwipes: Int) {
        for _ in 0..<maxSwipes where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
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
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
