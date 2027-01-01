import Foundation
import Testing

@testable import OffRoast

@Suite("Help")
struct HelpTests {
    private let site = URL(string: "http://talos.local:4321")!

    @Test func parsesTheHeaderAndEveryKindOfBlock() {
        let document = HelpDocument(
            markdown: """
                # Rest windows

                > Where Ready comes from.

                Web page: https://offroast.app/help/rest-windows

                ## How is it worked out?

                Windows count days rested.

                1. **Roast level.** A start.
                2. Agtron.

                - One
                  and more

                - Two

                | Roast level | Ready |
                | --- | --- |
                | Light | 14 |
                """)

        #expect(document.title == "Rest windows")
        #expect(document.summary == "Where Ready comes from.")
        #expect(
            document.blocks == [
                .heading("How is it worked out?"),
                .paragraph("Windows count days rested."),
                .list(["**Roast level.** A start.", "Agtron."], isNumbered: true),
                .list(["One and more", "Two"], isNumbered: false),
                .table(header: ["Roast level", "Ready"], rows: [["Light", "14"]]),
            ])
    }

    @Test(arguments: [
        ("https://offroast.app/help/freezing.md", HelpPage.topic("freezing")),
        ("http://talos.local:4321/help/rest-windows", HelpPage.topic("rest-windows")),
        ("https://offroast.app/privacy", HelpPage.privacy),
    ])
    func opensHelpLinksInTheApp(link: String, page: HelpPage) {
        #expect(HelpPage(link: URL(string: link)!, site: site) == page)
    }

    @Test(arguments: [
        "https://offroast.app/settings/rest", "https://offroast.app/help",
        "https://example.com/privacy", "mailto:privacy@offroast.app",
    ])
    func leavesOtherLinksAlone(link: String) {
        #expect(HelpPage(link: URL(string: link)!, site: site) == nil)
    }

    @Test func keepsTheLastGoodCopy() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [HelpStub.self]
        let library = HelpLibrary(
            baseURL: URL(string: "https://help.test")!, session: URLSession(configuration: configuration),
            folder: folder)

        #expect(library.saved("privacy.md") == nil)
        _ = try await library.fetch("privacy.md")
        // The stub answers this path with a web page, as the site does before the server change is deployed.
        await #expect(throws: URLError.self) { try await library.fetch("help/signed-out.md") }
        #expect(library.saved("privacy.md") == Data("# Privacy".utf8))
        #expect(library.saved("help/signed-out.md") == nil)
    }
}

private nonisolated final class HelpStub: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let type = request.url!.path().hasSuffix("privacy.md") ? "text/markdown" : "text/html"
        let response = HTTPURLResponse(
            url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": type])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("# Privacy".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
