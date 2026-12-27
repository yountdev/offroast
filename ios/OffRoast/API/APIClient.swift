import Foundation

struct APIError: LocalizedError, Sendable {
    let status: Int
    let code: String
    let message: String

    var errorDescription: String? { message }
    var isUnauthorized: Bool { status == 401 }
}

struct APIClient: Sendable {
    let baseURL: URL
    let token: String?

    static var configuredBaseURL: URL {
        if let override = UserDefaults.standard.string(forKey: "apiBaseURL"), let url = URL(string: override) {
            return url
        }
        let raw = Bundle.main.object(forInfoDictionaryKey: "APIBaseURL") as? String ?? "https://offroast.app"
        return URL(string: raw)!
    }

    private static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()

    private static var clientDate: String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: .now)
    }

    func send<T: Decodable>(_ method: String, _ path: String, body: (some Encodable)? = Optional<Int>.none) async throws -> T {
        var request = URLRequest(url: baseURL.appending(path: "api/v1/\(path)"))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(Self.clientDate, forHTTPHeaderField: "X-Client-Date")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try Self.encoder.encode(body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if let body = try? Self.decoder.decode(APIErrorBody.self, from: data) {
                throw APIError(status: status, code: body.error.code, message: body.error.message)
            }
            throw APIError(status: status, code: "HTTP_\(status)", message: "Something went wrong (\(status)).")
        }
        return try Self.decoder.decode(T.self, from: data)
    }

    func bags() async throws -> [Bag] { try await send("GET", "bags") }
    func bag(_ id: Int) async throws -> Bag { try await send("GET", "bags/\(id)") }
    func notes(_ bagID: Int) async throws -> [BagNote] { try await send("GET", "bags/\(bagID)/notes") }
    func create(_ bag: NewBag) async throws -> Bag { try await send("POST", "bags", body: bag) }

    func imageURL(for bag: Bag) -> URL? {
        bag.imageKey == nil ? nil : baseURL.appending(path: "api/v1/bags/\(bag.id)/image")
    }
}
