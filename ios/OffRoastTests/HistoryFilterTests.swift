import Foundation
import Testing

@testable import OffRoast

@Suite("History filters")
struct HistoryFilterTests {
    private func bag(roaster: String, process: String, family: String) throws -> Bag {
        let object: [String: Any] = [
            "id": 1, "name": "Test", "state": "empty", "caffeine": "regular", "amount_g": 250,
            "roaster": ["id": 1, "name": roaster],
            "processing": [["id": 1, "name": process]], "varietals": [],
            "tasting_notes": [["id": 2, "name": "Plum", "family": family]],
        ]
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }

    @Test func everyChosenFilterMustMatch() throws {
        let washed = try bag(roaster: "Shoebox", process: "Washed", family: "stone")
        var filter = HistoryFilter()
        #expect(filter.includes(washed))
        filter.selected = [.roaster: "shoebox", .process: "Washed", .family: "Stone Fruit"]
        #expect(filter.includes(washed))
        filter.selected[.process] = "Natural"
        #expect(!filter.includes(washed))
    }

    @Test func choicesIgnoreCaseAndSort() throws {
        let bags = [
            try bag(roaster: "Onyx", process: "Washed", family: "stone"),
            try bag(roaster: "Alo", process: "washed", family: "red"),
        ]
        #expect(HistoryFilter.Kind.roaster.choices(in: bags) == ["Alo", "Onyx"])
        #expect(HistoryFilter.Kind.process.choices(in: bags).count == 1)
    }
}
