import Foundation
import OSLog
import Observation
import UIKit

/// Where the sign-in token is kept. The Keychain in the app; tests pass their own.
nonisolated struct TokenStorage: Sendable {
    var read: @Sendable () throws -> String?
    var write: @Sendable (String?) throws -> Void

    static let keychain = TokenStorage(
        read: { try Keychain.read("token") }, write: { try Keychain.write($0, for: "token") })
}

/// How to show sign-up, from `GET auth/signup`.
nonisolated struct SignUpOptions: Decodable, Sendable, Equatable {
    enum Mode: String, Decodable, Sendable { case open, invite, closed }

    let mode: Mode
    let paused: Bool
    /// When sign-ups should work again, or nil if that isn't known.
    let pausedUntil: String?
    /// The spam check's site key, or nil when the server has no check.
    let siteKey: String?
}

/// What a sign-up adds to a request for a code. Sending it says the screen showed the terms.
nonisolated struct SignUp: Sendable, Equatable {
    var invite: String?
    var spamToken: String?
}

nonisolated struct CodeRequest: Encodable, Sendable {
    let email: String
    let signup: Bool?
    let invite: String?
    let turnstileToken: String?

    init(email: String, signUp: SignUp?) {
        self.email = email
        signup = signUp.map { _ in true }
        invite = signUp?.invite
        turnstileToken = signUp?.spamToken
    }
}

@Observable
final class SessionStore {
    private static let pendingDeletionKey = "pendingTokenDeletion"

    private let storage: TokenStorage
    private let defaults: UserDefaults
    private let baseURL: URL?
    private let urlSession: URLSession
    private(set) var token: String?
    /// True when reading the stored token failed (e.g., while the device is locked), so local caches shouldn't be wiped.
    private(set) var hasUnreadableSession = false
    /// When a just-deleted account goes for good, shown once after signing out.
    var deletionDate: String?

    init(
        storage: TokenStorage = .keychain,
        urlSession: URLSession = .shared,
        readsLaunchToken: Bool = true,
        defaults: UserDefaults = .standard,
        baseURL: URL? = nil
    ) {
        self.storage = storage
        self.urlSession = urlSession
        self.defaults = defaults
        self.baseURL = baseURL
        if defaults.bool(forKey: Self.pendingDeletionKey) {
            retryPendingDeletion()
        } else {
            readStoredToken()
        }
        guard readsLaunchToken else { return }
        #if DEBUG
        // `simctl launch <udid> app.offroast.ios -devToken <token>` signs in against a local server.
        if let dev = UserDefaults.standard.string(forKey: "devToken"), !dev.isEmpty {
            do {
                try signIn(token: dev)
            } catch {
                Log.app.error("Saving dev token failed: \(error)")
            }
        }
        #endif
    }

    var isSignedIn: Bool { token != nil }
    var client: APIClient {
        APIClient(baseURL: baseURL ?? APIClient.configuredBaseURL, token: token, session: urlSession)
    }

    /// Retries pending Keychain deletion or reading the stored token after a transient Keychain error
    /// once the app becomes active.
    func reloadTokenIfNeeded() {
        if defaults.bool(forKey: Self.pendingDeletionKey) {
            retryPendingDeletion()
            return
        }
        guard hasUnreadableSession else { return }
        readStoredToken()
    }

    func signUpOptions() async throws(APIError) -> SignUpOptions {
        try await client.send(.get, "auth/signup")
    }

    func requestCode(for email: String, signUp: SignUp? = nil) async throws(APIError) -> String {
        nonisolated struct Response: Decodable { let request: String }
        let body = CodeRequest(email: email, signUp: signUp)
        let response = try await client.send(.post, "auth/email", body: body, as: Response.self)
        return response.request
    }

    func verify(request: String, code: String) async throws {
        nonisolated struct Body: Encodable { let request, code, device, timeZone: String }
        nonisolated struct Response: Decodable { let token: String }
        let body = Body(
            request: request, code: code, device: UIDevice.current.name, timeZone: TimeZone.current.identifier)
        let response = try await client.send(.post, "auth/email/verify", body: body, as: Response.self)
        try signIn(token: response.token)
    }

    /// Keeps the account's time zone on the phone's, for reminders and the website. A failure waits for the next launch.
    func followDeviceTimeZone() async {
        guard isSignedIn else { return }
        let client = client
        let device = TimeZone.current.identifier
        do throws(APIError) {
            if try await client.accountDetails().timeZone != device { _ = try await client.setTimeZone(device) }
        } catch {
            if !error.isCancelled {
                Log.auth.error("Syncing device time zone failed: \(error.localizedDescription, privacy: .private)")
            }
            handle(error)
        }
    }

    func signIn(token: String) throws {
        try storage.write(token)
        if let replaced = self.token, replaced != token { RetiredTokens.retire(replaced) }
        RetiredTokens.revive(token)
        self.token = token
        hasUnreadableSession = false
        defaults.removeObject(forKey: Self.pendingDeletionKey)
    }

    func signOut() async {
        do throws(APIError) {
            _ = try await client.send(.post, "auth/signout", as: APIClient.Empty.self)
        } catch {
            Log.auth.warning("Sign-out request failed: \(error.localizedDescription, privacy: .private)")
        }
        forget()
    }

    /// Signs in again for an action that needs a recent sign-in, then ends the session it replaces.
    func confirmIdentity(request: String, code: String) async throws {
        let replaced = client
        try await verify(request: request, code: code)
        #if DEBUG
        // The launch token signs in again on every launch, so it stays valid.
        if replaced.token == UserDefaults.standard.string(forKey: "devToken") { return }
        #endif
        do throws(APIError) {
            _ = try await replaced.send(.post, "auth/signout", as: APIClient.Empty.self)
        } catch {
            Log.auth.warning(
                "Replacing previous session sign-out failed: \(error.localizedDescription, privacy: .private)")
        }
    }

    /// Deleting the account ended every session already, so there's nothing to sign out of.
    func accountDeleted(on date: String) {
        deletionDate = date
        forget()
    }

    /// Drops a token the server no longer accepts.
    func handle(_ error: APIError) {
        if error.isUnauthorized {
            Log.auth.warning("Clearing session after unauthorized response")
            forget()
        }
    }

    private func readStoredToken() {
        do {
            token = try storage.read()
            hasUnreadableSession = false
        } catch {
            token = nil
            hasUnreadableSession = true
            Log.app.error("Reading stored token failed: \(error)")
        }
    }

    private func retryPendingDeletion() {
        do {
            try storage.write(nil)
            defaults.removeObject(forKey: Self.pendingDeletionKey)
        } catch {
            Log.app.error("Retrying stored token deletion failed: \(error)")
        }
    }

    private func forget() {
        if let token { RetiredTokens.retire(token) }
        token = nil
        hasUnreadableSession = false
        do {
            try storage.write(nil)
            defaults.removeObject(forKey: Self.pendingDeletionKey)
        } catch {
            defaults.set(true, forKey: Self.pendingDeletionKey)
            Log.app.error("Deleting stored token failed: \(error)")
        }
    }
}
