import Foundation
import Testing

@testable import OffRoast

@Suite("Rest windows validation")
struct RestWindowsValidationTests {
    @Test func acceptsValidDefaultWindowsAndDecaf() {
        let result = RestWindowsValidation.validate(
            windows: Self.validWindows(),
            decaf: RestConfig.Decaf(start: 30)
        )
        #expect(result.isValid)
        #expect(result.levelErrors.isEmpty)
        #expect(result.decafError == nil)
        #expect(result.firstError == nil)
    }

    @Test func acceptsBoundaryDayValuesAndEqualOrdering() {
        var windows = Self.validWindows()
        windows[RoastLevel.ultralight.rawValue] = RestConfig.Window(ready: 0, peakStart: 0, peakEnd: 0)
        windows[RoastLevel.dark.rawValue] = RestConfig.Window(ready: 730, peakStart: 730, peakEnd: 730)

        let zeroDecaf = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 0))
        #expect(zeroDecaf.isValid)

        let maxDecaf = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 90))
        #expect(maxDecaf.isValid)
    }

    @Test(arguments: [-1, 731])
    func rejectsReadyOutsideBounds(value: Int) {
        var windows = Self.validWindows()
        windows[RoastLevel.light.rawValue] = RestConfig.Window(ready: value, peakStart: 14, peakEnd: 35)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 20))
        #expect(!result.isValid)
        #expect(result.error(for: .light) != nil)
        #expect(result.firstError == result.error(for: .light))
    }

    @Test(arguments: [-1, 731])
    func rejectsPeakStartOutsideBounds(value: Int) {
        var windows = Self.validWindows()
        windows[RoastLevel.medium.rawValue] = RestConfig.Window(ready: 7, peakStart: value, peakEnd: 28)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 20))
        #expect(!result.isValid)
        #expect(result.error(for: .medium) != nil)
    }

    @Test(arguments: [-1, 731])
    func rejectsPeakEndOutsideBounds(value: Int) {
        var windows = Self.validWindows()
        windows[RoastLevel.dark.rawValue] = RestConfig.Window(ready: 3, peakStart: 5, peakEnd: value)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 20))
        #expect(!result.isValid)
        #expect(result.error(for: .dark) != nil)
    }

    @Test func rejectsPeakStartBeforeReady() {
        var windows = Self.validWindows()
        windows[RoastLevel.extralight.rawValue] = RestConfig.Window(ready: 15, peakStart: 14, peakEnd: 30)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 0))
        #expect(!result.isValid)
        #expect(result.error(for: .extralight)?.contains("15") == true)
    }

    @Test func rejectsPeakEndBeforePeakStart() {
        var windows = Self.validWindows()
        windows[RoastLevel.mediumLight.rawValue] = RestConfig.Window(ready: 7, peakStart: 14, peakEnd: 13)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 0))
        #expect(!result.isValid)
        #expect(result.error(for: .mediumLight)?.contains("14") == true)
    }

    @Test(arguments: [-1, 91])
    func rejectsDecafOutsideBounds(value: Int) {
        let result = RestWindowsValidation.validate(
            windows: Self.validWindows(),
            decaf: RestConfig.Decaf(start: value)
        )
        #expect(!result.isValid)
        #expect(result.levelErrors.isEmpty)
        #expect(result.decafError != nil)
        #expect(result.firstError == result.decafError)
    }

    @Test func rejectsMissingRoastLevel() {
        var windows = Self.validWindows()
        windows.removeValue(forKey: RoastLevel.mediumDark.rawValue)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 10))
        #expect(!result.isValid)
        #expect(result.error(for: .mediumDark) != nil)
    }

    @Test func reportsErrorsIndependentlyAcrossSections() {
        var windows = Self.validWindows()
        windows[RoastLevel.ultralight.rawValue] = RestConfig.Window(ready: 20, peakStart: 10, peakEnd: 30)
        windows[RoastLevel.dark.rawValue] = RestConfig.Window(ready: 5, peakStart: 10, peakEnd: 8)

        let result = RestWindowsValidation.validate(windows: windows, decaf: RestConfig.Decaf(start: 100))
        #expect(!result.isValid)
        #expect(result.error(for: .ultralight) != nil)
        #expect(result.error(for: .dark) != nil)
        #expect(result.error(for: .light) == nil)
        #expect(result.decafError != nil)
        #expect(result.firstError == result.error(for: .ultralight))
    }

    private static func validWindows() -> [String: RestConfig.Window] {
        Dictionary(
            uniqueKeysWithValues: RoastLevel.allCases.map { level in
                (level.rawValue, RestConfig.Window(ready: 7, peakStart: 14, peakEnd: 35))
            }
        )
    }
}
