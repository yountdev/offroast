import Foundation
import Observation
import UIKit

/// Where the sign-in token is kept. The Keychain in the app; tests pass their own.
nonisolated struct TokenStorage: Sendable {
    var read: @Sendable () -> String?
    var write: @Sendable (String?) -> Void

    static let keychain = TokenStorage(read: { Keychain.read("token") }, write: { Keychain.write($0, for: "token") })
}

@Observable
final class SessionStore {
    private let storage: TokenStorage
    private(set) var token: String?
    /// When a just-deleted account goes for good, shown once after signing out.
    var deletionDate: String?

    init(storage: TokenStorage = .keychain, readsLaunchToken: Bool = true) {
        self.storage = storage
        token = storage.read()
        guard readsLaunchToken else { return }
        #if DEBUG
        // `simctl launch <udid> app.offroast.ios -devToken <token>` signs in against a local server.
        if let dev = UserDefaults.standard.string(forKey: "devToken"), !dev.isEmpty {
            signIn(token: dev)
        }
        #endif
    }

    var isSignedIn: Bool { token != nil }
    var client: APIClient { APIClient(baseURL: APIClient.configuredBaseURL, token: token) }

    func requestCode(for email: String) async throws(APIError) -> String {
        nonisolated struct Body: Encodable { let email: String }
        nonisolated struct Response: Decodable { let request: String }
        let response = try await client.send(.post, "auth/email", body: Body(email: email), as: Response.self)
        return response.request
    }

    func verify(request: String, code: String) async throws(APIError) {
        nonisolated struct Body: Encodable { let request, code, device, timeZone: String }
        nonisolated struct Response: Decodable { let token: String }
        let body = Body(request: request, code: code, device: UIDevice.current.name, timeZone: TimeZone.current.identifier)
        let response = try await client.send(.post, "auth/email/verify", body: body, as: Response.self)
        signIn(token: response.token)
    }

    func signIn(token: String) {
        storage.write(token)
        self.token = token
    }

    func signOut() async {
        _ = try? await client.send(.post, "auth/signout", as: APIClient.Empty.self)
        forget()
    }

    /// Signs in again for an action that needs a recent sign-in, then ends the session it replaces.
    func confirmIdentity(request: String, code: String) async throws(APIError) {
        let replaced = client
        try await verify(request: request, code: code)
        #if DEBUG
        // The launch token signs in again on every launch, so it stays valid.
        if replaced.token == UserDefaults.standard.string(forKey: "devToken") { return }
        #endif
        _ = try? await replaced.send(.post, "auth/signout", as: APIClient.Empty.self)
    }

    /// Deleting the account ended every session already, so there's nothing to sign out of.
    func accountDeleted(on date: String) {
        deletionDate = date
        forget()
    }

    /// Drops a token the server no longer accepts.
    func handle(_ error: APIError) {
        if error.isUnauthorized { forget() }
    }

    private func forget() {
        storage.write(nil)
        token = nil
    }
}
