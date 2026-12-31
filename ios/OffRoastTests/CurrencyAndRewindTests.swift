import Foundation
import SwiftData
import Testing
@testable import OffRoast

@Suite("Currency")
struct CurrencyTests {
    @Test func formatsEachCurrencyInItsSmallestUnit() {
        #expect(Money.format(650, currency: "USD") == "$6.50")
        #expect(Money.format(650, currency: "EUR") == "€6.50")
        #expect(Money.format(1250, currency: "JPY") == "¥1,250")
        #expect(Money.format(1250, currency: "KRW") == "₩1,250")
    }

    @Test func readsAmountsWithoutDecimalsForYen() {
        #expect(Money.parse("¥1,250", currency: "JPY") == .cents(1250))
        #expect(Money.parse("12.5", currency: "JPY") == .invalid)
        #expect(Money.parse("₩1,250", currency: "KRW") == .cents(1250))
        #expect(Money.parse("12.5", currency: "KRW") == .invalid)
        #expect(Money.parse("€6,50", currency: "EUR") == .cents(650))
        #expect(Money.input(1250, currency: "JPY") == "1250")
    }

    @Test func formatsAboveAverageDifferenceForZeroAndTwoDecimalCurrencies() {
        #expect(Rewind.aboveAverage(40, currency: "USD") == nil)
        #expect(Rewind.aboveAverage(50, currency: "USD") == "$1 above average")
        #expect(Rewind.aboveAverage(540, currency: "USD") == "$5 above average")
        #expect(Rewind.aboveAverage(550, currency: "USD") == "$6 above average")

        #expect(Rewind.aboveAverage(40, currency: "JPY") == "¥40 above average")
        #expect(Rewind.aboveAverage(135, currency: "JPY") == "¥135 above average")
        #expect(Rewind.aboveAverage(0.4, currency: "JPY") == nil)

        #expect(Rewind.aboveAverage(40, currency: "KRW") == "₩40 above average")
        #expect(Rewind.aboveAverage(1350, currency: "KRW") == "₩1,350 above average")
        #expect(Rewind.aboveAverage(0, currency: "KRW") == nil)
    }

    @Test func validationCopyMatchesCurrencyDecimals() {
        #expect(Money.itemPriceProblem(currency: "USD").contains("22.50"))
        #expect(Money.itemPriceProblem(currency: "JPY").contains("2200"))
        #expect(!Money.itemPriceProblem(currency: "JPY").contains("22.50"))
        #expect(Money.itemPriceProblem(currency: "KRW").contains("2200"))

        #expect(Money.amountProblem(example: 6, currency: "USD").contains("6.50"))
        #expect(Money.amountProblem(example: 6, currency: "JPY").contains("600"))
        #expect(!Money.amountProblem(example: 6, currency: "JPY").contains("6.50"))
        #expect(Money.amountProblem(example: 32, currency: "USD").contains("32.50"))
        #expect(Money.amountProblem(example: 32, currency: "KRW").contains("3200"))
        #expect(!Money.amountProblem(example: 32, currency: "KRW").contains("32.50"))

        var draft = OrderDraft()
        draft.selection = .existing(1)
        draft.itemPrice = "22.50"
        #expect(draft.problem(currency: "USD") == nil)
        #expect(draft.problem(currency: "JPY") == Money.itemPriceProblem(currency: "JPY"))

        var newOrder = OrderDraft()
        newOrder.selection = .new
        newOrder.seller = "Kurasu"
        newOrder.total = "6.50"
        #expect(newOrder.problem(currency: "USD") == nil)
        #expect(newOrder.problem(currency: "JPY") == Money.amountProblem(example: 6, currency: "JPY"))
    }
}

@MainActor
@Suite("BagStore currency")
struct BagStoreCurrencyTests {
    @Test func settingsChangedUpdatesCurrencyWhenStatsIsNil() throws {
        let container = try ModelContainer(
            for: CachedBag.self, CachedNote.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let defaults = try #require(UserDefaults(suiteName: "CurrencyAndRewindTests-\(UUID())"))
        let store = BagStore(context: container.mainContext, defaults: defaults)

        #expect(store.stats == nil)
        #expect(store.currency == "USD")

        let settings = AccountSettings(
            weeklyGrams: 250, upNextEnabled: true, showRoastLevel: false, coffeeNameEnabled: true, currency: "JPY"
        )
        store.settingsChanged(settings)

        #expect(store.stats == nil)
        #expect(store.currency == "JPY")
        #expect(defaults.string(forKey: "currency") == "JPY")

        let reloaded = BagStore(context: container.mainContext, defaults: defaults)
        #expect(reloaded.currency == "JPY")

        store.clear()
        #expect(store.currency == "USD")
        #expect(defaults.string(forKey: "currency") == "USD")
    }
}

@Suite("Rewind lock")
struct RewindLockTests {
    @Test func opensOnceTheOldestRoastIsOverThirtyDaysOld() throws {
        let today = try #require(LocalDate.parse("2026-03-31"))
        func lock(_ roasted: String?) throws -> RewindLock? {
            RewindLock(bags: [try bag(roasted: roasted)], today: today)
        }
        let unlocked = try #require(try lock("2026-02-28"))
        #expect(unlocked.daysRemaining == 0)
        #expect(!unlocked.isLocked)

        let oneDayLeft = try #require(try lock("2026-03-01"))
        #expect(oneDayLeft.daysRemaining == 1)
        #expect(oneDayLeft.isLocked)

        let fresh = try #require(try lock("2026-03-31"))
        #expect(fresh.daysRemaining == 31)
        #expect(fresh.isLocked)

        let undated = try #require(try lock(nil))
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
