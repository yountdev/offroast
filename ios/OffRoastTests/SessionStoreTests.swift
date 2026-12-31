import Foundation
import Testing
@testable import OffRoast

// SessionStore reads and writes the real Keychain in its initializer, signIn and sign-out,
// and its requests go to the network, so only the error rule it relies on is tested here.
@Suite("Session errors")
struct SessionStoreTests {
    @Test func unauthorizedResponseIsTheOnlyErrorThatSignsOut() {
        #expect(APIError.server(status: 401, code: "unauthenticated", message: "Sign in again.").isUnauthorized)
        #expect(!APIError.server(status: 403, code: "forbidden", message: "No.").isUnauthorized)
        #expect(!APIError.server(status: 500, code: "internal", message: "Oops.").isUnauthorized)
        #expect(!APIError.transport("offline").isUnauthorized)
        #expect(!APIError.decoding("bad json").isUnauthorized)
        #expect(!APIError.cancelled.isUnauthorized)
    }
}

@MainActor
@Suite("SessionStore")
struct SessionStoreStateTests {
    nonisolated final class Box: @unchecked Sendable { var token: String? }

    private func store(_ box: Box) -> SessionStore {
        SessionStore(storage: TokenStorage(read: { box.token }, write: { box.token = $0 }), readsLaunchToken: false)
    }

    @Test func signedOutWithNothingStored() {
        #expect(!store(Box()).isSignedIn)
    }

    @Test func readsAStoredToken() {
        let box = Box(); box.token = "abc"
        let session = store(box)
        #expect(session.isSignedIn)
        #expect(session.token == "abc")
    }

    @Test func signInStoresTheToken() {
        let box = Box()
        let session = store(box)
        session.signIn(token: "xyz")
        #expect(session.isSignedIn)
        #expect(box.token == "xyz")
    }

    @Test func unauthorizedErrorSignsOut() {
        let box = Box(); box.token = "abc"
        let session = store(box)
        session.handle(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func aLateRefusalOfAReplacedTokenKeepsTheNewSession() {
        let session = store(Box())
        session.signIn(token: "replaced-old")
        let old = session.client
        session.signIn(token: "replaced-new")

        session.handle(old.error(from: Data(), status: 401))
        #expect(session.token == "replaced-new")

        session.handle(session.client.error(from: Data(), status: 401))
        #expect(!session.isSignedIn)
    }

    @Test func otherErrorsKeepTheSession() {
        let box = Box(); box.token = "abc"
        let session = store(box)
        session.handle(.server(status: 500, code: "INTERNAL_SERVER_ERROR", message: "Oops"))
        session.handle(.transport("offline"))
        session.handle(.cancelled)
        #expect(session.isSignedIn)
        #expect(box.token == "abc")
    }
}
