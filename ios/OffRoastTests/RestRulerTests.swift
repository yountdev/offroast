import Foundation
import Testing

@testable import OffRoast

@Suite("Rest ruler lines, fractions and sources")
struct RestRulerTests {
    @Test func noRulerForFinishedBag() throws {
        #expect(RestRuler(bag: try bag("empty", rest: rest("ready", daysToNext: 4))) == nil)
    }

    @Test func noRulerWithoutRestOrDays() throws {
        #expect(RestRuler(bag: try bag("sealed", rest: nil)) == nil)
        #expect(RestRuler(bag: try bag("sealed", days: nil, rest: rest("ready", daysToNext: 4))) == nil)
    }

    @Test(arguments: [
        ("resting", 14, "Ready in about 2 weeks"),
        ("resting", 5, "Ready in 5 days"),
        ("ready", 21, "Ready, peak in about 3 weeks"),
        ("ready", 3, "Ready, peak in 3 days"),
        ("peak", nil, "In peak window"),
        ("fading", nil, "Past peak, drink soon"),
    ])
    func sealedStageLine(stage: String, daysToNext: Int?, expected: String) throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 12, rest: rest(stage, daysToNext: daysToNext))))
        #expect(ruler.line == expected)
    }

    @Test func lateInPeakWhenPeakEndsWithinAWeek() throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 16, rest: rest("peak", daysToNext: 5))))
        #expect(ruler.line == "In peak, 5 days left")
        #expect(ruler.urgency == .peak)
        #expect(!ruler.isPaused)
    }

    @Test func fadingBagIsFadingWithUrgency() throws {
        let ruler = try #require(RestRuler(bag: try bag("open", days: 30, rest: rest("fading"))))
        #expect(ruler.isFading)
        #expect(ruler.urgency == .fading)
        #expect(ruler.isUrgent)
    }

    @Test func peakWithTwoWeeksLeftHasNoUrgency() throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 12, rest: rest("peak"))))
        #expect(ruler.urgency == nil)
        #expect(!ruler.isUrgent)
        #expect(!ruler.isFading)
    }

    @Test func frozenBagIsPausedWithFrozenLine() throws {
        let ruler = try #require(RestRuler(bag: try bag("frozen", days: 12, rest: rest("peak", daysToNext: 9))))
        #expect(ruler.line == "Frozen, in peak")
        #expect(ruler.isPaused)
        #expect(ruler.urgency == nil)
        #expect(ruler.label.hasSuffix("Paused at 12 days in the freezer."))
    }

    @Test func openBagWithFrozenDosesIsPausedAndNonUrgent() throws {
        let activeDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": NSNull(), "mode": "doses"]
        ]
        let fadingBag = try bag("open", days: 30, rest: rest("fading"), freezes: activeDoses)
        let fadingRuler = try #require(RestRuler(bag: fadingBag))
        #expect(fadingRuler.line == "Doses frozen")
        #expect(fadingRuler.urgency == nil)
        #expect(!fadingRuler.isUrgent)
        #expect(fadingRuler.isPaused)
        #expect(fadingRuler.label.hasSuffix("Paused at 30 days in the freezer."))
        #expect(BagStatus.listLine(for: fadingBag) == nil)

        let latePeakBag = try bag("open", days: 16, rest: rest("peak", daysToNext: 5), freezes: activeDoses)
        let peakRuler = try #require(RestRuler(bag: latePeakBag))
        #expect(peakRuler.line == "Doses frozen")
        #expect(peakRuler.urgency == nil)
        #expect(!peakRuler.isUrgent)
        #expect(peakRuler.isPaused)
        #expect(peakRuler.label.hasSuffix("Paused at 16 days in the freezer."))
        #expect(BagStatus.listLine(for: latePeakBag) == nil)
    }

    @Test func openBagResumesUrgencyAfterDosesThaw() throws {
        let thawedDoses: [[String: Any]] = [
            ["id": 1, "started_on": "2026-12-01", "ended_on": "2026-12-07", "mode": "doses"]
        ]
        let fadingBag = try bag("open", days: 30, rest: rest("fading"), freezes: thawedDoses)
        let fadingRuler = try #require(RestRuler(bag: fadingBag))
        #expect(fadingRuler.line == "Past peak, drink soon")
        #expect(fadingRuler.urgency == .fading)
        #expect(fadingRuler.isUrgent)
        #expect(!fadingRuler.isPaused)
        #expect(fadingRuler.label.hasSuffix("Rested 30 days."))
        #expect(BagStatus.listLine(for: fadingBag) == "Past peak")

        let latePeakBag = try bag("open", days: 16, rest: rest("peak", daysToNext: 5), freezes: thawedDoses)
        let peakRuler = try #require(RestRuler(bag: latePeakBag))
        #expect(peakRuler.line == "In peak, 5 days left")
        #expect(peakRuler.urgency == .peak)
        #expect(peakRuler.isUrgent)
        #expect(!peakRuler.isPaused)
        #expect(BagStatus.listLine(for: latePeakBag) == "Late in peak")
    }

    @Test func labelDescribesWindowAndProgress() throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 2, rest: rest("resting", daysToNext: 5))))
        #expect(ruler.label == "Ready from day 7, peak days 10 to 20. Rested 2 days.")
    }

    @Test func fractionsForKnownWindow() throws {
        // Window 7/10/20 with 12 days rested: fading tail 14, so the scale is 34.
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 12, rest: rest("peak"))))
        #expect(ruler.scale == 34)
        #expect(ruler.readyStart == 7.0 / 34.0)
        #expect(ruler.peakStart == 10.0 / 34.0)
        #expect(ruler.peakEnd == 21.0 / 34.0)
        #expect(ruler.now == 12.0 / 34.0)
    }

    @Test func fractionsClampToOneWhenPastScale() throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 60, rest: rest("fading"))))
        #expect(ruler.scale == 60)
        #expect(ruler.now == 1)
        #expect(ruler.peakEnd == 21.0 / 60.0)
    }

    @Test func listLineFlagsOpenBagsLateInPeak() throws {
        let past = try bag("open", days: 30, rest: rest("fading"))
        #expect(BagStatus.listLine(for: past) == "Past peak")
        let late = try bag("open", days: 16, rest: rest("peak", daysToNext: 5))
        #expect(BagStatus.listLine(for: late) == "Late in peak")
        let dated = try bag("open", days: 30, rest: rest("fading"), daysOpen: 3)
        #expect(BagStatus.listLine(for: dated) == "Past peak")
        let fine = try bag("open", days: 12, rest: rest("peak", daysToNext: 9))
        #expect(BagStatus.listLine(for: fine) == nil)
    }

    @Test func sourceForBagWindow() throws {
        let ruler = try #require(RestRuler(bag: try bag("sealed", days: 12, rest: rest("peak", source: "bag"))))
        #expect(ruler.source == "From this bag’s 7-day rest")
    }

    @Test func sourceForRoasterWithRestDays() throws {
        let ruler = try #require(
            RestRuler(bag: try bag("sealed", days: 12, rest: rest("peak", source: "roaster"), roasterRestDays: 14)))
        #expect(ruler.source == "From Sey’s 14-day rest")
    }

    @Test func sourceForRoasterWithoutRestDays() throws {
        let ruler = try #require(
            RestRuler(bag: try bag("sealed", days: 12, rest: rest("peak", source: "roaster"), roasterRestDays: nil)))
        #expect(ruler.source == "From Sey’s minimum rest")
    }

    @Test func sourceForRoasterNameEndingInS() throws {
        let ruler = try #require(
            RestRuler(
                bag: try bag(
                    "sealed", days: 12, rest: rest("peak", source: "roaster"), roasterName: "Olympus",
                    roasterRestDays: nil)))
        #expect(ruler.source == "From Olympus’ minimum rest")
    }

    @Test func sourceForLevelWindowWithAndWithoutLevel() throws {
        let shown = try #require(
            RestRuler(
                bag: try bag(
                    "sealed", days: 12, rest: rest("peak", source: "level"), roasterRestDays: nil,
                    roastLevel: "medium_light")))
        #expect(shown.source == "From the medium-light window")
        let hidden = try #require(
            RestRuler(
                bag: try bag(
                    "sealed", days: 12, rest: rest("peak", source: "level"), roasterRestDays: nil,
                    roastLevel: "medium_light"), showLevel: false))
        #expect(hidden.source == "From your rest window settings")
    }

    @Test func sourceNotesAgtronAndDecafAdjustments() throws {
        let ruler = try #require(
            RestRuler(
                bag: try bag(
                    "sealed", days: 12,
                    rest: rest("peak", source: "level", agtron: 72, decaf: true),
                    roasterRestDays: nil, roastLevel: "medium"
                )))
        #expect(ruler.source == "From the medium window, adjusted for Agtron 72, shortened for decaf")
    }

    @Test func missingRoastLevelGuidanceShowsOnlyForRestedNonEmptyBagsWithoutLevelWhenEnabled() throws {
        let expected = String(localized: "Add a roast level in Edit to show a rest window.")
        for state in ["sealed", "open", "frozen"] {
            let unrated = try bag(state, days: 12, rest: nil, roastLevel: nil)
            #expect(RestRuler.missingRoastLevelGuidance(for: unrated, restWindowsEnabled: true) == expected)
            #expect(RestRuler.missingRoastLevelGuidance(for: unrated, restWindowsEnabled: false) == nil)
        }

        let finished = try bag("empty", days: 12, rest: nil, roastLevel: nil)
        #expect(RestRuler.missingRoastLevelGuidance(for: finished, restWindowsEnabled: true) == nil)

        let undated = try bag("sealed", days: nil, rest: nil, roastLevel: nil)
        #expect(RestRuler.missingRoastLevelGuidance(for: undated, restWindowsEnabled: true) == nil)

        let leveled = try bag("sealed", days: 12, rest: nil, roastLevel: "light")
        #expect(RestRuler.missingRoastLevelGuidance(for: leveled, restWindowsEnabled: true) == nil)
    }

    private func rest(
        _ stage: String,
        daysToNext: Int? = nil,
        source: String? = nil,
        agtron: Int? = nil,
        decaf: Bool? = nil
    ) -> [String: Any] {
        var window: [String: Any] = ["ready": 7, "peak_start": 10, "peak_end": 20]
        if let source { window["source"] = source }
        var status: [String: Any] = ["stage": stage, "window": window]
        if let daysToNext { status["days_to_next"] = daysToNext }
        if let agtron { status["agtron_adjustment"] = agtron }
        if let decaf { status["decaf_adjustment"] = decaf }
        return status
    }

    private func bag(
        _ state: String,
        days: Int? = 12,
        rest: [String: Any]?,
        daysOpen: Int? = nil,
        roasterName: String = "Sey",
        roasterRestDays: Int? = 14,
        roastLevel: String? = nil,
        freezes: [[String: Any]] = []
    ) throws -> Bag {
        let url = try #require(Bundle(for: RestRulerTestsBundle.self).url(forResource: "bag", withExtension: "json"))
        var object = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        object["state"] = state
        object["days_open"] = daysOpen
        if let days {
            object["days_rested"] = days
        } else {
            object["days_rested"] = NSNull()
        }
        object["rest"] = rest
        object["roaster"] = ["id": 1, "name": roasterName]
        object["roaster_rest_days"] = roasterRestDays.map { $0 as Any } ?? NSNull()
        object["roast_level"] = roastLevel.map { $0 as Any } ?? NSNull()
        object["freezes"] = freezes
        return try APIClient.decoder.decode(Bag.self, from: JSONSerialization.data(withJSONObject: object))
    }
}

private final class RestRulerTestsBundle {}
