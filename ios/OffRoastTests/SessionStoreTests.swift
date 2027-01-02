import Foundation
import Security
import Testing
import UIKit

@testable import OffRoast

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

    private let base = URL(string: "https://api.test/")!

    private func makeDefaults() -> UserDefaults {
        let suite = "SessionStoreStateTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    private func store(_ box: Box, defaults: UserDefaults? = nil, session: URLSession = .shared) -> SessionStore {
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
            urlSession: session,
            readsLaunchToken: false,
            defaults: defaults ?? makeDefaults(),
            baseURL: base
        )
    }

    private func makeStore(_ box: Box = Box(), _ handler: @escaping StubProtocol.Handler) -> (
        session: SessionStore, stub: StubSession
    ) {
        let stub = StubSession(handler)
        return (store(box, session: stub.session), stub)
    }

    @Test func signedOutWithNothingStored() {
        let session = store(Box())
        #expect(!session.isSignedIn)
        #expect(!session.hasUnreadableSession)
    }

    @Test func readsAStoredToken() {
        let box = Box()
        box.token = "abc"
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
        let box = Box()
        box.token = "unauth-\(UUID())"
        let session = store(box)
        session.handle(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
    }

    @Test func aLateRefusalOfAReplacedTokenKeepsTheNewSession() throws {
        let session = store(Box())
        try session.signIn(token: "replaced-old-\(UUID())")
        let old = session.client
        let replacement = "replaced-new-\(UUID())"
        try session.signIn(token: replacement)

        session.handle(old.error(from: Data(), status: 401))
        #expect(session.token == replacement)

        session.handle(session.client.error(from: Data(), status: 401))
        #expect(!session.isSignedIn)
    }

    @Test func otherErrorsKeepTheSession() {
        let box = Box()
        box.token = "other-\(UUID())"
        let expected = box.token
        let session = store(box)
        session.handle(.server(status: 500, code: "INTERNAL_SERVER_ERROR", message: "Oops"))
        session.handle(.transport("offline"))
        session.handle(.cancelled)
        #expect(session.isSignedIn)
        #expect(box.token == expected)
    }

    // MARK: - Auth lifecycle methods

    @Test func signUpOptionsFetchesAndDecodesOptions() async throws {
        let (session, stub) = makeStore { _ in
            .json(#"{"mode":"invite","paused":true,"paused_until":"2027-01-01T00:00:00Z","site_key":"turnstile-key"}"#)
        }

        let options = try await session.signUpOptions()

        #expect(stub.requests.first?.method == "GET")
        #expect(stub.requests.first?.path == "/api/v1/auth/signup")
        #expect(
            options
                == SignUpOptions(
                    mode: .invite, paused: true, pausedUntil: "2027-01-01T00:00:00Z", siteKey: "turnstile-key"))
    }

    @Test func requestCodeSendsEmailAndSignUpPayload() async throws {
        let (session, stub) = makeStore { _ in .json(#"{"request":"req-1"}"#) }

        let signInRequest = try await session.requestCode(for: "a@b.example")
        #expect(signInRequest == "req-1")
        let first = try #require(stub.requests.first)
        #expect(first.method == "POST")
        #expect(first.path == "/api/v1/auth/email")
        let signInBody = try first.jsonObject()
        #expect(signInBody["email"] as? String == "a@b.example")
        #expect(signInBody["signup"] == nil)

        _ = try await session.requestCode(for: "new@b.example", signUp: SignUp(invite: "COFFEE", spamToken: "cf-tok"))
        let second = try #require(stub.requests.last)
        let signUpBody = try second.jsonObject()
        #expect(signUpBody["email"] as? String == "new@b.example")
        #expect(signUpBody["signup"] as? Bool == true)
        #expect(signUpBody["invite"] as? String == "COFFEE")
        #expect(signUpBody["turnstile_token"] as? String == "cf-tok")
    }

    @Test func verifyStoresReturnedTokenAndRevivesIt() async throws {
        let box = Box()
        let issued = "verified-\(UUID())"
        RetiredTokens.retire(issued)
        let (session, stub) = makeStore(box) { _ in .json(#"{"token":"\#(issued)"}"#) }

        try await session.verify(request: "req-9", code: "123456")

        let request = try #require(stub.requests.first)
        #expect(request.method == "POST")
        #expect(request.path == "/api/v1/auth/email/verify")
        let body = try request.jsonObject()
        #expect(body["request"] as? String == "req-9")
        #expect(body["code"] as? String == "123456")
        #expect(body["device"] as? String == UIDevice.current.name)
        #expect(body["time_zone"] as? String == TimeZone.current.identifier)
        #expect(session.token == issued)
        #expect(box.token == issued)
        #expect(!RetiredTokens.contains(issued))
    }

    @Test func followDeviceTimeZoneSkipsWhenSignedOut() async {
        let (session, stub) = makeStore { _ in .empty() }
        await session.followDeviceTimeZone()
        #expect(stub.requests.isEmpty)
    }

    @Test func followDeviceTimeZoneSkipsPatchWhenAlreadyMatching() async {
        let box = Box()
        box.token = "tz-match-\(UUID())"
        let device = TimeZone.current.identifier
        let (session, stub) = makeStore(box) { _ in
            .json(#"{"email":"a@b.example","time_zone":"\#(device)","deleting_at":null,"sessions":[],"activity":[]}"#)
        }

        await session.followDeviceTimeZone()

        #expect(stub.requests.map { "\($0.method ?? "") \($0.path)" } == ["GET /api/v1/account"])
    }

    @Test func followDeviceTimeZonePatchesWhenDifferent() async throws {
        let box = Box()
        box.token = "tz-diff-\(UUID())"
        let device = TimeZone.current.identifier
        let other = device == "UTC" ? "America/New_York" : "UTC"
        let (session, stub) = makeStore(box) { request in
            if request.method == "GET" {
                return .json(
                    #"{"email":"a@b.example","time_zone":"\#(other)","deleting_at":null,"sessions":[],"activity":[]}"#)
            }
            return .json(#"{"time_zone":"\#(device)"}"#)
        }

        await session.followDeviceTimeZone()

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/account",
                "PATCH /api/v1/account",
            ])
        #expect(try stub.requests.last?.jsonObject()["time_zone"] as? String == device)
    }

    @Test func followDeviceTimeZoneSignsOutOnUnauthorized() async {
        let box = Box()
        box.token = "tz-401-\(UUID())"
        let oldToken = box.token!
        let (session, _) = makeStore(box) { _ in
            .json(#"{"error":{"code":"UNAUTHORIZED","message":"Expired"}}"#, status: 401)
        }

        await session.followDeviceTimeZone()

        #expect(!session.isSignedIn)
        #expect(box.token == nil)
        #expect(RetiredTokens.contains(oldToken))
    }

    @Test func signOutPostsSignOutClearsStorageAndRetiresToken() async {
        let box = Box()
        box.token = "signout-\(UUID())"
        let oldToken = box.token!
        let (session, stub) = makeStore(box) { _ in .empty(status: 204) }

        await session.signOut()

        #expect(stub.requests.first?.method == "POST")
        #expect(stub.requests.first?.path == "/api/v1/auth/signout")
        #expect(stub.requests.first?.header("Authorization") == "Bearer \(oldToken)")
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
        #expect(RetiredTokens.contains(oldToken))
    }

    @Test func signOutStillClearsLocalSessionWhenServerFails() async {
        let box = Box()
        box.token = "signout-fail-\(UUID())"
        let oldToken = box.token!
        let (session, _) = makeStore(box) { _ in throw URLError(.notConnectedToInternet) }

        await session.signOut()

        #expect(!session.isSignedIn)
        #expect(box.token == nil)
        #expect(RetiredTokens.contains(oldToken))
    }

    @Test func confirmIdentityReplacesTokenAndSignsOutReplacedSession() async throws {
        let box = Box()
        let oldToken = "confirm-old-\(UUID())"
        let newToken = "confirm-new-\(UUID())"
        box.token = oldToken
        let (session, stub) = makeStore(box) { request in
            if request.path == "/api/v1/auth/email/verify" {
                return .json(#"{"token":"\#(newToken)"}"#)
            }
            return .empty(status: 204)
        }

        try await session.confirmIdentity(request: "req-confirm", code: "654321")

        #expect(session.token == newToken)
        #expect(box.token == newToken)
        #expect(RetiredTokens.contains(oldToken))
        #expect(!RetiredTokens.contains(newToken))
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/auth/email/verify",
                "POST /api/v1/auth/signout",
            ])
        #expect(stub.requests.last?.header("Authorization") == "Bearer \(oldToken)")
    }

    @Test func confirmIdentityDoesNotSignOutWhenVerifyFails() async {
        let box = Box()
        let oldToken = "confirm-keep-\(UUID())"
        box.token = oldToken
        let (session, stub) = makeStore(box) { _ in
            .json(#"{"error":{"code":"INVALID_CODE","message":"Wrong code"}}"#, status: 400)
        }

        do {
            try await session.confirmIdentity(request: "req-bad", code: "000000")
            Issue.record("Expected confirmIdentity to throw.")
        } catch {
            #expect(session.token == oldToken)
            #expect(box.token == oldToken)
            #expect(!RetiredTokens.contains(oldToken))
            #expect(stub.requests.map(\.path) == ["/api/v1/auth/email/verify"])
        }
    }

    @Test func accountDeletedRecordsDateClearsSessionAndRetiresToken() {
        let box = Box()
        let oldToken = "deleted-\(UUID())"
        box.token = oldToken
        let session = store(box)

        session.accountDeleted(on: "2027-01-30T00:00:00.000Z")

        #expect(session.deletionDate == "2027-01-30T00:00:00.000Z")
        #expect(!session.isSignedIn)
        #expect(box.token == nil)
        #expect(RetiredTokens.contains(oldToken))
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

    @Test func failedPendingDeletionDuringInitRetriesOnForegroundActivation() {
        let defaults = makeDefaults()
        let box = Box()
        box.token = "token-to-forget"
        let session = store(box, defaults: defaults)

        box.writeError = KeychainError(operation: .delete, status: errSecInteractionNotAllowed)
        session.handle(.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again"))
        #expect(!session.isSignedIn)
        #expect(!session.hasUnreadableSession)
        #expect(box.token == "token-to-forget")
        #expect(box.deleteCalls == 1)

        // Relaunch while still locked: pending deletion fails and leaves hasUnreadableSession false.
        let relaunched = store(box, defaults: defaults)
        #expect(!relaunched.isSignedIn)
        #expect(!relaunched.hasUnreadableSession)
        #expect(box.token == "token-to-forget")
        #expect(box.deleteCalls == 2)

        // Device unlocks and app returns to foreground: reloadTokenIfNeeded retries and deletes the token.
        box.writeError = nil
        relaunched.reloadTokenIfNeeded()
        #expect(!relaunched.isSignedIn)
        #expect(!relaunched.hasUnreadableSession)
        #expect(box.token == nil)
        #expect(box.deleteCalls == 3)

        // Subsequent foreground activations do not repeat the deletion once cleared.
        relaunched.reloadTokenIfNeeded()
        #expect(box.deleteCalls == 3)
    }
}
