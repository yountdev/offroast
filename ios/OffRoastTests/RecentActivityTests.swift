import Foundation
import Testing

@testable import OffRoast

@Suite("Last 30 days on the Stats tab")
struct RecentActivityTests {
    private let today = LocalDate.parse("2026-12-27")!

    @Test func countsBagsInTheLast30Days() throws {
        let activity = RecentActivity(
            bags: [
                try bag(opened: "2026-12-27", rest: 10),
                try bag(opened: "2026-11-28", finished: "2026-12-20", rest: 21),
                try bag(opened: "2026-11-27", finished: "2026-12-01", rest: 90),
                try bag(opened: "2026-12-28", rest: 90),
                try bag(),
            ], today: today)
        #expect(activity.opened == 2)
        #expect(activity.finished == 2)
        #expect(activity.averageRestAtOpen == 16)
    }

    @Test func noAverageWithoutAKnownRest() throws {
        let activity = RecentActivity(bags: [try bag(opened: "2026-12-20")], today: today)
        #expect(activity.opened == 1)
        #expect(activity.averageRestAtOpen == nil)
    }

    private func bag(opened: String? = nil, finished: String? = nil, rest: Int? = nil) throws -> Bag {
        let url = try #require(
            Bundle(for: RecentActivityTestsBundle.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["opened_on"] = opened
        object["emptied_on"] = finished
        object["rest_at_open"] = rest
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}

private final class RecentActivityTestsBundle {}
