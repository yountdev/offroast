import Foundation
import Testing
@testable import OffRoast

@Suite("Stats tab figures")
struct BagStatsTests {
    @Test func countsStatesLevelsAndRoasters() throws {
        let stats = BagStats(bags: [
            try bag(1, ["state": "open", "roast_level": "light"]),
            try bag(2, ["state": "empty", "roast_level": ""]),
            try bag(3, ["roaster": NSNull()]),
        ])
        #expect(stats.totalBags == 3)
        #expect(stats.stateCounts == [.open: 1, .empty: 1, .sealed: 1])
        #expect(stats.roastLevelCounts == [.light: 1])
        #expect(stats.unleveledCount == 2)
        #expect(stats.roasters.map(\.name) == ["Sey", "No roaster"])
        #expect(stats.roasters.first?.total == 2)
        #expect(stats.roasters.last?.roasterID == nil)
    }

    @Test func spreadsNeedTwoBags() throws {
        let one = BagStats(bags: [try bag(1, ["opened_on": "2026-12-01", "rest_at_open": 10])])
        #expect(one.restAtOpening == nil)

        let stats = BagStats(bags: [
            try bag(1, ["opened_on": "2026-12-01", "emptied_on": "2026-12-11", "rest_at_open": 10, "days_open": 10]),
            try bag(2, ["opened_on": "2026-12-01", "emptied_on": "2026-12-16", "rest_at_open": 15, "days_open": 15]),
            try bag(3, ["opened_on": "2026-12-01", "rest_at_open": -1, "days_open": 20]),
        ])
        #expect(stats.restAtOpening == BagStats.Spread([10, 15]))
        #expect(stats.restAtOpening?.median == 13)
        #expect(stats.daysToFinish?.count == 2)
    }

    @Test func mergesSpellingsAndNamesSharedRegions() throws {
        let kenya: [String: Any] = ["id": 2, "name": "Kenya"]
        let stats = BagStats(bags: [
            try bag(1, ["region": "huila"]),
            try bag(2, ["region": "Huila"]),
            try bag(3, ["region": "Huila", "origin": kenya]),
        ])
        #expect(stats.regions.map(\.label) == ["Huila, Ethiopia", "Huila, Kenya"])
        #expect(stats.regions.map(\.bags) == [2, 1])
        #expect(stats.regions.first?.filter == .region("Huila", origin: 1))
    }

    @Test func groupsNotesByFamilyInTheWebsiteOrder() throws {
        let notes: [[String: Any]] = [
            ["id": 1, "name": "Bergamot", "family": "yellow"],
            ["id": 2, "name": "Lemon", "family": "yellow"],
            ["id": 3, "name": "Jasmine", "family": "pink"],
            ["id": 4, "name": "Cozy", "family": NSNull()],
        ]
        let stats = BagStats(bags: [try bag(1, ["tasting_notes": notes])])
        #expect(stats.families.map(\.family) == [.pink, .yellow])
        #expect(stats.families.last?.bags == 1)
        #expect(stats.unassignedNotes.map(\.name) == ["Cozy"])
        #expect(stats.noteCount == 4)
        #expect(stats.processingBagCount == 1)
    }

    @Test func filtersMatchTheirBags() throws {
        let bag = try bag(1, ["region": "Bench Maji"])
        #expect(BagFilter.region("bench maji", origin: nil).matches(bag))
        #expect(!BagFilter.region("Bench Maji", origin: 9).matches(bag))
        #expect(BagFilter.family(.pink).matches(bag))
        #expect(BagFilter.processing(1).matches(bag))
        #expect(!BagFilter.note(99).matches(bag))
    }

    private func bag(_ id: Int, _ changes: [String: Any] = [:]) throws -> Bag {
        let url = try #require(Bundle(for: BagStatsTestsBundle.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["id"] = id
        object.merge(changes) { _, new in new }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}

private final class BagStatsTestsBundle {}
