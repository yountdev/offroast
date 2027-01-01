import Foundation
import Testing

@testable import OffRoast

@Suite("API client")
struct APIClientTests {
    private let base = URL(string: "https://api.test/")!

    private let sampleBagJSON =
        #"{"id":1,"name":"Kamwangi","state":"sealed","caffeine":"regular","amount_g":250,"processing":[],"varietals":[],"tasting_notes":[]}"#

    private func makeClient(token: String? = "t", answering handler: @escaping StubProtocol.Handler) -> (
        client: APIClient, stub: StubSession
    ) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: token, session: stub.session), stub)
    }

    // MARK: - Core headers, images & existing coverage

    @Test func sendsTheBearerTokenAndTodaysDate() async throws {
        let (client, stub) = makeClient { _ in .json("[]") }
        _ = try await client.bags()

        let request = try #require(stub.requests.first)
        #expect(request.method == "GET")
        #expect(request.path == "/api/v1/bags")
        #expect(request.header("Authorization") == "Bearer t")
        let date = try #require(request.header("X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
    }

    @Test func sendsIfNoneMatchAndMapsNotModified() async throws {
        let (client, stub) = makeClient { _ in .empty(status: 304) }
        let result = try await client.image(for: 1, etag: "\"abc\"")

        #expect(stub.requests.first?.header("If-None-Match") == "\"abc\"")
        guard case .notModified = result else {
            Issue.record("Expected .notModified, got \(result)")
            return
        }
    }

    @Test func maps404ToNoImage() async throws {
        let (client, _) = makeClient { _ in .empty(status: 404) }
        let result = try await client.image(for: 1, etag: nil)

        guard case .none = result else {
            Issue.record("Expected .none, got \(result)")
            return
        }
    }

    @Test func mapsOKToImageDataWithETag() async throws {
        let (client, _) = makeClient { _ in
            StubResponse(status: 200, headers: ["ETag": "\"v2\""], body: Data("jpeg".utf8))
        }
        let result = try await client.image(for: 1, etag: nil)

        guard case .image(let data, let etag) = result else {
            Issue.record("Expected .image, got \(result)")
            return
        }
        #expect(data == Data("jpeg".utf8))
        #expect(etag == "\"v2\"")
    }

    @Test func imageThrowsServerErrorOnUnexpectedStatus() async {
        let (client, _) = makeClient { _ in
            .json(#"{"error":{"code":"INTERNAL_ERROR","message":"Boom"}}"#, status: 500)
        }

        do {
            _ = try await client.image(for: 1, etag: nil)
            Issue.record("Expected image to throw.")
        } catch {
            #expect(error == .server(status: 500, code: "INTERNAL_ERROR", message: "Boom"))
        }
    }

    @Test func uploadImageSendsJPEGAndReturnsKey() async throws {
        let payload = Data([0xFF, 0xD8, 0xFF])
        let (client, stub) = makeClient { _ in .json(#"{"image_key":"users/1/images/bags/1-abc.jpg"}"#) }

        let key = try await client.uploadImage(payload, for: 1)

        #expect(key == "users/1/images/bags/1-abc.jpg")
        let request = try #require(stub.requests.first)
        #expect(request.method == "PUT")
        #expect(request.path == "/api/v1/bags/1/image")
        #expect(request.header("Content-Type") == "image/jpeg")
        #expect(request.body == payload)
    }

    @Test func uploadTooLargeThrowsTheServerError() async throws {
        let body = Data(#"{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Image must be under 5 MB."}}"#.utf8)
        let (client, _) = makeClient { _ in
            StubResponse(status: 413, headers: ["Content-Type": "application/json"], body: body)
        }

        do {
            _ = try await client.uploadImage(Data([0xFF, 0xD8, 0xFF]), for: 1)
            Issue.record("Expected uploadImage to throw.")
        } catch {
            guard case .server(let status, let code, let message) = error else {
                Issue.record("Expected a server error, got \(error)")
                return
            }
            #expect(status == 413)
            #expect(code == "PAYLOAD_TOO_LARGE")
            #expect(message == "Image must be under 5 MB.")
        }
    }

    @Test func removeImageAndSetImageFromURL() async throws {
        let (client, stub) = makeClient { request in
            if request.method == "DELETE" { return .empty(status: 204) }
            return .json(#"{"image_key":"users/1/images/bags/4-url.jpg"}"#)
        }

        try await client.removeImage(for: 4)
        try await client.setImage(from: URL(string: "https://roaster.example/photo.jpg")!, for: 4)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "DELETE /api/v1/bags/4/image",
                "POST /api/v1/bags/4/image/url",
            ])
        #expect(try stub.requests.last?.jsonObject()["image_url"] as? String == "https://roaster.example/photo.jpg")
    }

    @Test func decodesImageCandidates() async throws {
        let (client, stub) = makeClient { _ in .json(#"{"urls":["https://a.example/1.jpg"]}"#) }
        let urls = try await client.imageCandidates(for: 1)
        #expect(stub.requests.first?.path == "/api/v1/bags/1/image/candidates")
        #expect(urls == [URL(string: "https://a.example/1.jpg")!])
    }

    @Test func cancelledErrorIsDistinctFromOffline() {
        #expect(APIError.cancelled.isCancelled)
        #expect(!APIError.cancelled.isOffline)
        #expect(!APIError.cancelled.isUnauthorized)
        #expect(APIError.transport("offline").isOffline)
        #expect(!APIError.transport("offline").isCancelled)
    }

    @Test func transportErrorClassifiesCancellationAndTransportErrors() {
        #expect(APIClient.transportError(from: CancellationError()) == .cancelled)
        #expect(APIClient.transportError(from: URLError(.cancelled)) == .cancelled)

        let offline = APIClient.transportError(from: URLError(.notConnectedToInternet))
        #expect(offline.isOffline)
        #expect(!offline.isCancelled)
    }

    @Test func urlErrorCancelledMapsToCancelledAcrossEndpoints() async {
        let client = makeClient { _ in throw URLError(.cancelled) }

        do throws(APIError) {
            _ = try await client.bags()
            Issue.record("Expected send to throw .cancelled.")
        } catch {
            #expect(error == .cancelled)
        }

        do throws(APIError) {
            _ = try await client.image(for: 1, etag: nil)
            Issue.record("Expected raw to throw .cancelled.")
        } catch {
            #expect(error == .cancelled)
        }

        do throws(APIError) {
            _ = try await client.export(nil)
            Issue.record("Expected export to throw .cancelled.")
        } catch {
            #expect(error == .cancelled)
        }
    }

    @Test func cancelledTaskThrowsCancelledAcrossEndpoints() async {
        let client = makeClient { _ in (200, [:], Data("[]".utf8)) }

        let sendError = await Task { () async -> APIError? in
            withUnsafeCurrentTask { $0?.cancel() }
            do throws(APIError) {
                _ = try await client.bags()
                return nil
            } catch {
                return error
            }
        }.value
        #expect(sendError == .cancelled)

        let rawError = await Task { () async -> APIError? in
            withUnsafeCurrentTask { $0?.cancel() }
            do throws(APIError) {
                _ = try await client.image(for: 1, etag: nil)
                return nil
            } catch {
                return error
            }
        }.value
        #expect(rawError == .cancelled)

        let exportError = await Task { () async -> APIError? in
            withUnsafeCurrentTask { $0?.cancel() }
            do throws(APIError) {
                _ = try await client.export(nil)
                return nil
            } catch {
                return error
            }
        }.value
        #expect(exportError == .cancelled)
    }

    @Test func offlineTransportErrorRemainsOfflineAcrossEndpoints() async {
        let client = makeClient { _ in throw URLError(.notConnectedToInternet) }

        do throws(APIError) {
            _ = try await client.bags()
            Issue.record("Expected send to throw .transport.")
        } catch {
            #expect(error.isOffline)
            #expect(!error.isCancelled)
        }

        do throws(APIError) {
            _ = try await client.image(for: 1, etag: nil)
            Issue.record("Expected raw to throw .transport.")
        } catch {
            #expect(error.isOffline)
            #expect(!error.isCancelled)
        }

        do throws(APIError) {
            _ = try await client.export(nil)
            Issue.record("Expected export to throw .transport.")
        } catch {
            #expect(error.isOffline)
            #expect(!error.isCancelled)
        }
    }

    @Test func uploadImageReturnsNilWhenImageKeyDecodeFails() async throws {
        let client = makeClient { _ in (200, [:], Data("not json".utf8)) }
        let key = try await client.uploadImage(Data([0xFF, 0xD8, 0xFF]), for: 1)
        #expect(key == nil)
    }

    @Test func isNotFoundMatchesOnlyHTTP404() {
        #expect(APIError.server(status: 404, code: "NOT_FOUND", message: "Not found.").isNotFound)
        #expect(!APIError.server(status: 401, code: "UNAUTHORIZED", message: "Sign in again.").isNotFound)
        #expect(!APIError.server(status: 500, code: "INTERNAL_SERVER_ERROR", message: "Oops.").isNotFound)
        #expect(!APIError.transport("offline").isNotFound)
        #expect(!APIError.decoding("bad json").isNotFound)
    }

    @Test func exportSendsQueryHeadersAndParsesFilename() async throws {
        let payload = Data(#"{"version":1}"#.utf8)
        let client = makeClient { _ in
            (200, ["Content-Disposition": #"attachment; filename="offroast-2026-12-28-partial.json""#], payload)
        }
        var picked = ExportRequest()
        picked.parts = [.tags]

        let download = try await client.export(picked)

        let request = try #require(LegacyStubProtocol.requests.first)
        #expect(request.httpMethod == "GET")
        let url = try #require(request.url)
        let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(components.path == "/api/v1/export")
        #expect(components.queryItems == picked.queryItems)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t")
        let date = try #require(request.value(forHTTPHeaderField: "X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
        #expect(download.data == payload)
        #expect(download.filename == "offroast-2026-12-28-partial.json")
    }

    @Test func exportMapsServerError() async throws {
        let body = Data(#"{"error":{"code":"FORBIDDEN","message":"Sign in again to export."}}"#.utf8)
        let client = makeClient { _ in (403, ["Content-Type": "application/json"], body) }

        do {
            _ = try await client.export(nil)
            Issue.record("Expected export to throw.")
        } catch {
            guard case .server(let status, let code, let message) = error else {
                Issue.record("Expected a server error, got \(error)")
                return
            }
            #expect(status == 403)
            #expect(code == "FORBIDDEN")
            #expect(message == "Sign in again to export.")
        }
    }

    @Test func sendForwardsQueryBodyAndJSONHeaders() async throws {
        nonisolated struct Payload: Encodable, Sendable { let userName: String }
        let client = makeClient { _ in (204, [:], Data()) }

        _ = try await client.send(
            .post,
            "bags",
            body: Payload(userName: "matt"),
            query: [URLQueryItem(name: "since", value: "42")],
            as: APIClient.Empty.self
        )

        let request = try #require(LegacyStubProtocol.requests.first)
        #expect(request.httpMethod == "POST")
        let url = try #require(request.url)
        let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(components.path == "/api/v1/bags")
        #expect(components.queryItems == [URLQueryItem(name: "since", value: "42")])
        #expect(request.value(forHTTPHeaderField: "Accept") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t")
        let date = try #require(request.value(forHTTPHeaderField: "X-Client-Date"))
        #expect(date.firstMatch(of: /^\d{4}-\d{2}-\d{2}$/) != nil)
    }

    @Test func sendThrowsDecodingErrorWhenBodyEncodingFails() async throws {
        nonisolated struct Unencodable: Encodable, Sendable {
            let value = Double.nan
        }
        let client = makeClient { _ in (200, [:], Data()) }

        do {
            _ = try await client.send(.post, "bags", body: Unencodable(), as: APIClient.Empty.self)
            Issue.record("Expected send to throw.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected a decoding error, got \(error)")
                return
            }
        }
        #expect(LegacyStubProtocol.requests.isEmpty)
    }

    private func makeClient(answering handler: @escaping LegacyStubProtocol.Handler) -> APIClient {
        APIClient(baseURL: base, token: "t", session: LegacyStubProtocol.install(handler))
    }

    // MARK: - Bags, account, stats, settings & changes

    @Test func fetchesBagAccountStatsSettingsAndUpdatesSettings() async throws {
        let bagJSON = sampleBagJSON
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/bags/1"):
                return .json(bagJSON)
            case ("GET", "/api/v1/account"):
                return .json(#"{"email":"a@b.example","time_zone":"America/New_York","sessions":[],"activity":[]}"#)
            case ("GET", "/api/v1/stats"):
                return .json(
                    #"{"grams_on_hand":500,"bags_on_hand":2,"weekly_grams":250,"runway_weeks":2.0,"roasters":[],"settings":{"weekly_grams":250,"up_next_enabled":true,"show_roast_level":false,"coffee_name_enabled":true}}"#
                )
            case ("GET", "/api/v1/settings"):
                return .json(
                    #"{"weekly_grams":250,"up_next_enabled":true,"show_roast_level":false,"coffee_name_enabled":true}"#)
            case ("PATCH", "/api/v1/settings"):
                return .json(
                    #"{"weekly_grams":180,"up_next_enabled":true,"show_roast_level":false,"coffee_name_enabled":true,"price_tracking":true}"#
                )
            default:
                return .empty(status: 404)
            }
        }

        let bag = try await client.bag(1)
        let account = try await client.accountDetails()
        let stats = try await client.stats()
        let settings = try await client.settings()
        let updated = try await client.updateSettings(AccountSettingsChange(weeklyGrams: 180, priceTracking: true))

        #expect(bag.id == 1)
        #expect(account.email == "a@b.example")
        #expect(stats.gramsOnHand == 500)
        #expect(settings.weeklyGrams == 250)
        #expect(updated.weeklyGrams == 180)
        #expect(updated.priceTracking == true)
        let patchJSON = try #require(stub.requests.last).jsonObject()
        #expect(patchJSON["weekly_grams"] as? Int == 180)
        #expect(patchJSON["price_tracking"] as? Bool == true)
    }

    @Test func changesSendsOptionalSinceCursor() async throws {
        let (client, stub) = makeClient { _ in .json(#"{"cursor":"c2","full":false,"changes":{"bag_notes":[]}}"#) }

        _ = try await client.changes(since: nil)
        _ = try await client.changes(since: "c1")

        #expect(stub.requests.first?.path == "/api/v1/changes")
        #expect(stub.requests.first?.queryItems.isEmpty == true)
        #expect(stub.requests.last?.queryValue(for: "since") == "c1")
    }

    @Test func createsUpdatesAndSetsTastingNotesOnBags() async throws {
        let bagJSON = sampleBagJSON
        let (client, stub) = makeClient { _ in .json(bagJSON) }

        var newBag = NewBag()
        newBag.name = "Worka"
        newBag.roaster = "Sey"
        _ = try await client.create(newBag)
        _ = try await client.update(1, StatePatch(state: .open))
        _ = try await client.setTastingNotes(["Peach", "Floral"], for: 1)
        var patch = BagPatch()
        patch.values[.name] = .string("Renamed")
        patch.values[.region] = .null
        _ = try await client.update(1, patch)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "POST /api/v1/bags",
                "PATCH /api/v1/bags/1",
                "PATCH /api/v1/bags/1",
                "PATCH /api/v1/bags/1",
            ])
        #expect(try stub.requests[0].jsonObject()["name"] as? String == "Worka")
        #expect(try stub.requests[1].jsonObject()["state"] as? String == "open")
        #expect(try stub.requests[2].jsonObject()["tasting_notes"] as? [String] == ["Peach", "Floral"])
        let patchBody = try stub.requests[3].jsonObject()
        #expect(patchBody["name"] as? String == "Renamed")
        #expect(patchBody["region"] is NSNull)
    }

    // MARK: - Notes

    @Test func notesCRUDRequests() async throws {
        let noteJSON = #"{"id":10,"body":"Floral","created_at":"2026-12-27T16:28:00.063Z"}"#
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/bags/3/notes"): return .json("[\(noteJSON)]")
            case ("POST", "/api/v1/bags/3/notes"): return .json(noteJSON)
            case ("PATCH", "/api/v1/notes/10"):
                return .json(#"{"id":10,"body":"Updated","created_at":"2026-12-27T16:28:00.063Z"}"#)
            case ("DELETE", "/api/v1/notes/10"): return .empty(status: 204)
            default: return .empty(status: 404)
            }
        }

        let listed = try await client.notes(for: 3)
        let added = try await client.addNote("Floral", to: 3)
        let edited = try await client.updateNote(10, body: "Updated")
        try await client.deleteNote(10)

        #expect(listed.map(\.id) == [10])
        #expect(added.body == "Floral")
        #expect(edited.body == "Updated")
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/bags/3/notes",
                "POST /api/v1/bags/3/notes",
                "PATCH /api/v1/notes/10",
                "DELETE /api/v1/notes/10",
            ])
        #expect(try stub.requests[1].jsonObject()["body"] as? String == "Floral")
        #expect(try stub.requests[2].jsonObject()["body"] as? String == "Updated")
    }

    // MARK: - Options, explicit null setFamily & saved names

    @Test func optionsManagementAndExplicitNullFamily() async throws {
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/options"):
                return .json(
                    #"{"roasters":[{"id":1,"name":"Sey","kind":null,"family":null,"bags":2,"rest_min_days":14}],"origins":[{"id":2,"name":"Kenya","kind":null,"family":null,"bags":1,"rest_min_days":null}],"regions":[],"producers":[],"farms":[],"tags":[{"id":3,"name":"Washed","kind":"processing","family":null,"bags":3,"rest_min_days":null},{"id":4,"name":"Peach","kind":"tasting_note","family":"stone","bags":2,"rest_min_days":null}]}"#
                )
            case ("POST", "/api/v1/options/roasters/1/merge"):
                return .json(
                    #"{"undo":{"table":"roasters","into":9,"from":{"id":1,"name":"Sey","kind":null,"family":null,"rest_min_days":14},"bags":[1],"added":[],"positions":null}}"#
                )
            default:
                return .empty(status: 204)
            }
        }

        let options = try await client.listOptions()
        #expect(options.roasters.map(\.name) == ["Sey"])
        let names = try await client.savedNames()
        #expect(names.roasters.map(\.name) == ["Sey"])
        let notes = try await client.savedTastingNotes()
        #expect(notes == [Tag(id: 4, name: "Peach", family: "stone")])

        try await client.rename(1, in: .roasters, to: "SEY")
        try await client.setFamily(.stone, of: 4)
        try await client.setFamily(nil, of: 4)
        let undo = try await client.merge(1, into: 9, in: .roasters)
        try await client.undoMerge(undo)
        try await client.deleteOption(3, in: .processing)

        let renameReq = stub.requests[3]
        #expect(renameReq.method == "PATCH")
        #expect(renameReq.path == "/api/v1/options/roasters/1")
        #expect(try renameReq.jsonObject()["name"] as? String == "SEY")

        let setFamilyReq = stub.requests[4]
        #expect(setFamilyReq.method == "PATCH")
        #expect(setFamilyReq.path == "/api/v1/options/tags/4")
        #expect(try setFamilyReq.jsonObject()["family"] as? String == "stone")

        let clearFamilyReq = stub.requests[5]
        #expect(clearFamilyReq.method == "PATCH")
        #expect(clearFamilyReq.path == "/api/v1/options/tags/4")
        let clearFamilyJSON = try clearFamilyReq.jsonObject()
        #expect(clearFamilyJSON.keys.contains("family"))
        #expect(clearFamilyJSON["family"] is NSNull)

        let mergeReq = stub.requests[6]
        #expect(mergeReq.method == "POST")
        #expect(mergeReq.path == "/api/v1/options/roasters/1/merge")
        #expect(try mergeReq.jsonObject()["into"] as? Int == 9)

        let undoReq = stub.requests[7]
        #expect(undoReq.method == "POST")
        #expect(undoReq.path == "/api/v1/options/undo-merge")
        #expect(try undoReq.jsonObject()["into"] as? Int == 9)

        let deleteReq = stub.requests[8]
        #expect(deleteReq.method == "DELETE")
        #expect(deleteReq.path == "/api/v1/options/tags/3")
    }

    // MARK: - Rest config, explicit null setMinimumRest, deleted bags & freezes

    @Test func restConfigEndpointsAndExplicitNullMinimumRest() async throws {
        let restJSON =
            #"{"enabled":true,"windows":{"light":{"ready":10,"peak_start":14,"peak_end":35}},"decaf":{"start":5},"defaults":{"windows":{"light":{"ready":10,"peak_start":14,"peak_end":35}},"decaf":{"start":5}}}"#
        let (client, stub) = makeClient { request in
            if request.method == "GET", request.path == "/api/v1/settings/rest" {
                return .json(restJSON)
            }
            return .empty(status: 204)
        }

        let config = try await client.restConfig()
        #expect(config.enabled)
        try await client.saveRestWindows(
            ["light": RestConfig.Window(ready: 12, peakStart: 16, peakEnd: 40)], decaf: RestConfig.Decaf(start: 7))
        try await client.resetRestWindows()
        try await client.setMinimumRest(14, roaster: 5)
        try await client.setMinimumRest(nil, roaster: 5)
        let enabled = try await client.restWindowsEnabled()
        #expect(enabled)
        try await client.setRestWindowsEnabled(false)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/settings/rest",
                "PATCH /api/v1/settings/rest",
                "POST /api/v1/settings/rest/reset",
                "PUT /api/v1/roasters/5/rest",
                "PUT /api/v1/roasters/5/rest",
                "GET /api/v1/settings/rest",
                "PUT /api/v1/settings/rest/enabled",
            ])
        #expect(try stub.requests[3].jsonObject()["rest_min_days"] as? Int == 14)
        let clearRestJSON = try stub.requests[4].jsonObject()
        #expect(clearRestJSON.keys.contains("rest_min_days"))
        #expect(clearRestJSON["rest_min_days"] is NSNull)
        #expect(try stub.requests[6].jsonObject()["enabled"] as? Bool == false)
    }

    @Test func deletedBagsAndFreezesEndpoints() async throws {
        let bagJSON = sampleBagJSON
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/deleted-bags"):
                return .json(
                    #"[{"id":7,"name":"Old","roaster":"Sey","origin":"Kenya","deleted_at":"2026-12-20T00:00:00.000Z"}]"#
                )
            case ("POST", "/api/v1/deleted-bags/7/restore"):
                return .empty(status: 204)
            case ("DELETE", "/api/v1/freezes/12"):
                return .json(bagJSON)
            case ("PATCH", "/api/v1/freezes/12"):
                return .json(bagJSON)
            default:
                return .empty(status: 404)
            }
        }

        let deleted = try await client.deletedBags()
        #expect(deleted.map(\.id) == [7])
        try await client.restoreBag(7)
        _ = try await client.deleteFreeze(12)
        _ = try await client.editFreeze(12, startedOn: "2026-12-10", endedOn: "2026-12-15")

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/deleted-bags",
                "POST /api/v1/deleted-bags/7/restore",
                "DELETE /api/v1/freezes/12",
                "PATCH /api/v1/freezes/12",
            ])
        let editBody = try stub.requests[3].jsonObject()
        #expect(editBody["started_on"] as? String == "2026-12-10")
        #expect(editBody["ended_on"] as? String == "2026-12-15")
    }

    // MARK: - perform(_:on:) across all 9 BagAction cases

    @Test func performCoversAllNineBagActions() async throws {
        let bagJSON = sampleBagJSON
        let (client, stub) = makeClient { request in
            if request.method == "DELETE" { return .empty(status: 204) }
            return .json(bagJSON)
        }

        let actions: [BagAction] = [.open, .finish, .putBack, .freeze, .thaw, .thawDoses, .freezeDoses, .seal, .delete]
        for action in actions {
            let result = try await client.perform(action, on: 42)
            if action == .delete {
                #expect(result == nil)
            } else {
                #expect(result?.id == 1)
            }
        }

        #expect(stub.requests.count == 9)
        #expect(stub.requests[0].method == "PATCH")
        #expect(stub.requests[0].path == "/api/v1/bags/42")
        #expect(try stub.requests[0].jsonObject()["state"] as? String == "open")

        #expect(stub.requests[1].method == "PATCH")
        #expect(try stub.requests[1].jsonObject()["state"] as? String == "empty")

        #expect(stub.requests[2].method == "PATCH")
        #expect(try stub.requests[2].jsonObject()["state"] as? String == "open")

        #expect(stub.requests[3].method == "POST")
        #expect(stub.requests[3].path == "/api/v1/bags/42/freeze")
        #expect(try stub.requests[3].jsonObject().isEmpty)

        #expect(stub.requests[4].method == "POST")
        #expect(stub.requests[4].path == "/api/v1/bags/42/thaw")
        #expect(try stub.requests[4].jsonObject().isEmpty)

        #expect(stub.requests[5].method == "POST")
        #expect(stub.requests[5].path == "/api/v1/bags/42/thaw")
        #expect(try stub.requests[5].jsonObject().isEmpty)

        #expect(stub.requests[6].method == "POST")
        #expect(stub.requests[6].path == "/api/v1/bags/42/freeze")
        #expect(try stub.requests[6].jsonObject()["mode"] as? String == "doses")

        #expect(stub.requests[7].method == "PATCH")
        #expect(try stub.requests[7].jsonObject()["state"] as? String == "sealed")

        #expect(stub.requests[8].method == "DELETE")
        #expect(stub.requests[8].path == "/api/v1/bags/42")
    }

    // MARK: - Error paths in send, raw, and error(from:status:)

    @Test func sendAndRawMapTransportErrors() async {
        let (client, _) = makeClient { _ in throw URLError(.notConnectedToInternet) }

        do {
            _ = try await client.bags()
            Issue.record("Expected send to throw transport error.")
        } catch {
            #expect(error.isOffline)
        }

        do {
            _ = try await client.raw(.get, "bags/1/image")
            Issue.record("Expected raw to throw transport error.")
        } catch {
            #expect(error.isOffline)
        }
    }

    @Test func sendMapsMalformedJSONToDecodingError() async {
        let (client, _) = makeClient { _ in .json("{not-valid-json") }

        do {
            _ = try await client.bags()
            Issue.record("Expected send to throw decoding error.")
        } catch {
            guard case .decoding = error else {
                Issue.record("Expected .decoding, got \(error)")
                return
            }
        }
    }

    @Test func nonEnvelopeServerErrorFallsBackToHTTPStatusCode() async {
        let (client, _) = makeClient { _ in StubResponse(status: 502, headers: [:], body: Data("Bad Gateway".utf8)) }

        do {
            _ = try await client.bags()
            Issue.record("Expected fallback HTTP error.")
        } catch {
            guard case .server(let status, let code, _) = error else {
                Issue.record("Expected .server, got \(error)")
                return
            }
            #expect(status == 502)
            #expect(code == "HTTP_502")
        }
    }

    @Test func retiredToken401MapsToReplacedSessionError() async {
        let retired = "retired-\(UUID())"
        RetiredTokens.retire(retired)
        let (client, _) = makeClient(token: retired) { _ in
            .json(#"{"error":{"code":"UNAUTHORIZED","message":"Expired"}}"#, status: 401)
        }

        do {
            _ = try await client.bags()
            Issue.record("Expected replacedSession error.")
        } catch {
            guard case .server(let status, let code, _) = error else {
                Issue.record("Expected .server, got \(error)")
                return
            }
            #expect(status == 401)
            #expect(code == APIError.replacedSession)
            #expect(!error.isUnauthorized)
        }
    }
}

/// Answers requests in place of the network and records what was sent.
nonisolated final class LegacyStubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) throws -> (status: Int, headers: [String: String], body: Data)

    private static let sessionHeader = "X-Stub-Session"
    private static let lock = NSLock()
    nonisolated(unsafe) private static var handlers: [String: Handler] = [:]
    nonisolated(unsafe) private static var fallbackHandler: Handler?
    nonisolated(unsafe) private static var seen: [URLRequest] = []

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock {
            LegacyStubProtocol.fallbackHandler = handler
            LegacyStubProtocol.seen = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [LegacyStubProtocol.self]
        return URLSession(configuration: configuration)
    }

    static func session(_ handler: @escaping Handler) -> URLSession {
        let id = UUID().uuidString
        lock.withLock {
            LegacyStubProtocol.handlers[id] = handler
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [LegacyStubProtocol.self]
        configuration.httpAdditionalHeaders = [sessionHeader: id]
        return URLSession(configuration: configuration)
    }

    static var requests: [URLRequest] {
        lock.withLock { seen }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = LegacyStubProtocol.lock.withLock { () -> Handler? in
            if let id = request.value(forHTTPHeaderField: LegacyStubProtocol.sessionHeader) {
                return LegacyStubProtocol.handlers[id]
            }
            LegacyStubProtocol.seen.append(request)
            return LegacyStubProtocol.fallbackHandler
        }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        do {
            let (status, headers, body) = try current(request)
            let response = HTTPURLResponse(
                url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}
