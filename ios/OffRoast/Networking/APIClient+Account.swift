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
        let (data, response) = try await raw(.get, "export", query: picked?.queryItems ?? [])
        guard (200..<300).contains(response.statusCode) else {
            throw error(from: data, status: response.statusCode, method: .get, path: "export")
        }
        return (data, Self.exportFilename(from: response.value(forHTTPHeaderField: "Content-Disposition")))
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
