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
        XCTAssertTrue(app.navigationBars["Bags"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testPhotoMenuAndProductPhotos() throws {
        app.buttons["Sealed"].firstMatch.tap()
        attach("list with photos")

        app.staticTexts["El Paraiso"].firstMatch.tap()
        let menu = app.buttons["photo-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 5))
        attach("detail without photo")

        menu.staticTexts.firstMatch.tap()
        sleep(1)
        attach("photo menu tapped")
        XCTAssertTrue(app.descendants(matching: .any)["Photo Library"].firstMatch.waitForExistence(timeout: 3))
        attach("photo menu")

        app.descendants(matching: .any)["Product Page"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Product Photos"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Product Photo"].firstMatch.waitForExistence(timeout: 30))
        sleep(3)
        attach("product photos")
        app.buttons["Product Photo"].firstMatch.tap()
        attach("product photo selected")
        app.buttons["Cancel"].tap()

        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.staticTexts["Gesha Village"].firstMatch.tap()
        XCTAssertTrue(app.buttons["photo-menu"].waitForExistence(timeout: 5))
        sleep(1)
        attach("detail with photo")
    }

    @MainActor
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
