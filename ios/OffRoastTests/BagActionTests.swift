import Foundation
import Testing

@testable import OffRoast

@Suite("Bag actions")
struct BagActionTests {
    @Test(arguments: [
        (BagState.sealed, [BagAction.open, .freeze, .finish, .delete]),
        (.open, [.finish, .freeze, .freezeDoses, .seal, .delete]),
        (.frozen, [.thaw, .delete]),
        (.empty, [.putBack, .seal, .delete]),
    ])
    func offersActionsForEachState(state: BagState, expected: [BagAction]) {
        #expect(BagAction.available(for: state) == expected)
    }

    @Test func frozenDosesOfferThawingThem() {
        #expect(BagAction.available(for: .open, dosesFrozen: true) == [.finish, .thawDoses, .delete])
    }

    @Test func deleteIsLastAndDestructive() {
        for state in BagState.allCases {
            let actions = BagAction.available(for: state)
            #expect(actions.last == .delete)
            #expect(actions.filter(\.isDestructive) == [.delete])
        }
    }

    @Test func everythingButDeleteCanBeUndone() {
        #expect(BagAction.allCases.filter { !$0.canUndo } == [.delete])
    }

    @Test func plainPatchSendsOnlyTheState() throws {
        #expect(try json(StatePatch(state: .open)) == ["state": "open"])
    }

    @Test func restoringPatchSendsDatesIncludingNulls() throws {
        let bag = try Self.bag(state: "open", openedOn: "2026-12-20", emptiedOn: nil)
        let object = try json(StatePatch(restoring: bag))
        #expect(object["state"] as? String == "open")
        #expect(object["opened_on"] as? String == "2026-12-20")
        #expect(object["emptied_on"] is NSNull)
    }

    private func json(_ patch: StatePatch) throws -> [String: AnyHashable] {
        try #require(JSONSerialization.jsonObject(with: APIClient.encoder.encode(patch)) as? [String: AnyHashable])
    }

    private static func bag(state: String, openedOn: String?, emptiedOn: String?) throws -> Bag {
        let object: [String: Any] = [
            "id": 7, "name": "Test", "state": state, "caffeine": "regular", "amount_g": 250,
            "processing": [], "varietals": [], "tasting_notes": [],
            "opened_on": openedOn ?? NSNull(), "emptied_on": emptiedOn ?? NSNull(),
        ]
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }

    @Test func trailingSwipesAreOnlyDeleteAndFreeze() {
        #expect(BagAction.trailingSwipes(BagAction.available(for: .open)) == [.delete, .freeze])
        #expect(BagAction.trailingSwipes(BagAction.available(for: .frozen)) == [.delete])
    }

    @Test func confirmationFollowsCoffeeNameSetting() throws {
        let object: [String: Any] = [
            "id": 7, "name": "Kamwangi AA", "state": "sealed", "caffeine": "regular", "amount_g": 250,
            "roaster": ["id": 1, "name": "Hydrangea"],
            "origin": ["id": 2, "name": "Kenya"],
            "processing": [["id": 3, "name": "Washed", "family": NSNull()]],
            "varietals": [["id": 4, "name": "SL28", "family": NSNull()]],
            "tasting_notes": [Any](),
        ]
        let bag = try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(BagAction.open.confirmation(for: bag, coffeeName: true) == "Opened Hydrangea Kamwangi AA")
        #expect(BagAction.open.confirmation(for: bag, coffeeName: false) == "Opened Hydrangea Washed Kenya SL28")
        #expect(BagAction.delete.confirmation(for: bag, coffeeName: false) == "Deleted Hydrangea Washed Kenya SL28")
    }
}
