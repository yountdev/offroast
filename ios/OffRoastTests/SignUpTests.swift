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

    @Test func signUpOptionsLoadStateSurfacesErrorsIgnoresCancellationAndRecoversOnRetry() {
        var state = SignUpOptionsLoadState()

        let result1 = state.recordFailure(.cancelled)
        #expect(!result1)
        #expect(state.error == nil)
        #expect(!state.showsRetry)

        let result2 = state.recordFailure(.transport("The Internet connection appears to be offline."))
        #expect(result2)
        #expect(state.options == nil)
        #expect(state.error == "The Internet connection appears to be offline.")
        #expect(state.showsRetry)

        // A cancelled retry must not clear or overwrite the surfaced error.
        let result3 = state.recordFailure(.cancelled)
        #expect(!result3)
        #expect(state.error == "The Internet connection appears to be offline.")
        #expect(state.showsRetry)

        let loaded = SignUpOptions(mode: .open, paused: false, pausedUntil: nil, siteKey: "key")
        state.recordSuccess(loaded)
        #expect(state.options == loaded)
        #expect(state.error == nil)
        #expect(!state.showsRetry)

        // A later refresh failure keeps cached options so account creation stays available.
        let result4 = state.recordFailure(.server(status: 503, code: "UNAVAILABLE", message: "Service unavailable"))
        #expect(result4)
        #expect(state.options == loaded)
        #expect(state.error == "Service unavailable")
        #expect(!state.showsRetry)
    }
}
