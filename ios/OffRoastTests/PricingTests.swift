import Foundation
import Testing

@testable import OffRoast

@Suite("Pricing")
struct PricingTests {
    @Test(arguments: [("6", 600), ("$6.50", 650), ("6,50", 650), ("1,250", 125_000), (".5", 50)])
    func readsAmounts(text: String, cents: Int) {
        #expect(Money.parse(text) == .cents(cents))
    }

    @Test func tellsEmptyFromInvalid() {
        #expect(Money.parse(" ") == .empty)
        #expect(Money.parse("-3") == .invalid)
        #expect(Money.parse("1.234") == .invalid)
        #expect(Money.input(650) == "6.50")
        #expect(Money.input(600) == "6")
    }

    @Test func aNewOrderNeedsASellerAndTotal() {
        var draft = OrderDraft()
        #expect(draft.problem == nil)
        draft.selection = .new
        #expect(draft.problem != nil)
        draft.seller = " Shoebox "
        draft.total = "42"
        draft.shipping = "5"
        #expect(draft.problem == nil)
        #expect(draft.choice.seller == "Shoebox")
        #expect(draft.choice.totalCents == 4200)
        draft.shipping = "50"
        #expect(draft.problem != nil)
    }

    @Test func clearingABagsOrderSendsNullItemPrice() {
        let draft = OrderDraft(orderID: nil, itemCents: 500)
        #expect(draft.choice == .none)
        #expect(draft.itemCents == nil)
    }

    @Test func offersRecentOrdersAndSkipsAStartedBox() throws {
        let orders = try APIClient.decoder.decode(
            [OrderSummary].self,
            from: Data(
                """
                [{"id":1,"seller":"A","label":"A box","summary":"","box":true,"subscription_id":7,"ordered_on":"2026-12-02","bags":1,"open":true},
                 {"id":2,"seller":"B","label":"B order","summary":"","box":false,"subscription_id":null,"ordered_on":"2026-08-01","bags":1,"open":false}]
                """.utf8))
        let subscriptions = try APIClient.decoder.decode(
            [Subscription].self,
            from: Data(
                """
                [{"id":7,"seller":"A","name":null,"bags_per_box":2,"price_cents":3000,"shipping_cents":0,"tax_cents":0,"active":true,"ended":false,"box_cents":3000}]
                """.utf8))
        let choices = OrderChoices(orders: orders, subscriptions: subscriptions, current: nil, today: "2026-12-20")
        #expect(choices.orders.map(\.id) == [1])
        #expect(choices.subscriptions.isEmpty)
        #expect(
            OrderChoices(orders: orders, subscriptions: [], current: 2, today: "2026-12-20").orders.map(\.id) == [1, 2])
    }

    @Test func readsCostPerHundredGrams() throws {
        let bag = try APIClient.decoder.decode(
            OrderDetail.PricedBag.self,
            from: Data(
                """
                {"id":1,"name":"K","amount_g":250,"roaster":null,"item_cents":null,"cost_cents":2000,"cost_per_100g_cents":800}
                """.utf8))
        #expect(bag.costPer100GCents == 800)
    }

    @Test func combinesKnownSellersFromOrdersAndSubscriptions() throws {
        let orders = try APIClient.decoder.decode(
            [OrderSummary].self,
            from: Data(
                """
                [{"id":1,"seller":"Sey","label":"Sey","summary":"","box":false,"subscription_id":null,"ordered_on":"2026-12-02","bags":1,"open":false},
                 {"id":2,"seller":"April","label":"April","summary":"","box":false,"subscription_id":null,"ordered_on":"2026-11-01","bags":1,"open":false}]
                """.utf8))
        let subscriptions = try APIClient.decoder.decode(
            [Subscription].self,
            from: Data(
                """
                [{"id":7,"seller":"Sey","name":null,"bags_per_box":2,"price_cents":3000,"shipping_cents":0,"tax_cents":0,"active":true,"ended":false,"box_cents":3000},
                 {"id":8,"seller":"La Cabra","name":null,"bags_per_box":2,"price_cents":3200,"shipping_cents":0,"tax_cents":0,"active":false,"ended":true,"box_cents":3200}]
                """.utf8))
        let choices = OrderChoices(orders: orders, subscriptions: subscriptions, current: nil, today: "2026-12-20")
        #expect(choices.sellers == ["April", "La Cabra", "Sey"])
    }

    @Test func classifiesSpendErrors() {
        #expect(SpendLoadState.classify(.server(status: 404, code: "NOT_FOUND", message: "Not found")) == .unavailable)
        #expect(
            SpendLoadState.classify(.server(status: 500, code: "INTERNAL", message: "Server error"))
                == .recoverable("Server error"))
        #expect(
            SpendLoadState.classify(.transport("The Internet connection appears to be offline."))
                == .recoverable("The Internet connection appears to be offline."))
        let decoding = APIError.decoding("typeMismatch")
        #expect(SpendLoadState.classify(decoding) == .recoverable(decoding.localizedDescription))
    }

    @Test func spendLoadStateResetsOnRetryAndPullToRefresh() {
        var state = SpendLoadState()

        let first = state.beginLoad()
        #expect(state.isLoading)
        #expect(state.loadError == nil)

        state.recordFailure(.server(status: 500, code: "INTERNAL", message: "Server error"), reload: 0, token: first)
        #expect(!state.isLoading)
        #expect(!state.isUnavailable(for: 0))
        #expect(state.loadError == "Server error")

        let retry = state.beginLoad()
        #expect(state.isLoading)
        #expect(state.loadError == nil)

        state.recordFailure(.server(status: 404, code: "NOT_FOUND", message: "Not found"), reload: 0, token: retry)
        #expect(!state.isLoading)
        #expect(state.isUnavailable(for: 0))
        #expect(state.loadError == nil)

        // Pull-to-refresh increments the reload token and clears unavailability.
        #expect(!state.isUnavailable(for: 1))
        let refreshed = state.beginLoad()
        #expect(state.isLoading)
        #expect(!state.isUnavailable(for: 1))

        state.recordSuccess(token: refreshed)
        #expect(!state.isLoading)
        #expect(!state.isUnavailable(for: 1))
        #expect(state.loadError == nil)
    }

    @Test func spendLoadStateIgnoresCancelledAndStaleLoads() {
        var state = SpendLoadState()

        let first = state.beginLoad()
        let second = state.beginLoad()

        // Stale failure or cancellation from the first request must not overwrite the second.
        state.recordFailure(.transport("cancelled"), reload: 0, token: first)
        state.cancelLoad(token: first)
        #expect(state.isLoading)
        #expect(state.loadError == nil)

        // Cancelling the active request stops loading without showing an error.
        state.cancelLoad(token: second)
        #expect(!state.isLoading)
        #expect(state.loadError == nil)
        #expect(!state.isUnavailable(for: 0))
    }

    @Test func detectsDecimalBoundarySwitches() {
        #expect(Money.crossesDecimalBoundary(from: "USD", to: "JPY"))
        #expect(Money.crossesDecimalBoundary(from: "JPY", to: "USD"))
        #expect(Money.crossesDecimalBoundary(from: "EUR", to: "KRW"))
        #expect(!Money.crossesDecimalBoundary(from: "USD", to: "EUR"))
        #expect(!Money.crossesDecimalBoundary(from: "JPY", to: "KRW"))
    }

    @Test func decodesSpendReportWithRewindFields() throws {
        let report = try APIClient.decoder.decode(
            SpendReport.self,
            from: Data(
                """
                {
                  "years": ["2026"],
                  "spend": {
                    "year": "2026",
                    "total": 5000,
                    "orders": 1,
                    "pricedBags": 2,
                    "per100": 1111,
                    "months": [],
                    "sellers": [{"name": "Shoebox", "cents": 5000}],
                    "roasterSpend": [
                      {"roaster_id": 2, "name": "Beta", "cents": 3200, "per100": 1600, "bags": 1},
                      {"roaster_id": 1, "name": "Alpha", "cents": 1800, "per100": 720, "bags": 1}
                    ],
                    "roasters": [
                      {"roaster_id": 2, "name": "Beta", "cents": 3200, "per100": 1600, "bags": 1},
                      {"roaster_id": 1, "name": "Alpha", "cents": 1800, "per100": 720, "bags": 1}
                    ],
                    "box": {"orders": 0, "bags": 0, "per100": 0, "extrasShare": 0},
                    "oneOff": {"orders": 1, "bags": 2, "per100": 1111, "extrasShare": 0},
                    "best": {"id": 1, "name": "Value Lot", "cost_cents": 1800, "cost_per_100g_cents": 720},
                    "priciest": {"id": 2, "name": "Reserve Lot", "cost_cents": 3200, "cost_per_100g_cents": 1600}
                  }
                }
                """.utf8))
        #expect(report.spend.best?.costCents == 1800)
        #expect(report.spend.priciest?.id == 2)
        #expect(report.spend.priciest?.costCents == 3200)
        #expect(report.spend.roasterSpend.map(\.cents) == [3200, 1800])
    }

    @Test func inlineLoadErrorIgnoresCancellationAndClearsOnRetry() {
        var state = InlineLoadError()
        #expect(state.message == nil)

        let result1 = state.record(.cancelled)
        #expect(!result1)
        #expect(state.message == nil)

        let result2 = state.record(.server(status: 500, code: "INTERNAL", message: "Server error"))
        #expect(result2)
        #expect(state.message == "Server error")

        let result3 = state.record(.cancelled)
        #expect(!result3)
        #expect(state.message == "Server error")

        let result4 = state.record(.transport("The Internet connection appears to be offline."))
        #expect(result4)
        #expect(state.message == "The Internet connection appears to be offline.")

        state.clear()
        #expect(state.message == nil)
    }

    @Test func inlineLoadStateTracksLoadingIgnoresCancelledAndStaleFailuresAndClearsOnRetry() {
        var state = InlineLoadState()
        #expect(!state.isLoading)
        #expect(state.message == nil)

        let first = state.beginLoad()
        #expect(state.isLoading)
        #expect(state.message == nil)

        // Non-401 error stops loading and surfaces inline error text.
        let recorded1 = state.recordFailure(.transport("The Internet connection appears to be offline."), token: first)
        #expect(recorded1)
        #expect(!state.isLoading)
        #expect(state.message == "The Internet connection appears to be offline.")

        // Retrying clears prior error and enters loading state.
        let retry = state.beginLoad()
        #expect(state.isLoading)
        #expect(state.message == nil)

        // Stale failure from an earlier token must not clobber the active retry.
        let recorded2 = state.recordFailure(
            .server(status: 500, code: "INTERNAL", message: "Stale error"), token: first)
        #expect(!recorded2)
        #expect(state.isLoading)
        #expect(state.message == nil)

        // Cancelled error stops loading without recording a message.
        let recorded3 = state.recordFailure(.cancelled, token: retry)
        #expect(!recorded3)
        #expect(!state.isLoading)
        #expect(state.message == nil)

        // Task cancellation flag also suppresses error messages.
        let third = state.beginLoad()
        let recorded4 = state.recordFailure(.transport("Cancelled"), token: third, isTaskCancelled: true)
        #expect(!recorded4)
        #expect(!state.isLoading)
        #expect(state.message == nil)

        // Subsequent retry succeeds and clears state.
        let fourth = state.beginLoad()
        state.recordSuccess(token: fourth)
        #expect(!state.isLoading)
        #expect(state.message == nil)
    }
}
