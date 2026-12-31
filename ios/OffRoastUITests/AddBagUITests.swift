import XCTest

/// Adds bags against a local server. Needs a dev token in OFFROAST_DEV_TOKEN
/// (pass `TEST_RUNNER_OFFROAST_DEV_TOKEN` to xcodebuild). Each test deletes the bags it adds.
final class AddBagUITests: XCTestCase {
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
    func testAddFrozenBagThenDelete() throws {
        let name = "UI Add \(Int.random(in: 1000...9999))"

        openAddSheet()
        let field = app.textFields["edit-name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(name)
        app.segmentedControls["add-state"].buttons["Frozen"].tap()
        // The sizes follow the account's bags, so take the third rather than a fixed one.
        app.segmentedControls["weight"].buttons.element(boundBy: 2).tap()
        app.buttons["add-save"].tap()
        XCTAssertTrue(app.navigationBars["Add Bag"].waitForNonExistence(timeout: 5))

        app.showFilter("Frozen")
        let title = app.staticTexts.matching(NSPredicate(format: "identifier == 'bag-title' AND label == %@", name))
            .firstMatch
        // Rows below the fold aren't built until they scroll into view.
        for _ in 0..<6 where !title.waitForExistence(timeout: 2) { app.swipeUp() }
        XCTAssertTrue(title.exists)
        attach("frozen bag added")

        deleteBag(named: name)
        XCTAssertTrue(bagRow(named: name).waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testAddAnotherKeepsSheetOpen() throws {
        let first = "UI Add A \(Int.random(in: 1000...9999))"
        let second = "UI Add B \(Int.random(in: 1000...9999))"

        openAddSheet()
        let field = app.textFields["edit-name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(first)
        app.buttons["add-another"].tap()

        XCTAssertTrue(app.navigationBars["Add Bag"].waitForExistence(timeout: 5))
        let added = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added")).firstMatch
        XCTAssertTrue(added.waitForExistence(timeout: 5))
        let cleared = (field.value as? String) ?? ""
        XCTAssertTrue(
            cleared.isEmpty || cleared == "Optional", "Name should reset after Add Another, got \"\(cleared)\"")
        attach("added, sheet still open")

        field.tap()
        field.typeText(second)
        app.buttons["add-save"].tap()
        XCTAssertTrue(app.navigationBars["Add Bag"].waitForNonExistence(timeout: 5))

        app.showFilter("Sealed")

        deleteBag(named: first)
        XCTAssertTrue(bagRow(named: first).waitForNonExistence(timeout: 5))
        deleteBag(named: second)
        XCTAssertTrue(bagRow(named: second).waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testSaveDisabledUntilIdentifiable() throws {
        openAddSheet()
        XCTAssertFalse(app.buttons["add-save"].isEnabled)

        let field = app.textFields["edit-name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("X")
        XCTAssertTrue(app.buttons["add-save"].isEnabled)

        app.buttons["Close"].tap()
        let discard = app.buttons["Discard Changes"]
        XCTAssertTrue(discard.waitForExistence(timeout: 5))
        discard.tap()
        XCTAssertTrue(app.navigationBars["Add Bag"].waitForNonExistence(timeout: 5))
    }

    @MainActor
    private func openAddSheet() {
        let add = app.buttons["Add Bag"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        add.tap()
        XCTAssertTrue(app.navigationBars["Add Bag"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func bagRow(named name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier == 'bag-row' AND label CONTAINS %@", name)).firstMatch
    }

    /// Swipes the bag's row to delete, then confirms in the dialog.
    @MainActor
    private func deleteBag(named name: String) {
        let row = bagRow(named: name)
        // Rows below the fold aren't built until they scroll into view.
        for _ in 0..<12 where !row.waitForExistence(timeout: 2) { app.swipeUp() }
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        // A row under the tab bar can't be swiped.
        if row.frame.maxY > app.tabBars.firstMatch.frame.minY { app.swipeUp() }
        row.swipeLeft()
        let delete = app.buttons["action-delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()
        // The confirmation dialog's button is titled "Delete" (see BagActions.swift).
        let confirm = app.buttons["Delete"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()
    }

    @MainActor
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
