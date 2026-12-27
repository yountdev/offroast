import Foundation
import Observation
import UIKit

@MainActor
@Observable
final class SessionStore {
    private(set) var token: String? = Keychain.read("token")

    init() {
        #if DEBUG
        // `simctl launch <udid> app.offroast.ios -devToken <token>` signs in against a local server.
        if let dev = UserDefaults.standard.string(forKey: "devToken"), !dev.isEmpty { signIn(token: dev) }
        #endif
    }

    var isSignedIn: Bool { token != nil }
    var client: APIClient { APIClient(baseURL: APIClient.configuredBaseURL, token: token) }

    func requestCode(email: String) async throws -> String {
        struct Body: Encodable { let email: String }
        let res: EmailRequest = try await client.send("POST", "auth/email", body: Body(email: email))
        return res.request
    }

    func verify(request: String, code: String) async throws {
        struct Body: Encodable { let request, code, device, timeZone: String }
        let body = Body(request: request, code: code, device: UIDevice.current.name, timeZone: TimeZone.current.identifier)
        let res: TokenResponse = try await client.send("POST", "auth/email/verify", body: body)
        signIn(token: res.token)
    }

    func signIn(token: String) {
        Keychain.write(token, for: "token")
        self.token = token
    }

    func signOut() async {
        struct Empty: Decodable {}
        _ = try? await client.send("POST", "auth/signout") as Empty
        Keychain.write(nil, for: "token")
        token = nil
    }

    /// Drops a token the server no longer accepts.
    func handle(_ error: Error) {
        if let api = error as? APIError, api.isUnauthorized {
            Keychain.write(nil, for: "token")
            token = nil
        }
    }
}
