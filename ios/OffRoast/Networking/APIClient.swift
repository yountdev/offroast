import Foundation

/// Calls `/api/v1`, described in `docs/ios-api.md`.
nonisolated struct APIClient: Sendable {
    enum Method: String, Sendable { case get = "GET", post = "POST", patch = "PATCH", put = "PUT", delete = "DELETE" }

    /// Decodes an empty or ignored response body.
    struct Empty: Decodable, Sendable {}

    var baseURL: URL
    var token: String?
    var session: URLSession = .shared

    static var configuredBaseURL: URL {
        if let override = UserDefaults.standard.string(forKey: "apiBaseURL"), let url = URL(string: override) {
            return url
        }
        let raw = Bundle.main.object(forInfoDictionaryKey: "APIBaseURL") as? String ?? "https://offroast.app"
        return URL(string: raw) ?? URL(string: "https://offroast.app")!
    }

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()

    @concurrent
    func send<Response: Decodable & Sendable>(
        _ method: Method,
        _ path: String,
        body: (any Encodable & Sendable)? = nil,
        as _: Response.Type = Response.self
    ) async throws(APIError) -> Response {
        var request = URLRequest(url: baseURL.appending(path: "api/v1/\(path)"))
        request.httpMethod = method.rawValue
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(LocalDate.today, forHTTPHeaderField: "X-Client-Date")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            do {
                request.httpBody = try Self.encoder.encode(body)
            } catch {
                throw .decoding(String(describing: error))
            }
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw .transport(error.localizedDescription)
        }

        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if let envelope = try? Self.decoder.decode(ErrorEnvelope.self, from: data) {
                throw .server(status: status, code: envelope.error.code, message: envelope.error.message)
            }
            throw .server(status: status, code: "HTTP_\(status)", message: String(localized: "Something went wrong (\(status))."))
        }
        if Response.self == Empty.self, let empty = Empty() as? Response {
            return empty
        }
        do {
            return try Self.decoder.decode(Response.self, from: data)
        } catch {
            throw .decoding(String(describing: error))
        }
    }
}

extension APIClient {
    func bags() async throws(APIError) -> [Bag] {
        try await send(.get, "bags")
    }

    func bag(_ id: Bag.ID) async throws(APIError) -> Bag {
        try await send(.get, "bags/\(id)")
    }

    func notes(for id: Bag.ID) async throws(APIError) -> [BagNote] {
        try await send(.get, "bags/\(id)/notes")
    }

    func create(_ bag: NewBag) async throws(APIError) -> Bag {
        try await send(.post, "bags", body: bag)
    }

    func update(_ id: Bag.ID, _ patch: StatePatch) async throws(APIError) -> Bag {
        try await send(.patch, "bags/\(id)", body: patch)
    }

    /// Returns the changed bag, or nil when it was deleted.
    func perform(_ action: BagAction, on id: Bag.ID) async throws(APIError) -> Bag? {
        nonisolated struct NoBody: Encodable, Sendable {}
        switch action {
        case .open: return try await update(id, StatePatch(state: .open))
        case .finish: return try await update(id, StatePatch(state: .empty))
        case .putBack: return try await update(id, StatePatch(state: .open))
        case .freeze: return try await send(.post, "bags/\(id)/freeze", body: NoBody())
        case .thaw: return try await send(.post, "bags/\(id)/thaw", body: NoBody())
        case .delete:
            _ = try await send(.delete, "bags/\(id)", as: Empty.self)
            return nil
        }
    }
}

/// The device's calendar date as `YYYY-MM-DD`, which the API reads as "today".
nonisolated enum LocalDate {
    static var today: String { string(from: .now) }

    static func string(from date: Date, timeZone: TimeZone = .current) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: timeZone).year().month().day())
    }
}
