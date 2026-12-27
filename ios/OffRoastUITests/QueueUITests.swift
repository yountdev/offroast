import XCTest

/// The tab bar and the Up next card. Needs a dev token and at least one sealed bag on the local server.
final class QueueUITests: XCTestCase {
    @MainActor private var app: XCUIApplication!

    @MainActor override func setUp() async throws {
        continueAfterFailure = false
        let token = try XCTUnwrap(ProcessInfo.processInfo.environment["OFFROAST_DEV_TOKEN"], "Set TEST_RUNNER_OFFROAST_DEV_TOKEN")
        app = XCUIApplication()
        app.launchArguments = ["-devToken", token]
        app.launch()
        app.showQueueTab()
        XCTAssertTrue(app.navigationBars["Queue"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testUpNextOpensTheBagThenUndo() throws {
        // Only sealed bags: Up Next can also suggest thawing a frozen one, which has no undo.
        app.showFilter("Sealed")
        let card = app.buttons["up-next"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        let title = try XCTUnwrap(card.staticTexts.allElementsBoundByIndex.first?.label)

        app.buttons["up-next-action"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Opened \(title)"].waitForExistence(timeout: 5))
        // The button acts in place; it doesn't also open the bag's page.
        XCTAssertTrue(app.navigationBars["Queue"].exists)

        app.buttons["Undo"].tap()
        XCTAssertTrue(app.buttons["up-next"].firstMatch.waitForExistence(timeout: 5))
    }

    @MainActor
    func testUpNextCardOpensTheBag() throws {
        let card = app.buttons["up-next"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        card.tap()
        XCTAssertFalse(app.navigationBars["Queue"].waitForExistence(timeout: 2))
    }

    @MainActor
    func testTabs() throws {
        for (tab, title) in [("Stats", "Stats"), ("History", "History"), ("Settings", "Settings"), ("Queue", "Queue")] {
            app.tabBars.buttons[tab].tap()
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 5), tab)
        }
    }
}
