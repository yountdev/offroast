import XCTest

/// Edits a sealed bag against a local server. Needs a dev token in OFFROAST_DEV_TOKEN
/// (pass `TEST_RUNNER_OFFROAST_DEV_TOKEN` to xcodebuild) and at least one sealed bag.
/// Nothing is saved to the server except the rename test, which restores the original title.
final class EditBagUITests: XCTestCase {
    @MainActor private var app: XCUIApplication!

    @MainActor override func setUp() async throws {
        continueAfterFailure = false
        let token = try XCTUnwrap(
            ProcessInfo.processInfo.environment["OFFROAST_DEV_TOKEN"], "Set TEST_RUNNER_OFFROAST_DEV_TOKEN")
        app = XCUIApplication()
        app.launchArguments = ["-devToken", token]
        app.launch()
        app.showQueueTab()
        XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testRenameAndRestore() throws {
        app.showFilter("Sealed")
        let row = app.buttons.matching(identifier: "bag-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let original = Self.title(of: row)
        row.tap()

        app.buttons["edit-bag"].tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForExistence(timeout: 5))
        replaceName(with: "UI Test Bag")
        app.buttons["edit-save"].tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.navigationBars["UI Test Bag"].waitForExistence(timeout: 5))
        attach("renamed")

        app.buttons["edit-bag"].tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForExistence(timeout: 5))
        replaceName(with: original)
        app.buttons["edit-save"].tap()
        XCTAssertTrue(app.navigationBars[original].waitForExistence(timeout: 5))
    }

    @MainActor
    func testDiscardAsksFirst() throws {
        app.showFilter("Sealed")
        let row = app.buttons.matching(identifier: "bag-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.tap()

        app.buttons["edit-bag"].tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForExistence(timeout: 5))
        let name = app.textFields["edit-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText(" x")
        app.buttons["Close"].tap()

        let discard = app.buttons["Discard Changes"]
        XCTAssertTrue(discard.waitForExistence(timeout: 5))
        attach("discard prompt")
        discard.tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testAddRoasterFromPicker() throws {
        app.showFilter("Sealed")
        let row = app.buttons.matching(identifier: "bag-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.tap()

        app.buttons["edit-bag"].tap()
        XCTAssertTrue(app.navigationBars["Edit Bag"].waitForExistence(timeout: 5))
        let roasterRow = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Roaster")).firstMatch
        XCTAssertTrue(roasterRow.waitForExistence(timeout: 5))
        roasterRow.tap()

        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("Zz Test Roaster")

        let add = app.buttons["Add “Zz Test Roaster”"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        add.tap()

        let updatedRow = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Roaster", "Zz Test Roaster")
        ).firstMatch
        XCTAssertTrue(updatedRow.waitForExistence(timeout: 5))
        attach("roaster added")

        app.buttons["Close"].tap()
        let discard = app.buttons["Discard Changes"]
        XCTAssertTrue(discard.waitForExistence(timeout: 5))
        discard.tap()
    }

    /// The row's own title, not the combined label of the whole row.
    @MainActor
    private static func title(of row: XCUIElement) -> String {
        let titles = row.staticTexts.matching(identifier: "bag-title")
        return titles.element(boundBy: titles.count - 1).label
    }

    @MainActor
    private func replaceName(with newName: String) {
        let field = app.textFields["edit-name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        let current = field.value as? String ?? ""
        // The name is right-aligned, so only a tap at its end puts the cursor after the last letter.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.99, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
        field.typeText(newName)
    }

    @MainActor
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
