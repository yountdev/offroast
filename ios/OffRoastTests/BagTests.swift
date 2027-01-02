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

    @Test func searchMatchesActiveTitleRoastersAndTastingNotes() throws {
        let bag = try fixture()
        #expect(bag.matches("  sey ", coffeeName: true))
        #expect(bag.matches("BERGAMOT", coffeeName: true))
        #expect(bag.matches("   ", coffeeName: true))
        #expect(!bag.matches("unlisted coffee", coffeeName: true))
        #expect(bag.matches("Village", coffeeName: true))
        #expect(!bag.matches("Village", coffeeName: false))
        #expect(bag.matches("Washed Ethiopia", coffeeName: false))
        #expect(bag.matches("sey", coffeeName: false))
        #expect(bag.matches("BERGAMOT", coffeeName: false))
    }

    @Test func ignoresFieldsItDoesNotKnow() throws {
        var object = try #require(
            try JSONSerialization.jsonObject(with: APIClient.encoder.encode(fixture())) as? [String: Any])
        object["brand_new_field"] = ["nested": true]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(bag.id == 1)
    }

    @Test func titleCompositionMatchesWebRules() throws {
        let named = try fixture()
        #expect(named.usesExplicitName(coffeeName: true))
        #expect(!named.usesExplicitName(coffeeName: false))
        #expect(named.title(coffeeName: true) == "Gesha Village")
        #expect(named.title(coffeeName: false) == "Washed Ethiopia Gesha")
        #expect(named.fullTitle(coffeeName: true) == "Sey Gesha Village")
        #expect(named.fullTitle(coffeeName: false) == "Sey Washed Ethiopia Gesha")

        let unnamed = try fixture().with(name: "  ")
        #expect(!unnamed.usesExplicitName(coffeeName: true))
        #expect(unnamed.title(coffeeName: true) == "Washed Ethiopia Gesha")
        #expect(unnamed.title(coffeeName: false) == "Washed Ethiopia Gesha")

        let originWithRegion = try makeBag(
            name: "Kamwangi", roaster: "Sey", origin: "Ethiopia", region: "Gedeb", farm: "Halo Beriti",
            producer: "Worka")
        #expect(originWithRegion.title(coffeeName: true) == "Kamwangi")
        #expect(originWithRegion.title(coffeeName: false) == "Ethiopia, Gedeb")
        #expect(originWithRegion.composeTitle().usedExtra)

        let originWithFarm = try makeBag(name: "", origin: "Kenya", farm: "Kamwangi Factory")
        #expect(originWithFarm.title(coffeeName: true) == "Kenya, Kamwangi Factory")

        let originWithProducer = try makeBag(name: "", origin: "Colombia", producer: "El Paraiso")
        #expect(originWithProducer.title(coffeeName: false) == "Colombia, El Paraiso")

        let extraOnly = try makeBag(name: "Lot 1", roaster: "Hydrangea", region: "Huila")
        #expect(extraOnly.title(coffeeName: false) == "Huila")
        #expect(extraOnly.composeTitle().usedExtra)
        #expect(extraOnly.fullTitle(coffeeName: false) == "Hydrangea Huila")

        let roasterOnly = try makeBag(name: "House Blend", roaster: "Airworks")
        #expect(roasterOnly.title(coffeeName: false) == "Airworks")
        #expect(roasterOnly.composeTitle().usedRoaster)
        #expect(roasterOnly.fullTitle(coffeeName: false) == "Airworks")

        let prefixedName = try makeBag(name: "Shoebox Reserve", roaster: "Shoebox")
        #expect(prefixedName.fullTitle(coffeeName: true) == "Shoebox Reserve")

        let nameOnly = try makeBag(name: "Mystery Lot")
        #expect(nameOnly.title(coffeeName: false) == "Mystery Lot")

        let empty = try makeBag(name: "  ")
        #expect(empty.title(coffeeName: true) == "Untitled bag")
        #expect(empty.title(coffeeName: false) == "Untitled bag")

        let multiTags = try makeBag(
            name: "", origin: "Colombia", processing: ["Anaerobic", "Washed"], varietals: ["Pink Bourbon", "Caturra"])
        #expect(multiTags.title(coffeeName: false) == "Anaerobic, Washed Colombia Pink Bourbon, Caturra")
    }

    @Test func placeDeduplicatesOriginAndProcessForComposedTitles() throws {
        let named = try fixture()
        #expect(BagStatus.place(for: named, coffeeName: true) == "Ethiopia, Washed")
        #expect(BagStatus.place(for: named, coffeeName: false) == "Bench Maji")

        let originRegionOnly = try makeBag(name: "Lot", roaster: "Sey", origin: "Ethiopia", region: "Gedeb")
        #expect(BagStatus.place(for: originRegionOnly, coffeeName: true) == "Ethiopia")
        #expect(BagStatus.place(for: originRegionOnly, coffeeName: false) == "")

        let noRegion = try makeBag(
            name: "Kamwangi AA", roaster: "Hydrangea", origin: "Kenya", processing: ["Washed"], varietals: ["SL28"])
        #expect(BagStatus.place(for: noRegion, coffeeName: true) == "Kenya, Washed")
        #expect(BagStatus.place(for: noRegion, coffeeName: false) == "")

        let unnamedWithFarm = try makeBag(
            name: "", roaster: "Hydrangea", origin: "Colombia", farm: "Ana", processing: ["Anaerobic"],
            varietals: ["Landrace"])
        #expect(BagStatus.place(for: unnamedWithFarm, coffeeName: true) == "Ana")
        #expect(BagStatus.place(for: unnamedWithFarm, coffeeName: false) == "Ana")
    }

    @Test func deletedBagPrefersOriginOrRoasterWhenCoffeeNameIsOff() {
        let full = DeletedBag(
            id: 1, name: "Kamwangi AA", roaster: "Hydrangea", origin: "Kenya",
            deletedAt: "2026-12-20T00:00:00.000Z")
        #expect(full.title(coffeeName: true) == "Kamwangi AA")
        #expect(full.details(coffeeName: true) == "Hydrangea, Kenya")
        #expect(full.fullTitle(coffeeName: true) == "Hydrangea Kamwangi AA")
        #expect(full.title(coffeeName: false) == "Kenya")
        #expect(full.details(coffeeName: false) == "Hydrangea")
        #expect(full.fullTitle(coffeeName: false) == "Hydrangea Kenya")

        let noOrigin = DeletedBag(
            id: 2, name: "House Blend", roaster: "Airworks", origin: nil, deletedAt: "2026-12-20T00:00:00.000Z")
        #expect(noOrigin.title(coffeeName: true) == "House Blend")
        #expect(noOrigin.details(coffeeName: true) == "Airworks")
        #expect(noOrigin.title(coffeeName: false) == "Airworks")
        #expect(noOrigin.details(coffeeName: false) == "")
        #expect(noOrigin.fullTitle(coffeeName: false) == "Airworks")

        let nameOnly = DeletedBag(
            id: 3, name: "Mystery", roaster: nil, origin: nil, deletedAt: "2026-12-20T00:00:00.000Z")
        #expect(nameOnly.title(coffeeName: false) == "Mystery")
        #expect(nameOnly.details(coffeeName: false) == "")

        let empty = DeletedBag(id: 4, name: "  ", roaster: nil, origin: nil, deletedAt: "2026-12-20T00:00:00.000Z")
        #expect(empty.title(coffeeName: true) == "Untitled Bag")
        #expect(empty.title(coffeeName: false) == "Untitled Bag")
        #expect(empty.fullTitle(coffeeName: false) == "Untitled Bag")
    }

    @Test func newBagAndBagEditIdentityMirrorHasBagIdentity() {
        var newBag = NewBag()
        #expect(!newBag.isIdentifiable)
        newBag.roaster = "Sey"
        #expect(newBag.isIdentifiable)

        for field: WritableKeyPath<NewBag, String?> in [\.roaster, \.origin, \.region, \.producer, \.farm] {
            var candidate = NewBag()
            candidate[keyPath: field] = "   "
            #expect(!candidate.isIdentifiable)
            candidate[keyPath: field] = "Gedeb"
            #expect(candidate.isIdentifiable)
        }

        for field: WritableKeyPath<BagEdit, String> in [\.name, \.roaster, \.origin, \.region, \.producer, \.farm] {
            var edit = BagEdit()
            edit[keyPath: field] = "   "
            #expect(!edit.isIdentifiable)
            edit[keyPath: field] = "Kirinyaga"
            #expect(edit.isIdentifiable)
        }

        var tagEdit = BagEdit()
        tagEdit.processing = ["  "]
        #expect(!tagEdit.isIdentifiable)
        tagEdit.processing = ["Washed"]
        #expect(tagEdit.isIdentifiable)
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
        #expect(patch.values[.name] == nil)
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

    private func makeBag(
        name: String,
        roaster: String? = nil,
        origin: String? = nil,
        region: String? = nil,
        farm: String? = nil,
        producer: String? = nil,
        processing: [String] = [],
        varietals: [String] = []
    ) throws -> Bag {
        var object: [String: Any] = [
            "id": 99,
            "name": name,
            "state": "sealed",
            "caffeine": "regular",
            "amount_g": 250,
            "processing": processing.enumerated().map {
                ["id": $0 + 1, "name": $1, "family": NSNull()] as [String: Any]
            },
            "varietals": varietals.enumerated().map {
                ["id": $0 + 10, "name": $1, "family": NSNull()] as [String: Any]
            },
            "tasting_notes": [Any](),
        ]
        if let roaster { object["roaster"] = ["id": 1, "name": roaster] }
        if let origin { object["origin"] = ["id": 2, "name": origin] }
        if let region { object["region"] = region }
        if let farm { object["farm"] = farm }
        if let producer { object["producer"] = producer }
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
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
