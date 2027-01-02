import Foundation
import OSLog

/// Calls `/api/v1`, described in `docs/ios-api.md`.
nonisolated struct APIClient: Sendable {
    enum Method: String, Sendable {
        case get = "GET"
        case post = "POST"
        case patch = "PATCH"
        case put = "PUT"
        case delete = "DELETE"
    }

    /// Decodes an empty or ignored response body.
    struct Empty: Decodable, Sendable {}

    var baseURL: URL
    var token: String?
    var session: URLSession = .shared

    static var configuredBaseURL: URL {
        #if DEBUG
        if let override = UserDefaults.standard.string(forKey: "apiBaseURL"), let url = URL(string: override) {
            return url
        }
        #endif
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
        query: [URLQueryItem] = [],
        as _: Response.Type = Response.self
    ) async throws(APIError) -> Response {
        let encoded: Data?
        if let body {
            do {
                encoded = try Self.encoder.encode(body)
            } catch {
                Log.network.error(
                    "\(method.rawValue, privacy: .public) \(path, privacy: .public) encode failed: \(String(describing: error), privacy: .private)"
                )
                throw .decoding(String(describing: error))
            }
        } else {
            encoded = nil
        }

        let (data, response) = try await raw(
            method,
            path,
            body: encoded,
            query: query,
            contentType: encoded == nil ? nil : "application/json",
            headers: ["Accept": "application/json"]
        )

        guard (200..<300).contains(response.statusCode) else {
            throw error(from: data, status: response.statusCode, method: method, path: path)
        }
        if Response.self == Empty.self, let empty = Empty() as? Response {
            return empty
        }
        return try decode(data, from: method, path)
    }
}

extension APIClient {
    func bags() async throws(APIError) -> [Bag] {
        try await send(.get, "bags")
    }

    func bag(_ id: Bag.ID) async throws(APIError) -> Bag {
        try await send(.get, "bags/\(id)")
    }

    func stats() async throws(APIError) -> QueueStats {
        try await send(.get, "stats")
    }

    func settings() async throws(APIError) -> AccountSettings {
        try await send(.get, "settings")
    }

    func updateSettings(_ change: AccountSettingsChange) async throws(APIError) -> AccountSettings {
        try await send(.patch, "settings", body: change)
    }

    /// Rows changed since `cursor`, or everything when it's nil.
    func changes(since cursor: String?) async throws(APIError) -> ChangeSet {
        try await send(.get, "changes", query: cursor.map { [URLQueryItem(name: "since", value: $0)] } ?? [])
    }

    func notes(for id: Bag.ID) async throws(APIError) -> [BagNote] {
        try await send(.get, "bags/\(id)/notes")
    }

    nonisolated struct NoteBody: Encodable, Sendable { let body: String }

    func addNote(_ body: String, to id: Bag.ID) async throws(APIError) -> BagNote {
        try await send(.post, "bags/\(id)/notes", body: NoteBody(body: body))
    }

    func updateNote(_ id: BagNote.ID, body: String) async throws(APIError) -> BagNote {
        try await send(.patch, "notes/\(id)", body: NoteBody(body: body))
    }

    func deleteNote(_ id: BagNote.ID) async throws(APIError) {
        _ = try await send(.delete, "notes/\(id)", as: Empty.self)
    }

    func listOptions() async throws(APIError) -> ListOptions {
        try await send(.get, "options")
    }

    func rename(_ option: ListOption.ID, in list: OptionList, to name: String) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable { let name: String }
        _ = try await send(.patch, "options/\(list.table)/\(option)", body: Body(name: name), as: Empty.self)
    }

    func setFamily(_ family: NoteFamily?, of option: ListOption.ID) async throws(APIError) {
        // An explicit null clears the family, so it can't be left out.
        nonisolated struct Body: Encodable, Sendable {
            let family: String?
            enum CodingKeys: CodingKey { case family }
            func encode(to encoder: any Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                try container.encode(family, forKey: .family)
            }
        }
        _ = try await send(.patch, "options/tags/\(option)", body: Body(family: family?.rawValue), as: Empty.self)
    }

    func merge(_ option: ListOption.ID, into target: ListOption.ID, in list: OptionList) async throws(APIError)
        -> MergeUndo
    {
        nonisolated struct Body: Encodable, Sendable { let into: Int }
        nonisolated struct Merged: Decodable, Sendable { let undo: MergeUndo }
        return try await send(.post, "options/\(list.table)/\(option)/merge", body: Body(into: target), as: Merged.self)
            .undo
    }

    func undoMerge(_ undo: MergeUndo) async throws(APIError) {
        _ = try await send(.post, "options/undo-merge", body: undo, as: Empty.self)
    }

    func deleteOption(_ option: ListOption.ID, in list: OptionList) async throws(APIError) {
        _ = try await send(.delete, "options/\(list.table)/\(option)", as: Empty.self)
    }

    func restConfig() async throws(APIError) -> RestConfig {
        try await send(.get, "settings/rest")
    }

    func saveRestWindows(_ windows: [String: RestConfig.Window], decaf: RestConfig.Decaf) async throws(APIError) {
        // The encoder leaves dictionary keys alone, so roast levels go out as the server names them.
        nonisolated struct Body: Encodable, Sendable {
            let windows: [String: RestConfig.Window]
            let decaf: RestConfig.Decaf
        }
        _ = try await send(.patch, "settings/rest", body: Body(windows: windows, decaf: decaf), as: Empty.self)
    }

    func resetRestWindows() async throws(APIError) {
        _ = try await send(.post, "settings/rest/reset", as: Empty.self)
    }

    func setMinimumRest(_ days: Int?, roaster: ListOption.ID) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable {
            let restMinDays: Int?
            enum CodingKeys: CodingKey { case restMinDays }
            func encode(to encoder: any Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                try container.encode(restMinDays, forKey: .restMinDays)
            }
        }
        _ = try await send(.put, "roasters/\(roaster)/rest", body: Body(restMinDays: days), as: Empty.self)
    }

    func restWindowsEnabled() async throws(APIError) -> Bool {
        nonisolated struct RestSettings: Decodable, Sendable { let enabled: Bool }
        return try await send(.get, "settings/rest", as: RestSettings.self).enabled
    }

    func setRestWindowsEnabled(_ enabled: Bool) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable { let enabled: Bool }
        _ = try await send(.put, "settings/rest/enabled", body: Body(enabled: enabled), as: Empty.self)
    }

    func deletedBags() async throws(APIError) -> [DeletedBag] {
        try await send(.get, "deleted-bags")
    }

    /// Takes the id from `deletedBags()`, not the bag's.
    func restoreBag(_ id: DeletedBag.ID) async throws(APIError) {
        _ = try await send(.post, "deleted-bags/\(id)/restore", as: Empty.self)
    }

    func create(_ bag: NewBag) async throws(APIError) -> Bag {
        try await send(.post, "bags", body: bag)
    }

    func update(_ id: Bag.ID, _ patch: StatePatch) async throws(APIError) -> Bag {
        try await send(.patch, "bags/\(id)", body: patch)
    }

    /// Returns the changed bag, or nil when it was deleted.
    /// Replaces the bag's tasting notes, in order. New names are saved as new notes.
    func setTastingNotes(_ names: [String], for id: Bag.ID) async throws(APIError) -> Bag {
        nonisolated struct Body: Encodable, Sendable { let tastingNotes: [String] }
        return try await send(.patch, "bags/\(id)", body: Body(tastingNotes: names))
    }

    func update(_ id: Bag.ID, _ patch: BagPatch) async throws(APIError) -> Bag {
        try await send(.patch, "bags/\(id)", body: patch)
    }

    /// Saved roasters, origins, regions, producers, farms and tags, for pickers.
    func savedNames() async throws(APIError) -> SavedNames {
        try await send(.get, "options")
    }

    /// Tasting notes saved on any of the member's bags, for suggestions.
    func savedTastingNotes() async throws(APIError) -> [Tag] {
        nonisolated struct Option: Decodable, Sendable {
            let id: Int
            let kind: String
            let name: String
            let family: String?
        }
        nonisolated struct Options: Decodable, Sendable { let tags: [Option] }
        return try await send(.get, "options", as: Options.self).tags
            .filter { $0.kind == "tasting_note" }
            .map { Tag(id: $0.id, name: $0.name, family: $0.family) }
    }

    func deleteFreeze(_ id: Freeze.ID) async throws(APIError) -> Bag {
        try await send(.delete, "freezes/\(id)", as: Bag.self)
    }

    func editFreeze(_ id: Freeze.ID, startedOn: String, endedOn: String?) async throws(APIError) -> Bag {
        nonisolated struct Body: Encodable, Sendable {
            let startedOn: String
            let endedOn: String?
        }
        return try await send(.patch, "freezes/\(id)", body: Body(startedOn: startedOn, endedOn: endedOn))
    }

    func perform(_ action: BagAction, on id: Bag.ID) async throws(APIError) -> Bag? {
        nonisolated struct NoBody: Encodable, Sendable {}
        switch action {
        case .open: return try await update(id, StatePatch(state: .open))
        case .finish: return try await update(id, StatePatch(state: .empty))
        case .putBack: return try await update(id, StatePatch(state: .open))
        case .freeze: return try await send(.post, "bags/\(id)/freeze", body: NoBody())
        case .thaw, .thawDoses: return try await send(.post, "bags/\(id)/thaw", body: NoBody())
        case .freezeDoses: return try await send(.post, "bags/\(id)/freeze", body: ["mode": "doses"])
        case .seal: return try await update(id, StatePatch(state: .sealed))
        case .delete:
            _ = try await send(.delete, "bags/\(id)", as: Empty.self)
            return nil
        }
    }
}

nonisolated enum ImageResult: Sendable {
    case image(Data, etag: String?)
    case notModified
    case none
}

extension APIClient {
    /// Sends a request to `/api/v1/\(path)` with standard headers and returns the raw response.
    @concurrent
    func raw(
        _ method: Method,
        _ path: String,
        body: Data? = nil,
        query: [URLQueryItem] = [],
        contentType: String? = nil,
        headers: [String: String] = [:]
    ) async throws(APIError) -> (Data, HTTPURLResponse) {
        var url = baseURL.appending(path: "api/v1/\(path)")
        if !query.isEmpty { url.append(queryItems: query) }
        var request = URLRequest(url: url)
        request.httpMethod = method.rawValue
        request.setValue(LocalDate.today, forHTTPHeaderField: "X-Client-Date")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpBody = body
        guard !Task.isCancelled else { throw .cancelled }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                Log.network.error(
                    "\(method.rawValue, privacy: .public) \(path, privacy: .public) received non-HTTP response")
                throw APIError.transport("No response.")
            }
            return (data, http)
        } catch let error as APIError {
            throw error
        } catch {
            let apiError = Self.transportError(from: error)
            if !apiError.isCancelled {
                Log.network.error(
                    "\(method.rawValue, privacy: .public) \(path, privacy: .public) transport failed: \(error.localizedDescription, privacy: .private)"
                )
            }
            throw apiError
        }
    }

    func image(for id: Bag.ID, etag: String?) async throws(APIError) -> ImageResult {
        let (data, response) = try await raw(
            .get, "bags/\(id)/image", headers: etag.map { ["If-None-Match": $0] } ?? [:])
        switch response.statusCode {
        case 304: return .notModified
        case 404: return .none
        case 200..<300: return .image(data, etag: response.value(forHTTPHeaderField: "ETag"))
        default: throw error(from: data, status: response.statusCode, method: .get, path: "bags/\(id)/image")
        }
    }

    nonisolated struct ImageKey: Decodable, Sendable { let imageKey: String? }
    nonisolated struct Candidates: Decodable, Sendable { let urls: [URL] }

    /// Uploads JPEG bytes as the bag's photo and returns the new image key.
    func uploadImage(_ jpeg: Data, for id: Bag.ID) async throws(APIError) -> String? {
        let (data, response) = try await raw(.put, "bags/\(id)/image", body: jpeg, contentType: "image/jpeg")
        guard (200..<300).contains(response.statusCode) else {
            throw error(from: data, status: response.statusCode, method: .put, path: "bags/\(id)/image")
        }
        do {
            return try Self.decoder.decode(ImageKey.self, from: data).imageKey
        } catch {
            Log.network.error(
                "PUT bags/\(id, privacy: .public)/image ImageKey decode failed: \(String(describing: error), privacy: .private)"
            )
            return nil
        }
    }

    func removeImage(for id: Bag.ID) async throws(APIError) {
        _ = try await send(.delete, "bags/\(id)/image", as: Empty.self)
    }

    /// Photos found on the bag's product page.
    func imageCandidates(for id: Bag.ID) async throws(APIError) -> [URL] {
        try await send(.get, "bags/\(id)/image/candidates", as: Candidates.self).urls
    }

    func setImage(from url: URL, for id: Bag.ID) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable { let imageUrl: String }
        _ = try await send(.post, "bags/\(id)/image/url", body: Body(imageUrl: url.absoluteString), as: ImageKey.self)
    }

    nonisolated static func transportError(from error: any Error) -> APIError {
        if error is CancellationError || Task.isCancelled {
            return .cancelled
        }
        if let urlError = error as? URLError, urlError.code == .cancelled {
            return .cancelled
        }
        return .transport(error.localizedDescription)
    }

    nonisolated func decode<Response: Decodable>(
        _ data: Data, from method: Method, _ path: String
    ) throws(APIError) -> Response {
        do {
            return try Self.decoder.decode(Response.self, from: data)
        } catch {
            Log.network.error(
                "\(method.rawValue, privacy: .public) \(path, privacy: .public) decode failed: \(String(describing: error), privacy: .private)"
            )
            throw .decoding(String(describing: error))
        }
    }

    nonisolated func error(from data: Data, status: Int, method: Method? = nil, path: String? = nil) -> APIError {
        let operation = if let method, let path { "\(method.rawValue) \(path)" } else { "HTTP request" }
        if status == 401, let token, RetiredTokens.contains(token) {
            return .server(
                status: status, code: APIError.replacedSession,
                message: String(localized: "Your sign-in changed. Try again."))
        }
        if let envelope = try? Self.decoder.decode(ErrorEnvelope.self, from: data) {
            if status >= 500 || !(400..<500).contains(status) {
                Log.network.error(
                    "\(operation, privacy: .public) failed with HTTP \(status, privacy: .public) (\(envelope.error.code, privacy: .public))"
                )
            }
            return .server(status: status, code: envelope.error.code, message: envelope.error.message)
        }
        let code = "HTTP_\(status)"
        if status >= 500 || !(400..<500).contains(status) {
            Log.network.error(
                "\(operation, privacy: .public) failed with unexpected HTTP \(status, privacy: .public) (\(code, privacy: .public))"
            )
        } else {
            Log.network.warning(
                "\(operation, privacy: .public) returned HTTP \(status, privacy: .public) without error envelope")
        }
        return .server(status: status, code: code, message: String(localized: "Something went wrong (\(status))."))
    }
}

nonisolated extension Date {
    /// A server timestamp, which is ISO 8601 in UTC (`2026-12-27T16:28:00.063Z`). Older rows may lack milliseconds.
    init?(serverTimestamp: String) {
        let withMilliseconds = Date.ISO8601FormatStyle.iso8601.year().month().day().time(
            includingFractionalSeconds: true)
        guard
            let date = (try? Date(serverTimestamp, strategy: withMilliseconds))
                ?? (try? Date(serverTimestamp, strategy: .iso8601))
        else { return nil }
        self = date
    }
}

/// The device's calendar date as `YYYY-MM-DD`, which the API reads as "today".
nonisolated enum LocalDate {
    static var today: String { string(from: .now) }

    static func string(from date: Date, timeZone: TimeZone = .current) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: timeZone).year().month().day())
    }

    /// A `YYYY-MM-DD` date from the API as midnight on that day here.
    static func parse(_ value: String) -> Date? {
        try? Date(value, strategy: Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }
}
