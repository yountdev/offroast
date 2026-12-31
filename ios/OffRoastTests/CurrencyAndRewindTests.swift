import Foundation
import Testing
@testable import OffRoast

@Suite("Currency")
struct CurrencyTests {
    @Test func formatsEachCurrencyInItsSmallestUnit() {
        #expect(Money.format(650, currency: "USD") == "$6.50")
        #expect(Money.format(650, currency: "EUR") == "€6.50")
        #expect(Money.format(1250, currency: "JPY") == "¥1,250")
    }

    @Test func readsAmountsWithoutDecimalsForYen() {
        #expect(Money.parse("¥1,250", currency: "JPY") == .cents(1250))
        #expect(Money.parse("12.5", currency: "JPY") == .invalid)
        #expect(Money.parse("€6,50", currency: "EUR") == .cents(650))
        #expect(Money.input(1250, currency: "JPY") == "1250")
    }
}

@Suite("Rewind lock")
struct RewindLockTests {
    @Test func opensOnceTheOldestRoastIsOverThirtyDaysOld() throws {
        let today = try #require(LocalDate.parse("2026-03-31"))
        func lock(_ roasted: String?) throws -> RewindLock? {
            RewindLock(bags: [try bag(roasted: roasted)], today: today)
        }
        let unlocked = try #require(lock("2026-02-28"))
        #expect(unlocked.daysRemaining == 0)
        #expect(!unlocked.isLocked)

        let oneDayLeft = try #require(lock("2026-03-01"))
        #expect(oneDayLeft.daysRemaining == 1)
        #expect(oneDayLeft.isLocked)

        let fresh = try #require(lock("2026-03-31"))
        #expect(fresh.daysRemaining == 31)
        #expect(fresh.isLocked)

        let undated = try #require(lock(nil))
        #expect(undated.daysRemaining == nil)
        #expect(undated.isLocked)

        #expect(RewindLock(bags: []) == nil)
    }

    private func bag(roasted: String?) throws -> Bag {
        var json: [String: Any] = [
            "id": 1, "name": "A", "state": "sealed", "caffeine": "regular", "amount_g": 250,
            "created_at": "2026-01-01T00:00:00.000Z", "processing": [Any](), "varietals": [Any](), "tasting_notes": [Any](),
        ]
        if let roasted { json["roast_date"] = roasted }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: json))
    }
}
