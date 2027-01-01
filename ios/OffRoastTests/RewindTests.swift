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

    @Test func promptShowsLockedStateUntilRewindUnlocks() throws {
        let today = "2026-12-28"
        let todayDate = try #require(LocalDate.parse(today))

        let undated = try [bag(1, roasted: nil)]
        let undatedLock = try #require(RewindLock(bags: undated, today: todayDate))
        #expect(undatedLock.daysRemaining == nil)
        #expect(RewindPromptKind.resolve(bags: undated, enabled: true, today: today) == .locked(undatedLock))
        #expect(RewindPromptKind.resolve(bags: undated, enabled: false, today: today) == nil)

        let thirtyDays = try [bag(1, roasted: "2026-11-28")]
        let locked = try #require(RewindLock(bags: thirtyDays, today: todayDate))
        #expect(locked.daysRemaining == 1)
        #expect(RewindPromptKind.resolve(bags: thirtyDays, enabled: true, today: today) == .locked(locked))
        #expect(RewindPromptKind.resolve(bags: thirtyDays, enabled: false, today: today) == nil)
        #expect(RewindPromptKind.resolve(bags: thirtyDays, enabled: true, today: today, isDismissable: true, dismissedLocked: true) == nil)
        #expect(RewindPromptKind.resolve(bags: thirtyDays, enabled: true, today: today, isDismissable: false, dismissedLocked: true) == .locked(locked))

        let thirtyOneDays = try [bag(1, roasted: "2026-11-27")]
        let offer = Rewind.Offer(title: "2026 Rewind", year: 2026)
        #expect(RewindPromptKind.resolve(bags: thirtyOneDays, enabled: true, today: today, dismissedLocked: true) == .offer(offer))
        #expect(RewindPromptKind.resolve(bags: thirtyOneDays, enabled: false, today: today) == nil)

        #expect(RewindPromptKind.resolve(bags: [], enabled: true, today: today) == nil)
        #expect(try RewindPromptKind.resolve(bags: [bag(1, roasted: "2026-03-01")], enabled: true, today: "2026-06-01") == nil)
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
