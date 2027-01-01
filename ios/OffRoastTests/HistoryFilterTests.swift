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

    @Test func choicesByKindMatchesIndividualKindChoicesAcrossAllKinds() throws {
        let richBagA: [String: Any] = [
            "id": 1, "name": "Pink Bourbon", "state": "empty", "caffeine": "regular", "amount_g": 250,
            "roaster": ["id": 1, "name": "Onyx"],
            "origin": ["id": 1, "name": "Colombia"],
            "region": "Huila",
            "producer": "El Paraiso",
            "roast_level": "light",
            "processing": [["id": 1, "name": "Washed"], ["id": 2, "name": "Anaerobic"]],
            "varietals": [["id": 1, "name": "Pink Bourbon"]],
            "tasting_notes": [
                ["id": 1, "name": "Peach", "family": "stone"],
                ["id": 2, "name": "Jasmine", "family": "pink"],
            ],
        ]
        let richBagB: [String: Any] = [
            "id": 2, "name": "Gesha", "state": "empty", "caffeine": "decaf", "amount_g": 200,
            "roaster": ["id": 2, "name": "onyx"],
            "origin": ["id": 2, "name": "Ethiopia"],
            "region": "",
            "producer": "el paraiso",
            "roast_level": "medium_light",
            "processing": [["id": 3, "name": "washed"]],
            "varietals": [["id": 2, "name": "Gesha"], ["id": 3, "name": "pink bourbon"]],
            "tasting_notes": [
                ["id": 3, "name": "peach", "family": "stone"],
                ["id": 4, "name": "Bergamot", "family": "yellow"],
            ],
        ]
        let minimalBag: [String: Any] = [
            "id": 3, "name": "Mystery", "state": "empty", "caffeine": "low_caf", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
        ]
        let bags = try [richBagA, richBagB, minimalBag].map { object in
            try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        }

        let indexed = HistoryFilter.choicesByKind(in: bags)
        #expect(Set(indexed.keys) == Set(HistoryFilter.Kind.allCases))
        for kind in HistoryFilter.Kind.allCases {
            #expect(indexed[kind] == kind.choices(in: bags))
        }
        #expect(indexed[.roaster] == ["Onyx"])
        #expect(indexed[.process] == ["Anaerobic", "Washed"])
        #expect(indexed[.region] == ["Huila"])
    }

    @Test func choicesByKindOnEmptyArchiveReturnsEmptyArraysForEveryKind() {
        let indexed = HistoryFilter.choicesByKind(in: [])
        #expect(Set(indexed.keys) == Set(HistoryFilter.Kind.allCases))
        for kind in HistoryFilter.Kind.allCases {
            #expect(indexed[kind] == [])
        }
    }
}
