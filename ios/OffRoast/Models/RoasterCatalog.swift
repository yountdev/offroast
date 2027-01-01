import Foundation

/// The rests roasters publish themselves, ported from `src/shared/roaster-catalog.ts`.
nonisolated struct PublishedRest: Sendable {
    let name: String
    var aliases: [String] = []
    let days: Int
    /// The roaster's own wording, shortened.
    let stated: String
    let url: String

    static let all: [PublishedRest] = [
        .init(name: "Sey", days: 14, stated: "at least 14 days", url: "https://www.seycoffee.com/pages/faq"),
        .init(
            name: "H&S", aliases: ["H and S"], days: 40, stated: "30 to 60+ days, set per coffee",
            url: "https://hscoffeeroasters.com/products/labwork"),
        .init(
            name: "Flower Child", days: 14, stated: "2 to 10+ weeks, peak 3 to 8 weeks",
            url: "https://flowerchildcoffee.com/blogs/brewing-tips-guides-extrapolation/brew-guides"),
        .init(
            name: "Hydrangea", days: 21, stated: "2 to 3 weeks, most peak in weeks 4 to 6",
            url: "https://hydrangea.coffee/pages/faq"),
        .init(
            name: "September", days: 45, stated: "45+ days for its XL roasts",
            url: "https://uselesscoffeeblog.com/ultra-light-roast-coffee-explained/"),
        .init(
            name: "Prodigal", days: 21, stated: "3 to 4 weeks",
            url: "https://getprodigal.com/pages/shipping-information"),
        .init(
            name: "DAK", days: 14, stated: "at least 14 days",
            url: "https://www.dakcoffeeroasters.com/frequently-asked/"),
        .init(
            name: "Subtext", days: 14, stated: "2 to 3 weeks, good to 8 weeks",
            url: "https://www.subtext.coffee/collections/rested-coffee"),
        .init(
            name: "April", days: 14, stated: "at least 14 days", url: "https://www.aprilcoffeeroasters.com/pages/faq"),
        .init(name: "Manhattan", days: 14, stated: "2 to 3 weeks", url: "https://manhattancoffeeroasters.com/faqs/"),
    ]

    static func find(_ roaster: String) -> PublishedRest? {
        let wanted = key(roaster)
        return all.first { ([$0.name] + $0.aliases).contains { key($0) == wanted } }
    }

    private static func key(_ name: String) -> String {
        name.lowercased()
            .replacing(/[’‘]/, with: "'")
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .replacing(
                /\s(coffee roasters|coffee roastery|coffee roasting|craft roasting|roasters|roastery|coffee co\.?|coffee)$/,
                with: "")
    }
}
