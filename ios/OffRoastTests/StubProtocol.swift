import Foundation
import Synchronization

/// A stubbed HTTP response returned by `StubProtocol`.
nonisolated struct StubResponse: Sendable {
    var status: Int
    var headers: [String: String] = [:]
    var body: Data = Data()

    static func json(_ string: String, status: Int = 200, headers: [String: String] = [:]) -> StubResponse {
        var all = headers
        if !all.keys.contains(where: { $0.caseInsensitiveCompare("Content-Type") == .orderedSame }) {
            all["Content-Type"] = "application/json"
        }
        return StubResponse(status: status, headers: all, body: Data(string.utf8))
    }

    static func empty(status: Int = 200, headers: [String: String] = [:]) -> StubResponse {
        StubResponse(status: status, headers: headers, body: Data())
    }
}

/// Snapshot of a request intercepted by `StubProtocol`, including any body read from `httpBodyStream`.
nonisolated struct RecordedRequest: Sendable {
    let url: URL?
    let method: String?
    let headers: [String: String]
    let body: Data?

    var path: String { url?.path ?? "" }

    var queryItems: [URLQueryItem] {
        url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
    }

    func header(_ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
    }

    func queryValue(for name: String) -> String? {
        queryItems.first { $0.name == name }?.value
    }

    func jsonObject() throws -> [String: Any] {
        let data = body ?? Data()
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

/// Coordinates concurrency tests so a stubbed request can pause until the test releases it.
actor AsyncGate {
    private var entered = false
    private var released = false
    private var enterWaiters: [CheckedContinuation<Void, Never>] = []
    private var releaseWaiters: [CheckedContinuation<Void, Never>] = []

    /// Marks the gate as entered and suspends until `release()` is called.
    func enterAndWait() async {
        entered = true
        let waiters = enterWaiters
        enterWaiters.removeAll()
        for waiter in waiters { waiter.resume() }
        if released { return }
        await withCheckedContinuation { releaseWaiters.append($0) }
    }

    /// Suspends until `enterAndWait()` has been called at least once.
    func waitUntilEntered() async {
        if entered { return }
        await withCheckedContinuation { enterWaiters.append($0) }
    }

    /// Resumes any tasks suspended in `enterAndWait()`.
    func release() {
        released = true
        let waiters = releaseWaiters
        releaseWaiters.removeAll()
        for waiter in waiters { waiter.resume() }
    }
}

/// Isolated `URLSession` backed by `StubProtocol`. Each instance routes requests via a unique header
/// so concurrent tests and suites never cross-talk.
nonisolated final class StubSession: Sendable {
    let session: URLSession
    private let id: String

    init(_ handler: @escaping StubProtocol.Handler) {
        let id = UUID().uuidString
        self.id = id
        StubProtocol.register(id: id, handler: handler)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        configuration.httpAdditionalHeaders = [StubProtocol.stubIDHeader: id]
        session = URLSession(configuration: configuration)
    }

    var requests: [RecordedRequest] {
        StubProtocol.requests(for: id)
    }
}

/// Answers requests in place of the network and records what was sent.
nonisolated final class StubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (RecordedRequest) async throws -> StubResponse

    fileprivate static let stubIDHeader = "X-OffRoast-Test-Stub"

    private nonisolated final class Entry: Sendable {
        let handler: Handler
        private let recorded = Mutex<[RecordedRequest]>([])

        init(handler: @escaping Handler) {
            self.handler = handler
        }

        func record(_ request: RecordedRequest) {
            recorded.withLock { $0.append(request) }
        }

        var requests: [RecordedRequest] {
            recorded.withLock { $0 }
        }
    }

    private static let entries = Mutex<[String: Entry]>([:])
    private let taskLock = NSLock()
    private var loadingTask: Task<Void, Never>?

    fileprivate static func register(id: String, handler: @escaping Handler) {
        entries.withLock { $0[id] = Entry(handler: handler) }
    }

    fileprivate static func requests(for id: String) -> [RecordedRequest] {
        entries.withLock { $0[id]?.requests ?? [] }
    }

    private static func entry(for id: String) -> Entry? {
        entries.withLock { $0[id] }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let stubID = request.value(forHTTPHeaderField: Self.stubIDHeader),
            let entry = Self.entry(for: stubID),
            let url = request.url
        else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        var headers = request.allHTTPHeaderFields ?? [:]
        headers.removeValue(forKey: Self.stubIDHeader)
        let recorded = RecordedRequest(
            url: request.url,
            method: request.httpMethod,
            headers: headers,
            body: Self.readBody(of: request)
        )
        entry.record(recorded)
        let handler = entry.handler
        let task = Task {
            do {
                let result = try await handler(recorded)
                guard !Task.isCancelled else { return }
                let response = HTTPURLResponse(
                    url: url,
                    statusCode: result.status,
                    httpVersion: "HTTP/1.1",
                    headerFields: result.headers
                )!
                self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                self.client?.urlProtocol(self, didLoad: result.body)
                self.client?.urlProtocolDidFinishLoading(self)
            } catch {
                guard !Task.isCancelled else { return }
                self.client?.urlProtocol(self, didFailWithError: error)
            }
        }
        taskLock.withLock { loadingTask = task }
    }

    override func stopLoading() {
        let task = taskLock.withLock { () -> Task<Void, Never>? in
            let running = loadingTask
            loadingTask = nil
            return running
        }
        task?.cancel()
    }

    private static func readBody(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}
