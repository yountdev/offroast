import Foundation

extension APIClient {
    func accountDetails() async throws(APIError) -> AccountDetails {
        try await send(.get, "account")
    }

    func setTimeZone(_ identifier: String) async throws(APIError) -> String {
        nonisolated struct Body: Encodable, Sendable { let timeZone: String }
        nonisolated struct Saved: Decodable, Sendable { let timeZone: String }
        return try await send(.patch, "account", body: Body(timeZone: identifier), as: Saved.self).timeZone
    }

    /// Sends a code to the new address.
    func requestEmailChange(to email: String) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable { let email: String }
        _ = try await send(.post, "account/email", body: Body(email: email), as: Empty.self)
    }

    func confirmEmailChange(code: String) async throws(APIError) {
        nonisolated struct Body: Encodable, Sendable { let code: String }
        _ = try await send(.post, "account/email/verify", body: Body(code: code), as: Empty.self)
    }

    func endDeviceSession(_ id: String) async throws(APIError) {
        do {
            _ = try await send(.delete, "account/sessions/\(id)", as: Empty.self)
        } catch {
            // Already signed out is as good as signing it out.
            guard case .server(404, _, _) = error else { throw error }
        }
    }

    /// Returns when the account goes for good. Every session has ended by then.
    func deleteAccount(confirming email: String) async throws(APIError) -> String {
        nonisolated struct Body: Encodable, Sendable { let email: String }
        nonisolated struct Scheduled: Decodable, Sendable { let deletingAt: String }
        return try await send(.delete, "account", body: Body(email: email), as: Scheduled.self).deletingAt
    }

    func keepAccount() async throws(APIError) {
        _ = try await send(.post, "account/keep", as: Empty.self)
    }

    func hasOrders() async throws(APIError) -> Bool {
        nonisolated struct Order: Decodable, Sendable {}
        return try await !send(.get, "orders", as: [Order].self).isEmpty
    }

    /// The export file and the name the server gave it. No request means everything.
    @concurrent
    func export(_ picked: ExportRequest?) async throws(APIError) -> (data: Data, filename: String) {
        var url = baseURL.appending(path: "api/v1/export")
        if let items = picked?.queryItems { url.append(queryItems: items) }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        guard !Task.isCancelled else { throw .cancelled }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw Self.transportError(from: error)
        }
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw error(from: data, status: status) }
        return (data, Self.exportFilename(from: http?.value(forHTTPHeaderField: "Content-Disposition")))
    }

    nonisolated static func exportFilename(from disposition: String?) -> String {
        guard let match = disposition?.firstMatch(of: /filename="(offroast-[0-9A-Za-z-]+\.json)"/) else { return "offroast.json" }
        return String(match.1)
    }
}

extension APIError {
    var needsRecentSignIn: Bool {
        if case .server(403, "FORBIDDEN", _) = self { true } else { false }
    }
}
