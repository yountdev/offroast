import Foundation

nonisolated enum APIError: Error, LocalizedError, Equatable, Sendable {
    /// The server answered with `{ "error": { code, message } }`. Its message is written for people.
    case server(status: Int, code: String, message: String)
    case transport(String)
    case decoding(String)
    case cancelled

    var errorDescription: String? {
        switch self {
        case .server(_, _, let message): message
        case .transport(let message): message
        case .decoding: String(localized: "The server sent something this version of the app can't read.")
        case .cancelled: nil
        }
    }

    /// A 401 for a token this phone already replaced or signed out of.
    static let replacedSession = "SESSION_REPLACED"

    /// The current session is no longer accepted.
    var isUnauthorized: Bool {
        if case .server(401, let code, _) = self { code != Self.replacedSession } else { false }
    }

    /// The request never reached the server, so cached data is still the best there is.
    var isOffline: Bool {
        if case .transport = self { true } else { false }
    }

    /// The request was cancelled, usually because the view went away or a newer load replaced it.
    var isCancelled: Bool {
        if case .cancelled = self { true } else { false }
    }

    /// The endpoint or resource does not exist on this server.
    var isNotFound: Bool {
        if case .server(404, _, _) = self { true } else { false }
    }
}

nonisolated struct ErrorEnvelope: Decodable, Sendable {
    struct Body: Decodable, Sendable {
        let code: String
        let message: String
    }

    let error: Body
}

extension APIError {
    /// `async let` and task groups don't carry typed throws, so this restores `APIError`.
    nonisolated(nonsending) static func bridging<T>(
        _ work: nonisolated(nonsending) () async throws -> T
    ) async throws(APIError) -> T {
        do {
            return try await work()
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw .cancelled
        } catch {
            throw .transport(error.localizedDescription)
        }
    }
}
