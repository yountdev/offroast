import XCTest

extension XCUIApplication {
    /// Picks a bag filter from the list's toolbar menu.
    @MainActor
    func showFilter(_ name: String) {
        let menu = buttons["filter"]
        XCTAssertTrue(menu.waitForExistence(timeout: 5))
        menu.tap()
        let option = buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
        XCTAssertTrue(option.waitForExistence(timeout: 5))
        option.tap()
    }

    /// The app reopens on the last tab used, so tests start from Queue.
    func showQueueTab() {
        let tab = tabBars.buttons["Queue"]
        if tab.waitForExistence(timeout: 10) { tab.tap() }
    }
}

extension XCUIApplication {
    /// An undo banner's text, which may name the roaster between the verb and the bag.
    func message(_ verb: String, _ title: String) -> XCUIElement {
        staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH %@", "\(verb) ", title))
            .firstMatch
    }
}
