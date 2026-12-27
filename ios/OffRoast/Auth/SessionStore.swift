import Foundation
import Observation
import UIKit

@Observable
final class SessionStore {
    private(set) var token: String? = Keychain.read("token")

    init() {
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
        Keychain.write(token, for: "token")
        self.token = token
    }

    func signOut() async {
        _ = try? await client.send(.post, "auth/signout", as: APIClient.Empty.self)
        forget()
    }

    /// Drops a token the server no longer accepts.
    func handle(_ error: APIError) {
        if error.isUnauthorized { forget() }
    }

    private func forget() {
        Keychain.write(nil, for: "token")
        token = nil
    }
}
