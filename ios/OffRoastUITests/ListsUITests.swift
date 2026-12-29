import XCTest

final class ListsUITests: XCTestCase {
    @MainActor private var app: XCUIApplication!

    @MainActor
    override func setUp() async throws {
        continueAfterFailure = false
        let token = try XCTUnwrap(ProcessInfo.processInfo.environment["OFFROAST_DEV_TOKEN"], "Set OFFROAST_DEV_TOKEN.")
        app = XCUIApplication()
        app.launchArguments = ["-devToken", token]
        app.launch()
        app.tabBars.buttons["Settings"].firstMatch.tap()
    }

    @MainActor
    func testRenameMergeAndUndo() throws {
        app.buttons["Coffee Lists"].firstMatch.tap()
        app.buttons["Roasters"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Roasters"].waitForExistence(timeout: 10))

        rename("April", to: "April Test")
        rename("April Test", to: "April")

        // Merge April away, then put it back.
        open("April")
        app.buttons["Merge Into"].firstMatch.tap()
        app.buttons["Coava"].firstMatch.tap()
        app.buttons["Merge"].firstMatch.tap()
        let undo = app.buttons["Undo Merge of April"]
        XCTAssertTrue(undo.waitForExistence(timeout: 10))
        XCTAssertFalse(row("April").exists)
        undo.tap()
        XCTAssertTrue(row("April").waitForExistence(timeout: 10))
    }

    @MainActor
    func testRestWindows() throws {
        app.buttons["Rest Windows"].firstMatch.tap()
        let toggle = app.switches["Use Rest Windows"].firstMatch
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        let wasOn = toggle.value as? String == "1"
        if !wasOn { toggle.switches.firstMatch.tap() }

        let ready = app.textFields.firstMatch
        XCTAssertTrue(ready.waitForExistence(timeout: 5))
        // A double tap selects the whole number, so typing replaces it.
        ready.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).doubleTap()
        ready.typeText("29")
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.navigationBars.buttons["Save"].waitForNonExistence(timeout: 10))

        let reset = app.buttons["Reset to Defaults"]
        for _ in 0..<12 where !reset.isHittable { app.swipeUp() }
        reset.tap()
        let confirm = app.buttons["Reset"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        attach("reset confirmation")
        confirm.tap()
        _ = app.wait(for: .unknown, timeout: 2)
        attach("reset after")

        for _ in 0..<12 where !toggle.isHittable { app.swipeDown() }
        let restored = NSPredicate(format: "value == %@", "42")
        wait(for: [expectation(for: restored, evaluatedWith: ready)], timeout: 10)
        if !wasOn { toggle.switches.firstMatch.tap() }
    }

    @MainActor
    private func attach(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    @MainActor
    private func row(_ name: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(name), ")).firstMatch
    }

    @MainActor
    private func open(_ name: String) {
        XCTAssertTrue(row(name).waitForExistence(timeout: 10))
        row(name).tap()
        XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 5))
    }

    @MainActor
    private func rename(_ name: String, to new: String) {
        open(name)
        let field = app.textFields["option-name"]
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: name.count) + new)
        app.navigationBars.buttons["Save"].tap()
        XCTAssertTrue(app.navigationBars["Roasters"].waitForExistence(timeout: 10))
    }
}
