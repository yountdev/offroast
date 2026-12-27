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
}
