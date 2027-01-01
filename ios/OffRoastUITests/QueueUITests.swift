import XCTest

/// The tab bar and the Up next card. Needs a dev token and at least one sealed bag on the local server.
final class QueueUITests: XCTestCase {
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
    func testUpNextOpensTheBagThenUndo() throws {
        // Only sealed bags: Up Next can also suggest thawing a frozen one.
        app.showFilter("Sealed")
        let card = app.buttons["up-next"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        let title = try XCTUnwrap(
            card.staticTexts.matching(identifier: "bag-title").allElementsBoundByIndex.first?.label)

        card.tap()
        app.buttons["primary-action"].firstMatch.tap()
        XCTAssertTrue(app.message("Opened", title).waitForExistence(timeout: 5))
        app.buttons["Undo"].tap()
    }

    @MainActor
    func testUpNextThawsTheBagThenUndo() throws {
        app.showFilter("Frozen")
        let card = app.buttons["up-next"].firstMatch
        guard card.waitForExistence(timeout: 5) else { throw XCTSkip("No frozen bag") }
        let title = try XCTUnwrap(
            card.staticTexts.matching(identifier: "bag-title").allElementsBoundByIndex.first?.label)

        card.tap()
        app.buttons["primary-action"].firstMatch.tap()
        XCTAssertTrue(app.message("Thawed", title).waitForExistence(timeout: 5))
        app.buttons["Undo"].tap()
        app.navigationBars.buttons.firstMatch.tap()
        let refrozen = app.buttons.matching(NSPredicate(format: "identifier == 'up-next' AND label CONTAINS %@", title))
            .firstMatch
        XCTAssertTrue(refrozen.waitForExistence(timeout: 5))
    }

    @MainActor
    func testUpNextCardOpensTheBag() throws {
        let card = app.buttons["up-next"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        card.tap()
        XCTAssertFalse(app.navigationBars["Queue"].waitForExistence(timeout: 2))
    }

    @MainActor
    func testSearchWithNoMatches() {
        let button = app.buttons["Search"].firstMatch
        if button.waitForExistence(timeout: 5) { button.tap() }
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("zzNoSuchCoffee")
        let empty = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'No Results'")).firstMatch
        XCTAssertTrue(empty.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["bag-row"].exists)
    }

    @MainActor
    func testTabs() throws {
        for (tab, title) in [("Stats", "Stats"), ("History", "History"), ("Queue", "Queue")] {
            app.tabBars.buttons[tab].tap()
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 5), tab)
        }
        app.buttons["settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    }
}
