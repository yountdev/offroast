import Foundation
import Testing
@testable import OffRoast

/// Expected values follow `src/lib/rewind.ts` and `buildSpend` in `src/lib/db/pricing.ts`.
@Suite("Rewind rules")
struct RewindTests {
    @Test(arguments: [("2026-11-30", false), ("2026-12-01", true), ("2027-01-15", true), ("2027-01-16", false)])
    func season(today: String, inSeason: Bool) {
        #expect(Rewind.isSeason(today) == inSeason)
    }

    @Test func yearBelongsToTheDecemberBeforeInJanuary() {
        #expect(Rewind.year(for: "2027-01-10") == 2026)
        #expect(Rewind.year(for: "2026-12-10") == 2026)
    }

    @Test func historyNeedsMoreThanThirtyDays() {
        #expect(!Rewind.hasHistory(firstRoast: "2026-11-28", today: "2026-12-28"))
        #expect(Rewind.hasHistory(firstRoast: "2026-11-27", today: "2026-12-28"))
        #expect(!Rewind.hasHistory(firstRoast: nil, today: "2026-12-28"))
    }

    @Test func offerFollowsTheStatsPage() throws {
        let one = try [bag(1, roasted: "2025-03-01"), bag(2, roasted: "2026-03-01")]
        #expect(Rewind.offer(bags: one, enabled: true, today: "2026-12-28") == .init(title: "2026 Rewind", year: 2026))
        #expect(Rewind.offer(bags: one, enabled: true, today: "2026-06-01") == .init(title: "2025 Rewind", year: 2025))
        #expect(Rewind.offer(bags: one, enabled: false, today: "2026-12-28") == nil)
        let two = try one + [bag(3, roasted: "2024-03-01")]
        #expect(Rewind.offer(bags: two, enabled: true, today: "2026-06-01") == .init(title: "Past rewinds", year: 2025))
        #expect(try Rewind.offer(bags: [bag(1, roasted: "2026-03-01")], enabled: true, today: "2026-06-01") == nil)
    }

    @Test func countsTheYearByRoastDateOrDateAdded() throws {
        let bags = try [
            bag(1, roasted: "2026-12-28", grams: 340),
            bag(2, roasted: nil, created: "2026-02-03T10:00:00.000Z", grams: 100),
            bag(3, roasted: "2025-12-28"),
        ]
        let report = Rewind.report(bags: bags, year: 2026, currentYear: 2026)
        #expect(report.totalBags == 2)
        #expect(report.totalGrams == 440)
        #expect(report.estimatedCups == 29)
        #expect(report.avgBagGrams == 220)
        #expect(report.activeMonths == 2)
        #expect(report.availableYears == [2026, 2025])
        #expect(report.firstBag?.detail == "Day 34 of the year")
        #expect(report.firstBag?.metric == "Feb 3, 2026")
    }

    @Test func namesThePersonaByFlavor() throws {
        let note = [["id": 9, "name": "Peach", "family": "stone"]]
        let report = try Rewind.report(bags: [bag(1, extra: ["tasting_notes": note])], year: 2026, currentYear: 2026)
        #expect(report.persona.title == "The Bright-Cup Chaser")
        #expect(report.persona.summary == "Stone fruit notes anchored your year across 1 bag of bright, sweet coffee.")
    }

    @Test func shufflesTriviaLikeTheWebsite() throws {
        let counts = [1: 4, 2: 2, 3: 1, 4: 1]
        var id = 0
        let bags = try counts.sorted { $0.key < $1.key }.flatMap { roaster, count in
            try (0..<count).map { _ in
                id += 1
                return try bag(id, extra: ["roaster": ["id": roaster, "name": "Roaster \(roaster)"]])
            }
        }
        #expect(Rewind.report(bags: bags, year: 2026, currentYear: 2026).roasterTrivia.map(\.id) == [3, 1, 2, 4])
    }

    @Test func splitsAnOrderByWeightAndKeepsShareForMissingBags() {
        #expect(Rewind.split(total: 3000, bags: [(250, nil)], expected: 3) == [1000])
        #expect(Rewind.split(total: 1001, bags: [(100, nil), (200, nil)], expected: 2) == [333, 668])
        #expect(Rewind.split(total: 3000, bags: [(250, 1000), (250, 2000)], expected: 2) == [1000, 2000])
    }

    @Test func spendNeedsAPricedBag() throws {
        let orders = [Rewind.Order(id: 1, orderedOn: "2026-05-01", totalCents: 2000)]
        #expect(try Rewind.spend(orders: orders, subscriptions: [], bags: [bag(1)], year: 2026, coffeeName: true) == nil)
        let priced = try Rewind.spend(orders: orders, subscriptions: [], bags: [bag(1, extra: ["order_id": 1])], year: 2026, coffeeName: true)
        #expect(priced?.total == 2000)
        #expect(priced?.per100 == 800)
    }

    @Test func mapsServerSpendReportToRewindSpend() throws {
        let bags = try [
            bag(1, grams: 250, extra: ["order_id": 1, "item_cents": 1800, "roaster": ["id": 1, "name": "Alpha"]]),
            bag(2, grams: 200, extra: ["order_id": 1, "item_cents": 3200, "roaster": ["id": 2, "name": "Beta"]]),
        ]
        let emptyReport = try APIClient.decoder.decode(SpendReport.self, from: Data("""
        {
          "years": [],
          "spend": {
            "year": "2026", "total": 0, "orders": 0, "pricedBags": 0, "per100": 0,
            "months": [], "sellers": [], "roasterSpend": [], "roasters": [],
            "box": {"orders": 0, "bags": 0, "per100": 0, "extrasShare": 0},
            "oneOff": {"orders": 0, "bags": 0, "per100": 0, "extrasShare": 0},
            "best": null, "priciest": null
          }
        }
        """.utf8))
        #expect(Rewind.spend(from: emptyReport.spend, bags: bags) == nil)

        let report = try APIClient.decoder.decode(SpendReport.self, from: Data("""
        {
          "years": ["2026"],
          "spend": {
            "year": "2026", "total": 5000, "orders": 1, "pricedBags": 2, "per100": 1111,
            "months": [], "sellers": [],
            "roasterSpend": [
              {"roaster_id": 2, "name": "Beta", "cents": 3200, "per100": 1600, "bags": 1},
              {"roaster_id": 1, "name": "Alpha", "cents": 1800, "per100": 720, "bags": 1}
            ],
            "roasters": [],
            "box": {"orders": 0, "bags": 0, "per100": 0, "extrasShare": 0},
            "oneOff": {"orders": 1, "bags": 2, "per100": 1111, "extrasShare": 0},
            "best": {"id": 1, "name": "Bag 1", "cost_cents": 1800, "cost_per_100g_cents": 720},
            "priciest": {"id": 2, "name": "Bag 2", "cost_cents": 3200, "cost_per_100g_cents": 1600}
          }
        }
        """.utf8))
        let mapped = Rewind.spend(from: report.spend, bags: bags)
        let local = Rewind.spend(
            orders: [Rewind.Order(id: 1, orderedOn: "2026-05-01", totalCents: 5000)],
            subscriptions: [],
            bags: bags,
            year: 2026,
            coffeeName: true
        )
        #expect(mapped == local)
        #expect(mapped?.best?.bag.id == 1)
        #expect(mapped?.priciest?.bag.id == 2)
        #expect(mapped?.topRoaster == "Beta")
        #expect(mapped?.topRoasterCents == 3200)
        #expect(mapped?.aboveAverageCents == 700)
    }

    @Test func receiptAndSummaryWording() throws {
        let report = try Rewind.report(bags: [bag(1, extra: ["state": "empty"])], year: 2026, currentYear: 2026)
        let receipt = Rewind.receipt(for: report, spendCents: 2049)
        #expect(receipt.lead == "Your 2026 so far")
        #expect(receipt.items.map(\.label) == ["Bag logged", "Bag finished"])
        #expect(receipt.totals.map(\.value) == ["250g", "$20"])
        #expect(Rewind.summary(for: report).hasPrefix("Off Roast Rewind 2026: The Steady Rotation\n1 bag, 250g, ~17 cups"))
    }

    private func bag(_ id: Int, roasted: String? = "2026-03-01", created: String = "2026-03-01T00:00:00.000Z",
                     grams: Int = 250, extra: [String: Any] = [:]) throws -> Bag {
        var json: [String: Any] = [
            "id": id, "name": "Bag \(id)", "state": "sealed", "caffeine": "regular", "amount_g": grams,
            "created_at": created, "processing": [Any](), "varietals": [Any](), "tasting_notes": [Any](),
        ]
        if let roasted { json["roast_date"] = roasted }
        json.merge(extra) { _, new in new }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: json))
    }
}
