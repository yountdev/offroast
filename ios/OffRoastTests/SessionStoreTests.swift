import Foundation
import Security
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

    @Test func keychainErrorProvidesLocalizedDescriptions() {
        let readError = KeychainError(operation: .read, status: errSecInteractionNotAllowed)
        let writeError = KeychainError(operation: .write, status: errSecAuthFailed)
        let deleteError = KeychainError(operation: .delete, status: errSecNotAvailable)

        #expect(readError.operation == .read)
        #expect(readError.status == errSecInteractionNotAllowed)
        #expect(!(readError.errorDescription ?? "").isEmpty)
        #expect(!(writeError.errorDescription ?? "").isEmpty)
        #expect(!(deleteError.errorDescription ?? "").isEmpty)
    }
}

@MainActor
@Suite("SessionStore")
struct SessionStoreStateTests {
    nonisolated final class Box: @unchecked Sendable {
        var token: String?
        var readError: KeychainError?
        var writeError: KeychainError?
        var deleteCalls = 0
    }

    private func makeDefaults() -> UserDefaults {
        let suite = "SessionStoreStateTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    private func store(_ box: Box, defaults: UserDefaults? = nil) -> SessionStore {
        SessionStore(
            storage: TokenStorage(
                read: {
                    if let error = box.readError { throw error }
                    return box.token
                },
                write: { value in
                    if value == nil { box.deleteCalls += 1 }
                    if let error = box.writeError { throw error }
                    box.token = value
                }
            ),
            readsLaunchToken: false,
            defaults: defaults ?? makeDefaults()
        )
    }

    @Test func signedOutWithNothingStored() {
        let session = store(Box())
        #expect(!session.isSignedIn)
        #expect(!session.hasUnreadableSession)
    }

    @Test func readsAStoredToken() {
        let box = Box(); box.token = "abc"
        let session = store(box)
        #expect(session.isSignedIn)
        #expect(!session.hasUnreadableSession)
        #expect(session.token == "abc")
    }

    @Test func signInStoresTheToken() throws {
        let box = Box()
        let session = store(box)
        try session.signIn(token: "xyz")
        #expect(session.isSignedIn)
        #expect(!session.hasUnreadableSession)
        #expect(box.token == "xyz")
    }

    @Test func unauthorizedErrorSignsOut() {
        let box = Box(); box.token = "abc"
        let session = store(box)
        session.handle(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func aLateRefusalOfAReplacedTokenKeepsTheNewSession() throws {
        let session = store(Box())
        try session.signIn(token: "replaced-old")
        let old = session.client
        try session.signIn(token: "replaced-new")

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

    @Test func unreadableKeychainMarksSessionUnreadableAndRecoversOnReload() {
        let box = Box()
        box.token = "stored-token"
        box.readError = KeychainError(operation: .read, status: errSecInteractionNotAllowed)

        let session = store(box)
        #expect(!session.isSignedIn)
        #expect(session.hasUnreadableSession)

        // Still unreadable: flag stays set.
        session.reloadTokenIfNeeded()
        #expect(!session.isSignedIn)
        #expect(session.hasUnreadableSession)

        // Once unlocked, reload recovers the token and clears the unreadable flag.
        box.readError = nil
        session.reloadTokenIfNeeded()
        #expect(session.isSignedIn)
        #expect(session.token == "stored-token")
        #expect(!session.hasUnreadableSession)
    }

    @Test func unreadableKeychainClearsFlagWhenNoTokenExistsOnReload() {
        let box = Box()
        box.readError = KeychainError(operation: .read, status: errSecInteractionNotAllowed)

        let session = store(box)
        #expect(!session.isSignedIn)
        #expect(session.hasUnreadableSession)

        box.readError = nil
        session.reloadTokenIfNeeded()
        #expect(!session.isSignedIn)
        #expect(!session.hasUnreadableSession)
    }

    @Test func signInFailureThrowsWithoutEnteringSignedInState() {
        let box = Box()
        box.writeError = KeychainError(operation: .write, status: errSecAuthFailed)
        let session = store(box)

        #expect(throws: KeychainError(operation: .write, status: errSecAuthFailed)) {
            try session.signIn(token: "unpersisted-token")
        }
        #expect(!session.isSignedIn)
        #expect(session.token == nil)
        #expect(box.token == nil)
    }

    @Test func signInFailureKeepsExistingSessionIntact() throws {
        let box = Box()
        let session = store(box)
        try session.signIn(token: "existing-token")

        box.writeError = KeychainError(operation: .write, status: errSecAuthFailed)
        #expect(throws: KeychainError(operation: .write, status: errSecAuthFailed)) {
            try session.signIn(token: "replacement-token")
        }
        #expect(session.isSignedIn)
        #expect(session.token == "existing-token")
        #expect(!RetiredTokens.contains("existing-token"))
    }

    @Test func failedDeleteRetiresTokenAndRetriesOnNextLaunch() {
        let defaults = makeDefaults()
        let box = Box()
        box.token = "token-to-forget"
        let session = store(box, defaults: defaults)

        box.writeError = KeychainError(operation: .delete, status: errSecInteractionNotAllowed)
        session.handle(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))

        #expect(!session.isSignedIn)
        #expect(!session.hasUnreadableSession)
        #expect(RetiredTokens.contains("token-to-forget"))
        #expect(box.token == "token-to-forget")
        #expect(box.deleteCalls == 1)

        // Next launch while delete still fails: does not restore stale token.
        let relaunchedStillFailing = store(box, defaults: defaults)
        #expect(!relaunchedStillFailing.isSignedIn)
        #expect(!relaunchedStillFailing.hasUnreadableSession)
        #expect(box.deleteCalls == 2)

        // Next launch once Keychain delete succeeds: removes stale token and clears pending flag.
        box.writeError = nil
        let relaunchedRecovered = store(box, defaults: defaults)
        #expect(!relaunchedRecovered.isSignedIn)
        #expect(!relaunchedRecovered.hasUnreadableSession)
        #expect(box.token == nil)
        #expect(box.deleteCalls == 3)
    }
}
