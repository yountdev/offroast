import XCTest

/// Drives bag actions against a local server. Needs a dev token in OFFROAST_DEV_TOKEN
/// (pass `TEST_RUNNER_OFFROAST_DEV_TOKEN` to xcodebuild) and at least one sealed bag.
final class BagActionsUITests: XCTestCase {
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
    func testOpenFromSwipeThenUndo() throws {
        app.showFilter("Sealed")
        let row = app.buttons.matching(identifier: "bag-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let title = Self.title(of: row)
        attach("sealed list")

        row.swipeRight()
        app.buttons["action-open"].firstMatch.tap()
        XCTAssertTrue(app.message("Opened", title).waitForExistence(timeout: 5))
        attach("after open")

        app.buttons["Undo"].tap()
        app.showFilter("Sealed")
        XCTAssertTrue(
            app.staticTexts.matching(identifier: "bag-title").matching(NSPredicate(format: "label == %@", title))
                .firstMatch.waitForExistence(timeout: 5))
    }

    @MainActor
    func testFinishAndReopenFromDetail() throws {
        app.showFilter("Open")
        let row = app.buttons.matching(identifier: "bag-row").firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let title = Self.title(of: row)
        row.tap()

        let finish = app.buttons["Finish"]
        XCTAssertTrue(finish.waitForExistence(timeout: 5))
        attach("open detail")
        finish.tap()
        XCTAssertTrue(finish.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.buttons["primary-action"].exists)
        XCTAssertTrue(app.message("Finished", title).waitForExistence(timeout: 3))
        attach("finished detail")

        app.navigationBars.buttons["Actions"].tap()
        app.buttons["action-putBack"].tap()
        XCTAssertTrue(app.message("Reopened", title).waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Finish"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts[title].exists)
    }

    /// The row's own title, not the combined label of the whole row.
    @MainActor
    private static func title(of row: XCUIElement) -> String {
        let titles = row.staticTexts.matching(identifier: "bag-title")
        return titles.element(boundBy: titles.count - 1).label
    }

    @MainActor
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
