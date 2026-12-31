import Foundation
import Testing
@testable import OffRoast

@Suite("API client", .serialized)
struct APIClientTests {
    private let base = URL(string: "https://api.test/")!

    @Test func sendsTheBearerTokenAndTodaysDate() async throws {
        let client = makeClient { _ in (200, [:], Data("[]".utf8)) }
        _ = try await client.bags()

        let request = try #require(StubProtocol.requests.first)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t")
        let date = try #require(request.value(forHTTPHeaderField: "X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
    }

    @Test func sendsIfNoneMatchAndMapsNotModified() async throws {
        let client = makeClient { _ in (304, [:], Data()) }
        let result = try await client.image(for: 1, etag: "\"abc\"")

        #expect(StubProtocol.requests.first?.value(forHTTPHeaderField: "If-None-Match") == "\"abc\"")
        guard case .notModified = result else {
            Issue.record("Expected .notModified, got \(result)")
            return
        }
    }

    @Test func maps404ToNoImage() async throws {
        let client = makeClient { _ in (404, [:], Data()) }
        let result = try await client.image(for: 1, etag: nil)

        guard case .none = result else {
            Issue.record("Expected .none, got \(result)")
            return
        }
    }

    @Test func mapsOKToImageDataWithETag() async throws {
        let client = makeClient { _ in (200, ["ETag": "\"v2\""], Data("jpeg".utf8)) }
        let result = try await client.image(for: 1, etag: nil)

        guard case .image(let data, let etag) = result else {
            Issue.record("Expected .image, got \(result)")
            return
        }
        #expect(data == Data("jpeg".utf8))
        #expect(etag == "\"v2\"")
    }

    @Test func uploadTooLargeThrowsTheServerError() async throws {
        let body = Data(#"{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Image must be under 5 MB."}}"#.utf8)
        let client = makeClient { _ in (413, ["Content-Type": "application/json"], body) }

        do {
            _ = try await client.uploadImage(Data([0xFF, 0xD8, 0xFF]), for: 1)
            Issue.record("Expected uploadImage to throw.")
        } catch {
            guard case .server(let status, let code, let message) = error else {
                Issue.record("Expected a server error, got \(error)")
                return
            }
            #expect(status == 413)
            #expect(code == "PAYLOAD_TOO_LARGE")
            #expect(message == "Image must be under 5 MB.")
        }
    }

    @Test func decodesImageCandidates() async throws {
        let client = makeClient { _ in (200, [:], Data(#"{"urls":["https://a.example/1.jpg"]}"#.utf8)) }
        let urls = try await client.imageCandidates(for: 1)
        #expect(urls == [URL(string: "https://a.example/1.jpg")!])
    }

    @Test func exportSendsQueryHeadersAndParsesFilename() async throws {
        let payload = Data(#"{"version":1}"#.utf8)
        let client = makeClient { _ in
            (200, ["Content-Disposition": #"attachment; filename="offroast-2026-12-28-partial.json""#], payload)
        }
        var picked = ExportRequest()
        picked.parts = [.tags]

        let download = try await client.export(picked)

        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "GET")
        let url = try #require(request.url)
        let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(components.path == "/api/v1/export")
        #expect(components.queryItems == picked.queryItems)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t")
        let date = try #require(request.value(forHTTPHeaderField: "X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
        #expect(download.data == payload)
        #expect(download.filename == "offroast-2026-12-28-partial.json")
    }

    @Test func exportMapsServerError() async throws {
        let body = Data(#"{"error":{"code":"FORBIDDEN","message":"Sign in again to export."}}"#.utf8)
        let client = makeClient { _ in (403, ["Content-Type": "application/json"], body) }

        do {
            _ = try await client.export(nil)
            Issue.record("Expected export to throw.")
        } catch {
            guard case .server(let status, let code, let message) = error else {
                Issue.record("Expected a server error, got \(error)")
                return
            }
            #expect(status == 403)
            #expect(code == "FORBIDDEN")
            #expect(message == "Sign in again to export.")
        }
    }

    @Test func sendForwardsQueryBodyAndJSONHeaders() async throws {
        nonisolated struct Payload: Encodable, Sendable { let userName: String }
        let client = makeClient { _ in (204, [:], Data()) }

        _ = try await client.send(
            .post,
            "bags",
            body: Payload(userName: "matt"),
            query: [URLQueryItem(name: "since", value: "42")],
            as: APIClient.Empty.self
        )

        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "POST")
        let url = try #require(request.url)
        let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(components.path == "/api/v1/bags")
        #expect(components.queryItems == [URLQueryItem(name: "since", value: "42")])
        #expect(request.value(forHTTPHeaderField: "Accept") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t")
        let date = try #require(request.value(forHTTPHeaderField: "X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
    }

    @Test func sendThrowsDecodingErrorWhenBodyEncodingFails() async throws {
        nonisolated struct Unencodable: Encodable, Sendable {
            let value = Double.nan
        }
        let client = makeClient { _ in (200, [:], Data()) }

        do {
            _ = try await client.send(.post, "bags", body: Unencodable(), as: APIClient.Empty.self)
            Issue.record("Expected send to throw.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected a decoding error, got \(error)")
                return
            }
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    private func makeClient(answering handler: @escaping StubProtocol.Handler) -> APIClient {
        APIClient(baseURL: base, token: "t", session: StubProtocol.install(handler))
    }
}

/// Answers requests in place of the network and records what was sent.
nonisolated final class StubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) -> (status: Int, headers: [String: String], body: Data)

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: Handler?
    nonisolated(unsafe) private static var seen: [URLRequest] = []

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock {
            StubProtocol.handler = handler
            StubProtocol.seen = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: configuration)
    }

    static var requests: [URLRequest] {
        lock.withLock { seen }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = StubProtocol.lock.withLock { () -> Handler? in
            StubProtocol.seen.append(request)
            return StubProtocol.handler
        }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let (status, headers, body) = current(request)
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
