import Foundation
import Testing
@testable import OffRoast

@Suite("Bag decoding and status")
struct BagTests {
    private func fixture() throws -> Bag {
        let url = try #require(Bundle(for: BundleToken.self).url(forResource: "bag", withExtension: "json"))
        return try APIClient.decoder.decode(Bag.self, from: Data(contentsOf: url))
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
        var object = try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(fixture())) as? [String: Any])
        object["brand_new_field"] = ["nested": true]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(bag.id == 1)
    }

    @Test(arguments: [
        (BagState.open, 0, "Opened today"),
        (.open, 1, "Opened 1 day ago"),
        (.open, 9, "Opened 9 days ago"),
        (.sealed, 0, "Roasted today"),
        (.sealed, 15, "15 days rested"),
        (.frozen, 3, "3 days in the freezer"),
    ])
    func summarizesStatus(state: BagState, days: Int, expected: String) throws {
        let bag = try fixture().with(state: state, days: days)
        #expect(BagStatus.summary(for: bag) == expected)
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
        let json = try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(edit.newBag(state: .sealed))) as? [String: Any])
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

    @Test func localDateUsesTheGivenTimeZone() throws {
        let instant = try #require(ISO8601DateFormatter().date(from: "2026-12-28T03:00:00Z"))
        #expect(LocalDate.string(from: instant, timeZone: try #require(TimeZone(identifier: "America/New_York"))) == "2026-12-27")
        #expect(LocalDate.string(from: instant, timeZone: .gmt) == "2026-12-28")
    }
}

private final class BundleToken {}

private extension Bag {
    func with(name: String? = nil, state: BagState? = nil, days: Int? = nil) throws -> Bag {
        var object = try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(self)) as? [String: Any])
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
