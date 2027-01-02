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

    @Test func formatsParsedAndRawDatesConsistently() throws {
        let parsed = try #require(LocalDate.parse("2026-12-12"))
        #expect(Money.date(parsed) == Money.date("2026-12-12"))
        #expect(Money.date("not-a-date") == "not-a-date")
    }

    @Test func attachableBagsSortByProximityAndBreakTiesByDescendingID() throws {
        let bags = [
            try makeBag(id: 99, name: "Already Linked", roastDate: "2026-12-15", orderId: 42),
            try makeBag(id: 3, name: "No Date Low", roastDate: nil),
            try makeBag(id: 12, name: "Two Days Before", roastDate: "2026-12-13"),
            try makeBag(id: 15, name: "Invalid Date", roastDate: "invalid-date"),
            try makeBag(id: 5, name: "Five Days Before", roastDate: "2026-12-10"),
            try makeBag(id: 10, name: "Same Day", roastDate: "2026-12-15"),
            try makeBag(id: 20, name: "Two Days After", roaster: nil, roastDate: "2026-12-17"),
            try makeBag(id: 8, name: "No Date High", roastDate: nil),
        ]

        let sorted = AttachableBag.sorted(from: bags, orderedOn: "2026-12-15")
        let dec15 = Money.date("2026-12-15")
        let dec17 = Money.date("2026-12-17")
        #expect(sorted.map(\.id) == [10, 20, 12, 5, 15, 8, 3])
        #expect(sorted[0] == AttachableBag(id: 10, title: "Same Day", subtitle: "Sey, 250g, \(dec15)"))
        #expect(sorted[1] == AttachableBag(id: 20, title: "Two Days After", subtitle: "250g, \(dec17)"))
        #expect(sorted[4] == AttachableBag(id: 15, title: "Invalid Date", subtitle: "Sey, 250g, invalid-date"))
        #expect(sorted[5] == AttachableBag(id: 8, title: "No Date High", subtitle: "Sey, 250g"))
    }

    @Test func attachableBagsKeepAPIOrderWhenOrderDateIsInvalid() throws {
        let bags = [
            try makeBag(id: 1, name: "First", roastDate: "2026-12-01"),
            try makeBag(id: 4, name: "Linked", roastDate: "2026-12-15", orderId: 1),
            try makeBag(id: 3, name: "Second", roastDate: "bad-date"),
            try makeBag(id: 2, name: "Third", roaster: nil, roastDate: nil),
        ]

        let result = AttachableBag.sorted(from: bags, orderedOn: "not-a-date")
        #expect(result.map(\.id) == [1, 3, 2])
        #expect(result[0].subtitle == "Sey, 250g, \(Money.date("2026-12-01"))")
        #expect(result[1].subtitle == "Sey, 250g, bad-date")
        #expect(result[2].subtitle == "250g")
    }

    @Test func attachableBagsParseDatesLinearlyFor500UnlinkedBags() throws {
        let baseDay = try #require(LocalDate.parse("2026-01-01"))
        let calendar = Calendar.current
        var bags: [Bag] = []
        bags.reserveCapacity(525)
        for index in 1...500 {
            let offset = (index * 37) % 365
            let day = try #require(calendar.date(byAdding: .day, value: offset, to: baseDay))
            bags.append(try makeBag(id: index, name: "Bag \(index)", roastDate: LocalDate.string(from: day)))
        }
        for index in 501...525 {
            bags.append(try makeBag(id: index, name: "Linked \(index)", roastDate: "2026-06-15", orderId: 7))
        }

        var parseCount = 0
        let result = AttachableBag.sorted(from: bags, orderedOn: "2026-06-15") { value in
            parseCount += 1
            return LocalDate.parse(value)
        }

        #expect(result.count == 500)
        #expect(parseCount == 501)
        #expect(result.first?.id == 330)
    }

    private func makeBag(
        id: Int,
        name: String = "Lot",
        roaster: String? = "Sey",
        amountG: Int = 250,
        roastDate: String? = "2026-12-12",
        orderId: Int? = nil
    ) throws -> Bag {
        var object: [String: Any] = [
            "id": id,
            "name": name,
            "state": "sealed",
            "caffeine": "regular",
            "amount_g": amountG,
            "processing": [String](),
            "varietals": [String](),
            "tasting_notes": [String](),
        ]
        if let roaster {
            let ref: [String: Any] = ["id": id, "name": roaster]
            object["roaster"] = ref
        }
        if let roastDate { object["roast_date"] = roastDate }
        if let orderId { object["order_id"] = orderId }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}

@MainActor
@Suite("Concurrent view loads")
struct ConcurrentViewLoadTests {
    private let base = URL(string: "https://api.test/")!

    private let orderDetailJSON =
        #"{"id":1,"title":"Sey","seller":"Sey","box":false,"ordered_on":"2026-12-01","note":null,"items_cents":3000,"shipping_cents":500,"tax_cents":0,"discount_cents":0,"total_cents":3500,"split":"equal","bags":[],"expected":1,"missing":0,"missing_cents":0,"lines":[]}"#

    private let ordersJSON =
        #"[{"id":1,"seller":"Sey","label":"Sey box","summary":"2 bags","box":true,"subscription_id":7,"ordered_on":"2026-12-01","bags":2,"open":true}]"#

    private let subscriptionsJSON =
        #"[{"id":7,"seller":"Sey","name":"Monthly","bags_per_box":2,"price_cents":3000,"shipping_cents":0,"tax_cents":0,"active":true,"ended":false,"box_cents":3000,"boxes":null}]"#

    private let bagsJSON =
        #"[{"id":1,"name":"Linked","state":"sealed","caffeine":"regular","amount_g":250,"order_id":1,"processing":[],"varietals":[],"tasting_notes":[]},{"id":2,"name":"Unlinked","state":"sealed","caffeine":"regular","amount_g":250,"processing":[],"varietals":[],"tasting_notes":[]}]"#

    private let optionsJSON =
        #"{"roasters":[{"id":1,"name":"Sey","kind":null,"family":null,"bags":2,"rest_min_days":14}],"origins":[{"id":2,"name":"Kenya","kind":null,"family":null,"bags":1,"rest_min_days":null}],"regions":[],"producers":[],"farms":[],"tags":[]}"#

    private let restJSON =
        #"{"enabled":true,"windows":{"light":{"ready":10,"peak_start":14,"peak_end":35}},"decaf":{"start":5},"defaults":{"windows":{"light":{"ready":10,"peak_start":14,"peak_end":35}},"decaf":{"start":5}}}"#

    private func makeClient(_ handler: @escaping StubProtocol.Handler) -> (client: APIClient, stub: StubSession) {
        let stub = StubSession(handler)
        return (APIClient(baseURL: base, token: "t", session: stub.session), stub)
    }

    @Test func orderViewFetchDataRunsOrderBagsAndOrdersInParallel() async throws {
        let orderGate = AsyncGate()
        let bagsGate = AsyncGate()
        let ordersGate = AsyncGate()
        let orderDetailJSON = orderDetailJSON
        let bagsJSON = bagsJSON
        let ordersJSON = ordersJSON
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/orders/1":
                await orderGate.enterAndWait()
                return .json(orderDetailJSON)
            case "/api/v1/bags":
                await bagsGate.enterAndWait()
                return .json(bagsJSON)
            case "/api/v1/orders":
                await ordersGate.enterAndWait()
                return .json(ordersJSON)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let loadTask = Task { try await OrderView.fetchData(id: 1, using: client) }
        await orderGate.waitUntilEntered()
        await bagsGate.waitUntilEntered()
        await ordersGate.waitUntilEntered()
        await orderGate.release()
        await bagsGate.release()
        await ordersGate.release()

        let loaded = try await loadTask.value
        #expect(loaded.order.id == 1)
        #expect(loaded.unlinked.map(\.id) == [2])
        #expect(loaded.sellers == ["Sey"])
    }

    @Test func pricesViewFetchPriceListsRunsOrdersAndSubscriptionsInParallel() async throws {
        let ordersGate = AsyncGate()
        let subscriptionsGate = AsyncGate()
        let ordersJSON = ordersJSON
        let subscriptionsJSON = subscriptionsJSON
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/orders":
                await ordersGate.enterAndWait()
                return .json(ordersJSON)
            case "/api/v1/subscriptions":
                await subscriptionsGate.enterAndWait()
                return .json(subscriptionsJSON)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let loadTask = Task { try await PricesView.fetchPriceLists(using: client) }
        await ordersGate.waitUntilEntered()
        await subscriptionsGate.waitUntilEntered()
        await ordersGate.release()
        await subscriptionsGate.release()

        let lists = try await loadTask.value
        #expect(lists.orders.map(\.id) == [1])
        #expect(lists.subscriptions.map(\.id) == [7])
    }

    @Test func bagOrderSectionFetchChoicesRunsOrdersAndSubscriptionsInParallel() async throws {
        let ordersGate = AsyncGate()
        let subscriptionsGate = AsyncGate()
        let ordersJSON = ordersJSON
        let subscriptionsJSON = subscriptionsJSON
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/orders":
                await ordersGate.enterAndWait()
                return .json(ordersJSON)
            case "/api/v1/subscriptions":
                await subscriptionsGate.enterAndWait()
                return .json(subscriptionsJSON)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let loadTask = Task { try await BagOrderSection.fetchChoices(current: nil, using: client) }
        await ordersGate.waitUntilEntered()
        await subscriptionsGate.waitUntilEntered()
        await ordersGate.release()
        await subscriptionsGate.release()

        let choices = try await loadTask.value
        #expect(choices.orders.map(\.id) == [1])
        #expect(choices.sellers == ["Sey"])
    }

    @Test func optionListViewFetchOptionsRunsRestAndOptionsInParallelForRoasters() async throws {
        let restGate = AsyncGate()
        let optionsGate = AsyncGate()
        let restJSON = restJSON
        let optionsJSON = optionsJSON
        let (client, _) = makeClient { request in
            switch request.path {
            case "/api/v1/settings/rest":
                await restGate.enterAndWait()
                return .json(restJSON)
            case "/api/v1/options":
                await optionsGate.enterAndWait()
                return .json(optionsJSON)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let loadTask = Task { try await OptionListView.fetchOptions(for: .roasters, using: client) }
        await restGate.waitUntilEntered()
        await optionsGate.waitUntilEntered()
        await restGate.release()
        await optionsGate.release()

        let loaded = try await loadTask.value
        #expect(loaded.restEnabled)
        #expect(loaded.options.map(\.name) == ["Sey"])
    }

    @Test func optionListViewFetchOptionsSkipsRestSettingsForNonRoasterLists() async throws {
        let optionsJSON = optionsJSON
        let (client, stub) = makeClient { request in
            switch request.path {
            case "/api/v1/options":
                return .json(optionsJSON)
            default:
                Issue.record("Unexpected path: \(request.path)")
                return .empty(status: 404)
            }
        }

        let loaded = try await OptionListView.fetchOptions(for: .origins, using: client)
        #expect(!loaded.restEnabled)
        #expect(loaded.options.map(\.name) == ["Kenya"])
        #expect(stub.requests.map(\.path) == ["/api/v1/options"])
    }
}
