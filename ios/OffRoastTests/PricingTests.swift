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
        let orders = try APIClient.decoder.decode([OrderSummary].self, from: Data("""
        [{"id":1,"seller":"A","label":"A box","summary":"","box":true,"subscription_id":7,"ordered_on":"2026-12-02","bags":1,"open":true},
         {"id":2,"seller":"B","label":"B order","summary":"","box":false,"subscription_id":null,"ordered_on":"2026-08-01","bags":1,"open":false}]
        """.utf8))
        let subscriptions = try APIClient.decoder.decode([Subscription].self, from: Data("""
        [{"id":7,"seller":"A","name":null,"bags_per_box":2,"price_cents":3000,"shipping_cents":0,"tax_cents":0,"active":true,"ended":false,"box_cents":3000}]
        """.utf8))
        let choices = OrderChoices(orders: orders, subscriptions: subscriptions, current: nil, today: "2026-12-20")
        #expect(choices.orders.map(\.id) == [1])
        #expect(choices.subscriptions.isEmpty)
        #expect(OrderChoices(orders: orders, subscriptions: [], current: 2, today: "2026-12-20").orders.map(\.id) == [1, 2])
    }

    @Test func readsCostPerHundredGrams() throws {
        let bag = try APIClient.decoder.decode(OrderDetail.PricedBag.self, from: Data("""
        {"id":1,"name":"K","amount_g":250,"roaster":null,"item_cents":null,"cost_cents":2000,"cost_per_100g_cents":800}
        """.utf8))
        #expect(bag.costPer100GCents == 800)
    }

    @Test func decodesSpendReportWithRewindFields() throws {
        let report = try APIClient.decoder.decode(SpendReport.self, from: Data("""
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
}
