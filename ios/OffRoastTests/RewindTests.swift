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
        #expect(
            RewindPromptKind.resolve(
                bags: thirtyDays, enabled: true, today: today, isDismissable: true, dismissedLocked: true) == nil)
        #expect(
            RewindPromptKind.resolve(
                bags: thirtyDays, enabled: true, today: today, isDismissable: false, dismissedLocked: true)
                == .locked(locked))

        let thirtyOneDays = try [bag(1, roasted: "2026-11-27")]
        let offer = Rewind.Offer(title: "2026 Rewind", year: 2026)
        #expect(
            RewindPromptKind.resolve(bags: thirtyOneDays, enabled: true, today: today, dismissedLocked: true)
                == .offer(offer))
        #expect(RewindPromptKind.resolve(bags: thirtyOneDays, enabled: false, today: today) == nil)

        #expect(RewindPromptKind.resolve(bags: [], enabled: true, today: today) == nil)
        #expect(
            try RewindPromptKind.resolve(bags: [bag(1, roasted: "2026-03-01")], enabled: true, today: "2026-06-01")
                == nil)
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
        #expect(
            try Rewind.spend(orders: orders, subscriptions: [], bags: [bag(1)], year: 2026, coffeeName: true) == nil)
        let priced = try Rewind.spend(
            orders: orders, subscriptions: [], bags: [bag(1, extra: ["order_id": 1])], year: 2026, coffeeName: true)
        #expect(priced?.total == 2000)
        #expect(priced?.per100 == 800)
    }

    @Test func mapsServerSpendReportToRewindSpend() throws {
        let bags = try [
            bag(1, grams: 250, extra: ["order_id": 1, "item_cents": 1800, "roaster": ["id": 1, "name": "Alpha"]]),
            bag(2, grams: 200, extra: ["order_id": 1, "item_cents": 3200, "roaster": ["id": 2, "name": "Beta"]]),
        ]
        let emptyReport = try APIClient.decoder.decode(
            SpendReport.self,
            from: Data(
                """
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

        let report = try APIClient.decoder.decode(
            SpendReport.self,
            from: Data(
                """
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
        #expect(
            Rewind.summary(for: report).hasPrefix("Off Roast Rewind 2026: The Steady Rotation\n1 bag, 250g, ~17 cups"))
    }

    @Test func snapshotMatchesDirectRewindComputations() throws {
        let today = "2026-12-28"
        let now = try #require(LocalDate.parse(today))
        let bags = try [
            bag(
                1, roasted: "2026-01-15", grams: 250,
                extra: [
                    "order_id": 10,
                    "roaster": ["id": 1, "name": "Sey"],
                    "origin": ["id": 2, "name": "Ethiopia"],
                    "tasting_notes": [["id": 9, "name": "Peach", "family": "stone"]],
                ]),
            bag(
                2, roasted: "2026-06-20", grams: 300,
                extra: [
                    "order_id": 11,
                    "roaster": ["id": 2, "name": "Dak"],
                ]),
        ]
        let spendSummary = try spendReport(year: "2026", total: 5200, orders: 2, pricedBags: 2, per100: 945)
        let input = RewindSnapshot.Input(
            bags: bags,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true
        )

        let snapshot = RewindSnapshot(input: input, today: today, now: now)
        let expectedReport = Rewind.report(bags: bags, year: 2026, currentYear: 2026, coffeeName: true)
        let expectedSpend = Rewind.spend(from: spendSummary, bags: bags)
        let expectedSlides = RewindSlide.deck(for: expectedReport, spend: expectedSpend)
        let expectedLock = RewindLock(bags: bags, today: now)

        #expect(snapshot.report == expectedReport)
        #expect(snapshot.spend == expectedSpend)
        #expect(snapshot.slides == expectedSlides)
        #expect(snapshot.lock == expectedLock)
        #expect(snapshot.slides.contains(.spend))
    }

    @Test func snapshotCacheSkipsRecomputationOnUnchangedInputsAndUpdatesOnDataChanges() throws {
        let today = "2026-12-28"
        let now = try #require(LocalDate.parse(today))
        let bags2026 = try [
            bag(
                1, roasted: "2026-02-10", grams: 250,
                extra: [
                    "order_id": 1,
                    "roaster": ["id": 1, "name": "Roaster A"],
                    "origin": ["id": 1, "name": "Kenya"],
                ]),
            bag(
                2, roasted: "2025-04-10", grams: 250,
                extra: [
                    "roaster": ["id": 2, "name": "Roaster B"]
                ]),
        ]
        let spendSummary = try spendReport(year: "2026", total: 2200, orders: 1, pricedBags: 1, per100: 880)

        var cache = RewindSnapshotCache()
        let baseInput = RewindSnapshot.Input(
            bags: bags2026,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: false
        )

        // Initial compute
        let initial = cache.resolve(for: baseInput, today: today, now: now)
        #expect(initial.recomputed)
        #expect(initial.snapshot.lock == nil)
        #expect(initial.snapshot.spend != nil)

        // Repeated UI-only updates (slide, onScreen, guess, showsAll, geometry) keep the same input key.
        for _ in 0..<10 {
            let repeated = cache.resolve(for: baseInput, today: today, now: now)
            #expect(!repeated.recomputed)
            #expect(repeated.snapshot == initial.snapshot)
        }

        // Loading completes -> computes lock
        let loadedInput = RewindSnapshot.Input(
            bags: bags2026,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true
        )
        let loaded = cache.resolve(for: loadedInput, today: today, now: now)
        #expect(loaded.recomputed)
        #expect(loaded.snapshot.lock == RewindLock(bags: bags2026, today: now))

        // Disabling price tracking removes spend and spend slide
        let noPricesInput = RewindSnapshot.Input(
            bags: bags2026,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: false,
            hasLoaded: true
        )
        let noPrices = cache.resolve(for: noPricesInput, today: today, now: now)
        #expect(noPrices.recomputed)
        #expect(noPrices.snapshot.spend == nil)
        #expect(!noPrices.snapshot.slides.contains(.spend))

        // Changing coffeeName setting updates derived titles
        let originTitleInput = RewindSnapshot.Input(
            bags: bags2026,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: false,
            tracksPrices: false,
            hasLoaded: true
        )
        let originTitles = cache.resolve(for: originTitleInput, today: today, now: now)
        #expect(originTitles.recomputed)
        #expect(originTitles.snapshot.report.firstBag?.name == "Kenya")

        // Switching year recomputes report for the selected year
        let year2025Input = RewindSnapshot.Input(
            bags: bags2026,
            year: 2025,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: false,
            hasLoaded: true
        )
        let year2025 = cache.resolve(for: year2025Input, today: today, now: now)
        #expect(year2025.recomputed)
        #expect(year2025.snapshot.report.year == 2025)
        #expect(year2025.snapshot.report.totalBags == 1)

        // Updating bags recomputes snapshot
        let expandedBags = try bags2026 + [bag(3, roasted: "2025-09-01", grams: 300)]
        let updatedBagsInput = RewindSnapshot.Input(
            bags: expandedBags,
            year: 2025,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: false,
            hasLoaded: true
        )
        let updatedBags = cache.resolve(for: updatedBagsInput, today: today, now: now)
        #expect(updatedBags.recomputed)
        #expect(updatedBags.snapshot.report.totalBags == 2)

        // Updating spending recomputes spend
        let updatedSpending = try spendReport(year: "2026", total: 3000, orders: 1, pricedBags: 1, per100: 1200)
        let updatedSpendInput = RewindSnapshot.Input(
            bags: bags2026,
            year: 2026,
            spendSummary: updatedSpending,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true
        )
        let updatedSpend = cache.resolve(for: updatedSpendInput, today: today, now: now)
        #expect(updatedSpend.recomputed)
        #expect(updatedSpend.snapshot.spend?.total == 3000)
    }

    @Test func snapshotCacheAvoidsRecomputationAcrossSimulatedSwipes() throws {
        let today = "2026-12-28"
        let now = try #require(LocalDate.parse(today))
        let years = [2023, 2024, 2025, 2026]
        var bags: [Bag] = []
        var bagID = 1
        var orderID = 1
        for year in years {
            for month in 1...12 {
                for index in 0..<5 {
                    let monthText = String(format: "%02d", month)
                    let dayText = String(format: "%02d", min(28, 3 + index * 5))
                    let date = "\(year)-\(monthText)-\(dayText)"
                    bags.append(
                        try bag(
                            bagID, roasted: date, grams: 250 + index * 25,
                            extra: [
                                "order_id": orderID,
                                "roaster": ["id": (bagID % 12) + 1, "name": "Roaster \((bagID % 12) + 1)"],
                                "origin": ["id": (bagID % 8) + 1, "name": "Origin \((bagID % 8) + 1)"],
                                "tasting_notes": [
                                    ["id": (bagID % 10) + 1, "name": "Note \((bagID % 10) + 1)", "family": "stone"]
                                ],
                            ]))
                    bagID += 1
                    orderID += 1
                }
            }
        }
        let spendSummary = try spendReport(year: "2026", total: 132_000, orders: 60, pricedBags: 60, per100: 880)
        let input = RewindSnapshot.Input(
            bags: bags,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true
        )

        let swipeUpdates = 60
        let clock = ContinuousClock()

        var uncachedCount = 0
        var uncachedSlideCount = 0
        let uncachedDuration = clock.measure {
            for _ in 0..<swipeUpdates {
                let snapshot = RewindSnapshot(input: input, today: today, now: now)
                uncachedCount += 1
                uncachedSlideCount = snapshot.slides.count
            }
        }

        var cache = RewindSnapshotCache()
        var cachedRecomputeCount = 0
        var cachedSlideCount = 0
        let cachedDuration = clock.measure {
            for _ in 0..<swipeUpdates {
                let result = cache.resolve(for: input, today: today, now: now)
                if result.recomputed { cachedRecomputeCount += 1 }
                cachedSlideCount = result.snapshot.slides.count
            }
        }

        #expect(uncachedCount == swipeUpdates)
        #expect(cachedRecomputeCount == 1)
        #expect(cachedSlideCount == uncachedSlideCount)
        #expect(cachedDuration < uncachedDuration)
    }

    @Test func loadErrorStateRoutesPresentationIgnoresCancellationAndClearsOnRetry() {
        var state = RewindLoadErrorState()
        #expect(state.message == nil)
        #expect(state.presentation(slidesEmpty: true, hasBags: false) == .none)

        let result1 = state.recordFailure(.cancelled)
        #expect(!result1)
        let result2 = state.recordFailure(CancellationError())
        #expect(!result2)
        let result3 = state.recordFailure(
            NSError(domain: "RewindTests", code: 1, userInfo: [NSLocalizedDescriptionKey: "Ignored"]),
            isTaskCancelled: true)
        #expect(!result3)
        #expect(state.message == nil)

        let result4 = state.recordFailure(.transport("The Internet connection appears to be offline."))
        #expect(result4)
        #expect(state.message == "The Internet connection appears to be offline.")
        #expect(
            state.presentation(slidesEmpty: true, hasBags: false)
                == .fullScreen("The Internet connection appears to be offline."))
        #expect(
            state.presentation(slidesEmpty: false, hasBags: true)
                == .inlineBanner("The Internet connection appears to be offline."))
        #expect(state.presentation(slidesEmpty: true, hasBags: true) == .none)

        state.recordSuccess()
        #expect(state.message == nil)
        #expect(state.presentation(slidesEmpty: true, hasBags: false) == .none)
        #expect(state.presentation(slidesEmpty: false, hasBags: true) == .none)
    }

    @Test func rewindTitleMatchesBagTitleForBothCoffeeNameStates() throws {
        let sample = try bag(
            1,
            extra: [
                "name": "Kamwangi AA",
                "roaster": ["id": 1, "name": "Hydrangea"],
                "origin": ["id": 2, "name": "Kenya"],
                "processing": [["id": 3, "name": "Washed", "family": NSNull()]],
                "varietals": [["id": 4, "name": "SL28", "family": NSNull()]],
            ])
        for coffeeName in [true, false] {
            #expect(Rewind.title(of: sample, coffeeName: coffeeName) == sample.title(coffeeName: coffeeName))
        }
        #expect(Rewind.title(of: sample, coffeeName: true) == "Kamwangi AA")
        #expect(Rewind.title(of: sample, coffeeName: false) == "Washed Kenya SL28")
    }

    @Test func spendErrorStateTracksPerYearErrorsIgnoresCancellationAndClearsOnRetry() {
        var state = RewindSpendErrorState()
        #expect(state.error(for: 2026) == nil)
        #expect(state.error(for: 2025) == nil)

        let cancelled = state.recordFailure(.cancelled, for: 2026)
        let cancelledTask = state.recordFailure(
            .transport("Ignored when task cancelled"), for: 2026, isTaskCancelled: true)
        #expect(!cancelled)
        #expect(!cancelledTask)
        #expect(state.error(for: 2026) == nil)

        let offline = state.recordFailure(.transport("The Internet connection appears to be offline."), for: 2026)
        let server = state.recordFailure(.server(status: 500, code: "INTERNAL", message: "Server error"), for: 2025)
        #expect(offline)
        #expect(server)
        #expect(state.error(for: 2026) == "The Internet connection appears to be offline.")
        #expect(state.error(for: 2025) == "Server error")

        // Clearing one year leaves other years' errors intact.
        state.clear(year: 2026)
        #expect(state.error(for: 2026) == nil)
        #expect(state.error(for: 2025) == "Server error")
    }

    @Test func snapshotKeepsSpendSlideOnSpendErrorWhenTrackingPrices() throws {
        let today = "2026-12-28"
        let now = try #require(LocalDate.parse(today))
        let bags = try [
            bag(1, roasted: "2026-02-10", grams: 250, extra: ["order_id": 1]),
            bag(2, roasted: "2026-05-15", grams: 250, extra: ["order_id": 2]),
        ]

        var cache = RewindSnapshotCache()
        let failedInput = RewindSnapshot.Input(
            bags: bags,
            year: 2026,
            spendSummary: nil,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true,
            spendError: "The Internet connection appears to be offline."
        )
        let failed = cache.resolve(for: failedInput, today: today, now: now)
        #expect(failed.recomputed)
        #expect(failed.snapshot.spend == nil)
        #expect(failed.snapshot.spendError == "The Internet connection appears to be offline.")
        #expect(failed.snapshot.slides.contains(.spend))

        // Unchanged error input reuses cached snapshot without recomputation.
        let repeated = cache.resolve(for: failedInput, today: today, now: now)
        #expect(!repeated.recomputed)
        #expect(repeated.snapshot == failed.snapshot)

        // Disabling price tracking hides the spend slide and suppresses spendError.
        let trackingOffInput = RewindSnapshot.Input(
            bags: bags,
            year: 2026,
            spendSummary: nil,
            coffeeName: true,
            tracksPrices: false,
            hasLoaded: true,
            spendError: "The Internet connection appears to be offline."
        )
        let trackingOff = cache.resolve(for: trackingOffInput, today: today, now: now)
        #expect(trackingOff.recomputed)
        #expect(trackingOff.snapshot.spendError == nil)
        #expect(!trackingOff.snapshot.slides.contains(.spend))

        // Successful retry replaces spendError with the loaded Spend summary.
        let spendSummary = try spendReport(year: "2026", total: 4200, orders: 2, pricedBags: 2, per100: 840)
        let recoveredInput = RewindSnapshot.Input(
            bags: bags,
            year: 2026,
            spendSummary: spendSummary,
            coffeeName: true,
            tracksPrices: true,
            hasLoaded: true,
            spendError: nil
        )
        let recovered = cache.resolve(for: recoveredInput, today: today, now: now)
        #expect(recovered.recomputed)
        #expect(recovered.snapshot.spend?.total == 4200)
        #expect(recovered.snapshot.spendError == nil)
        #expect(recovered.snapshot.slides.contains(.spend))
    }

    private func bag(
        _ id: Int, roasted: String? = "2026-03-01", created: String = "2026-03-01T00:00:00.000Z",
        grams: Int = 250, extra: [String: Any] = [:]
    ) throws -> Bag {
        var json: [String: Any] = [
            "id": id, "name": "Bag \(id)", "state": "sealed", "caffeine": "regular", "amount_g": grams,
            "created_at": created, "processing": [Any](), "varietals": [Any](), "tasting_notes": [Any](),
        ]
        if let roasted { json["roast_date"] = roasted }
        json.merge(extra) { _, new in new }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func spendReport(year: String, total: Int, orders: Int, pricedBags: Int, per100: Int) throws
        -> SpendReport.Spend
    {
        let json = """
            {
              "years": ["\(year)"],
              "spend": {
                "year": "\(year)", "total": \(total), "orders": \(orders), "pricedBags": \(pricedBags), "per100": \(per100),
                "months": [], "sellers": [], "roasterSpend": [], "roasters": [],
                "box": {"orders": 0, "bags": 0, "per100": 0, "extrasShare": 0},
                "oneOff": {"orders": \(orders), "bags": \(pricedBags), "per100": \(per100), "extrasShare": 0},
                "best": null, "priciest": null
              }
            }
            """
        return try APIClient.decoder.decode(SpendReport.self, from: Data(json.utf8)).spend
    }
}
