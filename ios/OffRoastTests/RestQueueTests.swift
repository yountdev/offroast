import Foundation
import Testing

@testable import OffRoast

@Suite("Rest queue ordering and up-next reasons")
struct RestQueueTests {
    @Test func upNextForFadingBagDrinkSoon() throws {
        let reason = try #require(RestQueue.upNextReason(for: bag("sealed", days: 30, rest: rest("fading"))))
        #expect(reason.text == "Past peak, drink soon")
        #expect(reason.urgency == .fading)
    }

    @Test func upNextForPeakEndingSoon() throws {
        let reason = try #require(
            RestQueue.upNextReason(for: bag("sealed", days: 17, rest: rest("peak", daysToNext: 3))))
        #expect(reason.text == "In peak, 3 days left")
        #expect(reason.urgency == .peak)
    }

    @Test func upNextForPeakWithTwoWeeksLeft() throws {
        let reason = try #require(
            RestQueue.upNextReason(for: bag("sealed", days: 12, rest: rest("peak", daysToNext: 14))))
        #expect(reason.text == "In peak window")
        #expect(reason.urgency == nil)
    }

    @Test func upNextForReadyBag() throws {
        let reason = try #require(
            RestQueue.upNextReason(for: bag("open", days: 8, rest: rest("ready", daysToNext: 14))))
        #expect(reason.text == "Ready, peak in about 2 weeks")
        #expect(reason.urgency == nil)
    }

    @Test func upNextForRestingBag() throws {
        let reason = try #require(
            RestQueue.upNextReason(for: bag("sealed", days: 2, rest: rest("resting", daysToNext: 5))))
        #expect(reason.text == "Ready in 5 days")
        #expect(reason.urgency == nil)
    }

    @Test func upNextForFrozenBag() throws {
        let reason = try #require(
            RestQueue.upNextReason(for: bag("frozen", days: 15, rest: rest("peak", daysToNext: 4))))
        #expect(reason.text == "Frozen, in peak")
        #expect(reason.urgency == nil)
    }

    @Test func upNextIsNilWithoutRestStatus() throws {
        #expect(RestQueue.upNextReason(for: try bag("sealed", days: 15, rest: nil)) == nil)
    }

    @Test func nextToOpenPrefersFadingOverPeak() throws {
        let bags = try [
            bag("sealed", name: "peak", days: 15, rest: rest("peak", daysToNext: 6)),
            bag("sealed", name: "fading", days: 30, rest: rest("fading")),
        ]
        #expect(try #require(RestQueue.nextToOpen(bags)).name == "fading")
    }

    @Test func nextToOpenIgnoresOpenBags() throws {
        let bags = try [
            bag("open", name: "open fading", days: 30, rest: rest("fading")),
            bag("sealed", name: "sealed resting", days: 3, rest: rest("resting", daysToNext: 4)),
        ]
        #expect(try #require(RestQueue.nextToOpen(bags)).name == "sealed resting")
    }

    @Test func nextToOpenIsNilWithNoCandidates() throws {
        let bags = try [bag("open", days: 30, rest: rest("fading"))]
        #expect(RestQueue.nextToOpen(bags) == nil)
        #expect(RestQueue.nextToOpen([]) == nil)
    }

    @Test func nextToOpenPicksMostRestedWithoutRestData() throws {
        let bags = try [
            bag("sealed", name: "young", days: 5, rest: nil),
            bag("sealed", name: "old", days: 20, rest: nil),
        ]
        #expect(try #require(RestQueue.nextToOpen(bags)).name == "old")
    }

    @Test func queueOrdersOpenBeforeSealedBeforeFrozen() throws {
        let open = try bag("open", days: 10, rest: rest("ready", daysToNext: 4))
        let sealed = try bag("sealed", days: 20, rest: rest("ready", daysToNext: 4))
        let frozen = try bag("frozen", days: 30, rest: rest("ready", daysToNext: 4))
        #expect(RestQueue.compareQueue(open, sealed))
        #expect(RestQueue.compareQueue(sealed, frozen))
        #expect(RestQueue.compareQueue(open, frozen))
        #expect(!RestQueue.compareQueue(frozen, open))
        #expect(!RestQueue.compareQueue(sealed, open))
        #expect(!RestQueue.compareQueue(open, open))
    }

    @Test func upNextForOpenBagWithFrozenDoses() throws {
        let activeDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": NSNull(), "mode": "doses"]
        ]
        let fading = try bag("open", days: 30, rest: rest("fading"), freezes: activeDoses)
        let fadingReason = try #require(RestQueue.upNextReason(for: fading))
        #expect(fadingReason.text == "Doses frozen")
        #expect(fadingReason.urgency == nil)

        let latePeak = try bag("open", days: 16, rest: rest("peak", daysToNext: 5), freezes: activeDoses)
        let peakReason = try #require(RestQueue.upNextReason(for: latePeak))
        #expect(peakReason.text == "Doses frozen")
        #expect(peakReason.urgency == nil)
    }

    @Test func actionRankPausesForFrozenDosesUntilThawed() throws {
        let activeDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": NSNull(), "mode": "doses"]
        ]
        let thawedDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": "2026-12-07", "mode": "doses"]
        ]

        let fadingPaused = try bag("open", days: 30, rest: rest("fading"), freezes: activeDoses)
        let latePeakPaused = try bag("open", days: 16, rest: rest("peak", daysToNext: 5), freezes: activeDoses)
        #expect(RestQueue.actionRank(fadingPaused) == nil)
        #expect(RestQueue.actionRank(latePeakPaused) == nil)

        let fadingThawed = try bag("open", days: 30, rest: rest("fading"), freezes: thawedDoses)
        let latePeakThawed = try bag("open", days: 16, rest: rest("peak", daysToNext: 5), freezes: thawedDoses)
        #expect(RestQueue.actionRank(fadingThawed) == 1)
        #expect(RestQueue.actionRank(latePeakThawed) == 4)
    }

    @Test func queuePlacesUrgentOpenBagAheadOfFrozenDoses() throws {
        let activeDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": NSNull(), "mode": "doses"]
        ]
        let frozenDoses = try bag("open", name: "doses", days: 60, rest: rest("fading"), freezes: activeDoses)
        let urgentFading = try bag("open", name: "fading", days: 30, rest: rest("fading"))
        let urgentPeak = try bag("open", name: "late peak", days: 16, rest: rest("peak", daysToNext: 5))
        let sealed = try bag("sealed", name: "sealed", days: 30, rest: rest("fading"))

        #expect(RestQueue.compareQueue(urgentFading, frozenDoses))
        #expect(!RestQueue.compareQueue(frozenDoses, urgentFading))
        #expect(RestQueue.compareQueue(urgentPeak, frozenDoses))
        #expect(!RestQueue.compareQueue(frozenDoses, urgentPeak))
        #expect(RestQueue.compareQueue(frozenDoses, sealed))
    }

    private func rest(_ stage: String, daysToNext: Int? = nil) -> [String: Any] {
        var status: [String: Any] = [
            "stage": stage,
            "window": ["ready": 7, "peak_start": 10, "peak_end": 20],
        ]
        if let daysToNext { status["days_to_next"] = daysToNext }
        return status
    }

    private func bag(
        _ state: String,
        name: String = "bag",
        days: Int?,
        rest: [String: Any]?,
        freezes: [[String: Any]] = []
    ) throws -> Bag {
        let url = try #require(Bundle(for: RestQueueTestsBundle.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["name"] = name
        object["state"] = state
        object["days_rested"] = days
        object["rest"] = rest
        object["freezes"] = freezes
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}

private final class RestQueueTestsBundle {}
