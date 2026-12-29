import XCTest

final class PhotoUITests: XCTestCase {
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
    func testPhotoMenuAndProductPhotos() throws {
        app.showFilter("Sealed")
        let rows = app.buttons.matching(identifier: "bag-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
        attach("list with photos")

        var found = false
        for index in 0..<rows.count {
            openBag(at: index)
            openPhotoActions()
            XCTAssertTrue(app.descendants(matching: .any)["Photo Library"].firstMatch.waitForExistence(timeout: 3))
            if app.descendants(matching: .any)["Product Page"].firstMatch.exists {
                found = true
                break
            }
            // Tapping outside closes the menu, the way a person would. Tapping the button again can land on an item.
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            XCTAssertTrue(app.descendants(matching: .any)["Photo Library"].firstMatch.waitForNonExistence(timeout: 3))
            if app.buttons["photo-close"].exists { app.buttons["photo-close"].tap() }
            goBack()
        }
        guard found else { throw XCTSkip("No bag with a product link") }
        attach("photo menu")

        app.descendants(matching: .any)["Product Page"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Product Photos"].waitForExistence(timeout: 5))
        let tile = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Product photo 1 of")).firstMatch
        // The photos come from the shop's own page, which can be slow, down or without any.
        guard tile.waitForExistence(timeout: 30) else { throw XCTSkip("The shop's page gave no photos") }
        let hittable = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: tile)
        XCTAssertEqual(XCTWaiter().wait(for: [hittable], timeout: 10), .completed)
        attach("product photos")
        tile.tap()
        attach("product photo selected")
        app.buttons["Close"].tap()
    }

    @MainActor
    func testDetailWithPhoto() throws {
        app.showFilter("Sealed")
        let rows = app.buttons.matching(identifier: "bag-row")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))

        var found = false
        for index in 0..<rows.count {
            openBag(at: index)
            if photoMenu().label == "View Photo" {
                found = true
                break
            }
            goBack()
        }
        guard found else { throw XCTSkip("No bag with a photo") }
        attach("detail with photo")

        photoMenu().tap()
        XCTAssertTrue(app.buttons["photo-close"].waitForExistence(timeout: 5))
        attach("full screen photo")
        app.buttons["photo-close"].tap()
        XCTAssertTrue(app.buttons["edit-bag"].waitForExistence(timeout: 5))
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

    /// The menu to add a photo, or the one in the full-screen viewer when there is a photo already.
    @MainActor
    private func openPhotoActions() {
        let photo = photoMenu()
        let hasPhoto = photo.label == "View Photo"
        photo.tap()
        if hasPhoto {
            XCTAssertTrue(app.buttons["photo-actions"].waitForExistence(timeout: 5))
            app.buttons["photo-actions"].tap()
        }
    }

    /// The photo row: near the top with a photo, at the end of the page without one.
    @MainActor
    private func photoMenu() -> XCUIElement {
        let menu = app.buttons["photo-menu"]
        for _ in 0..<5 where !(menu.exists && menu.isHittable) { app.swipeUp() }
        return menu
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
