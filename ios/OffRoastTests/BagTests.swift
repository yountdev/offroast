import Foundation
import Testing

@testable import OffRoast

@Suite("Bag decoding and status")
struct BagTests {
    private func fixture() throws -> Bag {
        let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
        return try APIClient.decoder.decode(Bag.self, from: Data(contentsOf: url))
    }

    @Test func usualWeightIsTheMostCommonRepeatedSize() throws {
        func bag(_ id: Int, _ grams: Int) throws -> Bag {
            let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
            var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
            object["id"] = id
            object["amount_g"] = grams
            return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        }
        #expect(BagEdit.usualWeight(in: [try bag(1, 200), try bag(2, 340)]) == nil)
        #expect(BagEdit.usualWeight(in: [try bag(1, 200), try bag(2, 200), try bag(3, 250)]) == 200)
        #expect(BagEdit.usualWeight(in: [try bag(1, 200), try bag(2, 200), try bag(3, 250), try bag(4, 250)]) == 250)
    }

    @Test func historyDetailsLeaveFrozenDaysOutOfRest() throws {
        let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["roast_date"] = "2026-09-01"
        object["opened_on"] = "2026-09-11"
        object["emptied_on"] = "2026-09-20"
        object["days_open"] = 6
        object["freezes"] = [["id": 1, "started_on": "2026-09-13", "ended_on": "2026-09-16"]]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        let freeze = try #require(bag.freezes?.first)
        let today = try #require(LocalDate.parse("2026-09-30"))
        let details = HistoryEntry.details([.roasted, .opened, .freeze(freeze), .finished], in: bag, today: today)
        #expect(details["roasted"] == nil)
        #expect(details["opened"] == "10 days rested\nOpen for 6 days")
        #expect(details["freeze-1"] == "3 days\nStarted at 12 days rested")
        #expect(details["finished"] == "16 days rested")
    }

    @Test func historyDetailsCountARunningFreezeUpToToday() throws {
        let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["roast_date"] = "2026-09-01"
        object["opened_on"] = "2026-09-11"
        object["days_open"] = 19
        let today = try #require(LocalDate.parse("2026-09-30"))
        func detail(mode: String) throws -> String? {
            object["freezes"] = [["id": 1, "mode": mode, "started_on": "2026-09-21", "ended_on": NSNull()]]
            let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
            let freeze = try #require(bag.freezes?.first)
            return HistoryEntry.details([.freeze(freeze)], in: bag, today: today)["freeze-1"]
        }
        #expect(try detail(mode: "doses") == "9 days so far")
        #expect(try detail(mode: "bag") == "9 days so far\nStarted at 20 days rested")
    }

    @Test func decodesAServerBag() throws {
        let bag = try fixture()
        #expect(bag.id == 1)
        #expect(bag.state == .sealed)
        #expect(bag.roaster?.name == "Sey")
        #expect(bag.tastingNotes.map(\.name) == ["Jasmine", "Bergamot", "Peach"])
        #expect(bag.tastingNotes.first?.family == "pink")
        #expect(bag.daysRested == 15)
    }

    @Test func searchMatchesRoastersAndTastingNotes() throws {
        let bag = try fixture()
        #expect(bag.matches("  sey "))
        #expect(bag.matches("BERGAMOT"))
        #expect(bag.matches("   "))
        #expect(!bag.matches("unlisted coffee"))
    }

    @Test func ignoresFieldsItDoesNotKnow() throws {
        var object = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(fixture())) as? [String: Any])
        object["brand_new_field"] = ["nested": true]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(bag.id == 1)
    }

    @Test func titleFallsBackToWhatIdentifiesTheCoffee() throws {
        let bag = try fixture().with(name: "  ")
        #expect(bag.title == "Ethiopia Washed Gesha")
    }

    @Test func newBagNeedsSomethingToIdentifyIt() {
        var bag = NewBag()
        #expect(!bag.isIdentifiable)
        bag.roaster = "Sey"
        #expect(bag.isIdentifiable)
    }

    @Test func frozenBagsAreCreatedSealedAndFrozen() {
        var edit = BagEdit()
        edit.name = "Kamwangi"
        let bag = edit.newBag(state: .frozen)
        #expect(bag.state == .sealed)
        #expect(bag.frozen == true)
        #expect(edit.newBag(state: .open).frozen == nil)
    }

    @Test func newBagLeavesOutEmptyText() throws {
        var edit = BagEdit()
        edit.name = "Kamwangi"
        edit.roaster = "  "
        edit.caffeine = .regular
        edit.decafMethod = "Swiss Water"
        let json = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(edit.newBag(state: .sealed)))
                as? [String: Any])
        #expect(json["roaster"] == nil)
        #expect(json["decaf_method"] == nil)
        #expect(json["roast_date"] == nil)
    }

    @Test func editPatchSendsOnlyChangesAndNullsForCleared() throws {
        var original = BagEdit()
        original.name = "Kamwangi"
        original.roaster = "Sey"
        var changed = original
        changed.roaster = ""
        changed.amountG = 340
        let patch = changed.patch(from: original)
        #expect(patch.values.count == 2)
        #expect(patch.values[.roaster] == .null)
        #expect(patch.values[.amountG] == .int(340))
    }

    @Test func problemValidatesWeightBounds() {
        var edit = BagEdit()
        for valid in [1, 227, 340, 1000, 100_000] {
            edit.amountG = valid
            #expect(edit.problem == nil)
        }

        edit.amountG = nil
        #expect(edit.problem == String(localized: "Weight needs to be a whole number of grams."))

        edit.amountG = 0
        #expect(edit.problem == String(localized: "Weight needs to be a whole number of grams."))

        edit.amountG = -25
        #expect(edit.problem == String(localized: "Weight needs to be a whole number of grams."))

        edit.amountG = 100_001
        #expect(edit.problem == String(localized: "Weight can be at most 100,000g."))
    }

    @Test func problemValidatesRestDaysBounds() {
        var edit = BagEdit()
        for valid in [nil, 0, 1, 14, 365] {
            edit.restDays = valid
            #expect(edit.problem == nil)
        }

        for invalid in [-1, 366, Int.max] {
            edit.restDays = invalid
            #expect(edit.problem == String(localized: "Rest needs to be a whole number of days, up to 365."))
        }
    }

    @Test func newBagEncodesRestDaysOnlyWhenSet() throws {
        var edit = BagEdit()
        edit.name = "Kamwangi"
        let withoutRest = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(edit.newBag(state: .sealed)))
                as? [String: Any])
        #expect(withoutRest["rest_days"] == nil)

        edit.restDays = 21
        let withRest = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(edit.newBag(state: .sealed)))
                as? [String: Any])
        #expect(withRest["rest_days"] as? Int == 21)
    }

    @Test func editBagInitializesAndPatchesRestDays() throws {
        let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["rest_days"] = 18
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))

        let original = BagEdit(bag)
        #expect(original.restDays == 18)
        #expect(original.patch(from: original).isEmpty)

        var updated = original
        updated.restDays = 21
        let setPatch = updated.patch(from: original)
        #expect(setPatch.values == [.restDays: .int(21)])
        let setJSON = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(setPatch)) as? [String: Any])
        #expect(setJSON["rest_days"] as? Int == 21)

        var cleared = original
        cleared.restDays = nil
        let clearPatch = cleared.patch(from: original)
        #expect(clearPatch.values == [.restDays: .null])
        let clearJSON = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(clearPatch)) as? [String: Any])
        #expect(clearJSON["rest_days"] is NSNull)
    }

    @Test func savedNamesDecodesRoasterRestMinDaysAndMatchesCaseInsensitively() throws {
        let json = """
            {
              "roasters": [
                {"name": "Sey", "bags": 4, "rest_min_days": 14},
                {"name": "Tim Wendelboe", "bags": 2, "rest_min_days": null}
              ],
              "origins": [],
              "regions": [],
              "producers": [],
              "farms": [],
              "tags": []
            }
            """
        let saved = try APIClient.decoder.decode(SavedNames.self, from: Data(json.utf8))
        #expect(saved.roasters.first?.restMinDays == 14)
        #expect(saved.roasters.last?.restMinDays == nil)
        #expect(saved.roasterRestDays(for: "sey") == 14)
        #expect(saved.roasterRestDays(for: "  Sey ") == 14)
        #expect(saved.roasterRestDays(for: "Tim Wendelboe") == nil)
        #expect(saved.roasterRestDays(for: "Unknown") == nil)
        #expect(saved.roasterRestDays(for: "   ") == nil)
    }

    @Test func localDateUsesTheGivenTimeZone() throws {
        let instant = try #require(ISO8601DateFormatter().date(from: "2026-12-28T03:00:00Z"))
        #expect(
            LocalDate.string(from: instant, timeZone: try #require(TimeZone(identifier: "America/New_York")))
                == "2026-12-27")
        #expect(LocalDate.string(from: instant, timeZone: .gmt) == "2026-12-28")
    }
}

private final class BundleToken {}

extension Bag {
    fileprivate func with(name: String? = nil, state: BagState? = nil, days: Int? = nil) throws -> Bag {
        var object = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(self)) as? [String: Any])
        if let name { object["name"] = name }
        if let state { object["state"] = state.rawValue }
        if let days {
            object["days_open"] = days
            object["days_rested"] = days
            object["days_frozen"] = days
        }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}
