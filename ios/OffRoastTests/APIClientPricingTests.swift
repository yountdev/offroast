import Foundation
import Testing

@testable import OffRoast

@Suite("API client pricing")
struct APIClientPricingTests {
    private let base = URL(string: "https://api.test/")!

    private let sampleBagJSON =
        #"{"id":1,"name":"Kamwangi","state":"sealed","caffeine":"regular","amount_g":250,"processing":[],"varietals":[],"tasting_notes":[]}"#

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "price-token", session: stub.session), stub)
    }

    @Test func ordersCRUDRequests() async throws {
        let (client, stub) = makeClient { request in
            switch (request.method, request.path) {
            case ("GET", "/api/v1/orders"):
                return .json(
                    #"[{"id":1,"seller":"Sey","label":"Sey box","summary":"2 bags","box":true,"subscription_id":7,"ordered_on":"2026-12-01","bags":2,"open":true}]"#
                )
            case ("GET", "/api/v1/orders/1"):
                return .json(
                    #"{"id":1,"title":"Sey","seller":"Sey","box":false,"ordered_on":"2026-12-01","note":null,"items_cents":3000,"shipping_cents":500,"tax_cents":0,"discount_cents":0,"total_cents":3500,"split":"equal","bags":[],"expected":1,"missing":0,"missing_cents":0,"lines":[]}"#
                )
            case ("POST", "/api/v1/orders"):
                return .json(#"{"id":99}"#)
            default:
                return .empty(status: 204)
            }
        }

        let listed = try await client.orders()
        let detail = try await client.order(1)
        let body = OrderBody(
            seller: "Sey", orderedOn: "2026-12-01", totalCents: 3500, itemsCents: 3000, shippingCents: 500)
        let createdID = try await client.createOrder(body)
        try await client.updateOrder(99, body)
        try await client.deleteOrder(99)

        #expect(listed.map(\.id) == [1])
        #expect(detail.totalCents == 3500)
        #expect(createdID == 99)
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/orders",
                "GET /api/v1/orders/1",
                "POST /api/v1/orders",
                "PATCH /api/v1/orders/99",
                "DELETE /api/v1/orders/99",
            ])
        let createdJSON = try stub.requests[2].jsonObject()
        #expect(createdJSON["seller"] as? String == "Sey")
        #expect(createdJSON["ordered_on"] as? String == "2026-12-01")
        #expect(createdJSON["total_cents"] as? Int == 3500)
    }

    @Test func subscriptionsCRUDRequests() async throws {
        let (client, stub) = makeClient { request in
            if request.method == "GET" {
                return .json(
                    #"[{"id":7,"seller":"Sey","name":"Monthly","bags_per_box":2,"price_cents":3000,"shipping_cents":0,"tax_cents":0,"active":true,"ended":false,"box_cents":3000,"boxes":null}]"#
                )
            }
            return .empty(status: 204)
        }

        let listed = try await client.subscriptions()
        let body = SubscriptionBody(seller: "Sey", name: "Monthly", bagsPerBox: 2, priceCents: 3000)
        try await client.createSubscription(body)
        try await client.updateSubscription(7, SubscriptionBody(active: false))
        try await client.deleteSubscription(7)

        #expect(listed.map(\.id) == [7])
        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "GET /api/v1/subscriptions",
                "POST /api/v1/subscriptions",
                "PATCH /api/v1/subscriptions/7",
                "DELETE /api/v1/subscriptions/7",
            ])
        #expect(try stub.requests[1].jsonObject()["bags_per_box"] as? Int == 2)
        #expect(try stub.requests[2].jsonObject()["active"] as? Bool == false)
    }

    @Test func setOrderEncodesExplicitNullItemCents() async throws {
        let bagJSON = sampleBagJSON
        let (client, stub) = makeClient { _ in .json(bagJSON) }

        _ = try await client.setOrder(.existing(5), itemCents: 2200, bag: 1)
        _ = try await client.setOrder(.none, itemCents: nil, bag: 1)

        #expect(
            stub.requests.map { "\($0.method ?? "") \($0.path)" } == [
                "PATCH /api/v1/bags/1",
                "PATCH /api/v1/bags/1",
            ])
        let withPrice = try stub.requests[0].jsonObject()
        #expect(withPrice["item_cents"] as? Int == 2200)
        let orderObj = try #require(withPrice["order"] as? [String: Any])
        #expect(orderObj["kind"] as? String == "existing")
        #expect(orderObj["id"] as? Int == 5)

        let cleared = try stub.requests[1].jsonObject()
        #expect(cleared.keys.contains("item_cents"))
        #expect(cleared["item_cents"] is NSNull)
        let clearedOrder = try #require(cleared["order"] as? [String: Any])
        #expect(clearedOrder["kind"] as? String == "none")
    }

    @Test func spendSendsOptionalYearQueryParameter() async throws {
        let spendJSON =
            #"{"years":["2026"],"spend":{"year":"2026","total":12000,"orders":3,"priced_bags":6,"per100":800,"months":[{"key":"2026-12","label":"Dec","cents":4000}],"sellers":[{"name":"Sey","cents":12000}],"roasterSpend":[{"name":"Sey","cents":12000,"per100":800,"bags":6}],"roasters":[{"name":"Sey","cents":12000,"per100":800,"bags":6}],"box":{"orders":2,"bags":4,"per100":750,"extras_share":0.1},"one_off":{"orders":1,"bags":2,"per100":900,"extras_share":0.2},"best":{"id":1,"name":"Kamwangi","cost_cents":1750,"cost_per_100g_cents":700}}}"#
        let (client, stub) = makeClient { _ in .json(spendJSON) }

        let allYears = try await client.spend(year: nil)
        let specific = try await client.spend(year: "2026")

        #expect(allYears.years == ["2026"])
        #expect(specific.spend.total == 12000)
        #expect(specific.spend.best?.costPer100GCents == 700)
        #expect(stub.requests[0].path == "/api/v1/spend")
        #expect(stub.requests[0].queryItems.isEmpty)
        #expect(stub.requests[1].queryValue(for: "year") == "2026")
    }
}
