import Foundation

extension APIClient {
    func orders() async throws(APIError) -> [OrderSummary] {
        try await send(.get, "orders")
    }

    func order(_ id: Int) async throws(APIError) -> OrderDetail {
        try await send(.get, "orders/\(id)")
    }

    func createOrder(_ order: OrderBody) async throws(APIError) -> Int {
        nonisolated struct Created: Decodable, Sendable { let id: Int }
        return try await send(.post, "orders", body: order, as: Created.self).id
    }

    func updateOrder(_ id: Int, _ order: OrderBody) async throws(APIError) {
        _ = try await send(.patch, "orders/\(id)", body: order, as: Empty.self)
    }

    func deleteOrder(_ id: Int) async throws(APIError) {
        _ = try await send(.delete, "orders/\(id)", as: Empty.self)
    }

    func subscriptions() async throws(APIError) -> [Subscription] {
        try await send(.get, "subscriptions")
    }

    func createSubscription(_ body: SubscriptionBody) async throws(APIError) {
        _ = try await send(.post, "subscriptions", body: body, as: Empty.self)
    }

    func updateSubscription(_ id: Int, _ body: SubscriptionBody) async throws(APIError) {
        _ = try await send(.patch, "subscriptions/\(id)", body: body, as: Empty.self)
    }

    func deleteSubscription(_ id: Int) async throws(APIError) {
        _ = try await send(.delete, "subscriptions/\(id)", as: Empty.self)
    }

    /// Puts a bag in an order, or takes it out.
    func setOrder(_ order: OrderChoice, itemCents: Int?, bag: Bag.ID) async throws(APIError) -> Bag {
        nonisolated struct Body: Encodable, Sendable {
            let order: OrderChoice
            let itemCents: Int?
            enum CodingKeys: CodingKey { case order, itemCents }
            func encode(to encoder: any Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                try container.encode(order, forKey: .order)
                try container.encode(itemCents, forKey: .itemCents)
            }
        }
        return try await send(.patch, "bags/\(bag)", body: Body(order: order, itemCents: itemCents))
    }

    func spend(year: String?) async throws(APIError) -> SpendReport {
        try await send(.get, "spend", query: year.map { [URLQueryItem(name: "year", value: $0)] } ?? [])
    }
}

extension BagStore {
    /// Price tracking is optional and off by default; nothing about prices shows without it.
    var tracksPrices: Bool { stats?.settings.priceTracking == true }
}
