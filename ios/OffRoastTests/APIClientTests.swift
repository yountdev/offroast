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

    @Test func uploadImageReturnsNilWhenImageKeyDecodeFails() async throws {
        let client = makeClient { _ in (200, [:], Data("not json".utf8)) }
        let key = try await client.uploadImage(Data([0xFF, 0xD8, 0xFF]), for: 1)
        #expect(key == nil)
    }

    @Test func isNotFoundMatchesOnlyHTTP404() {
        #expect(APIError.server(status: 404, code: "NOT_FOUND", message: "Not found.").isNotFound)
        #expect(!APIError.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again.").isNotFound)
        #expect(!APIError.server(status: 500, code: "INTERNAL_SERVER_ERROR", message: "Oops.").isNotFound)
        #expect(!APIError.transport("offline").isNotFound)
        #expect(!APIError.decoding("bad json").isNotFound)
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
