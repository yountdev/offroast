import Foundation
import Testing

@testable import OffRoast

@MainActor
@Suite("Sign-up")
struct SignUpTests {
    private func json(_ request: CodeRequest) throws -> [String: AnyHashable] {
        let data = try APIClient.encoder.encode(request)
        return try #require(JSONSerialization.jsonObject(with: data) as? [String: AnyHashable])
    }

    @Test func signingInNeverAsksForAnAccount() throws {
        #expect(try json(CodeRequest(email: "a@b.com", signUp: nil)) == ["email": "a@b.com"])
    }

    @Test func signingUpSendsTheCheckAndInvite() throws {
        let request = CodeRequest(email: "a@b.com", signUp: SignUp(invite: "ABCD-2345", spamToken: "t"))
        #expect(
            try json(request) == ["email": "a@b.com", "signup": true, "invite": "ABCD-2345", "turnstile_token": "t"])
    }

    @Test func readsTheServersOptions() throws {
        let body = Data(#"{"mode":"invite","paused":false,"paused_until":null,"site_key":"key"}"#.utf8)
        let options = try APIClient.decoder.decode(SignUpOptions.self, from: body)
        #expect(options == SignUpOptions(mode: .invite, paused: false, pausedUntil: nil, siteKey: "key"))
    }

    @Test func readsTheSpamChecksMessages() {
        #expect(SpamCheckMessage(["type": "token", "value": "t"]) == .token("t"))
        #expect(SpamCheckMessage(["type": "before-interactive"]) == .interactive(true))
        #expect(SpamCheckMessage(["type": "token"]) == nil)
        #expect(SpamCheckMessage("token") == nil)
    }
}
