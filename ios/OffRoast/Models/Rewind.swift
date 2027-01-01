import Foundation

/// The yearly Rewind, ported from `src/lib/rewind.ts`.
nonisolated enum Rewind {
    static let gramsPerCup = 15
    static let minHistoryDays = 30
    static let monthShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    static let monthFull = [
        "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
        "December",
    ]

    // MARK: When it's offered

    /// Hidden until the earliest roast date is more than 30 days ago.
    static func hasHistory(firstRoast: String?, today: String) -> Bool {
        guard let first = firstRoast.flatMap(dayNumber), let now = dayNumber(today) else { return false }
        return now - first > minHistoryDays
    }

    static func isSeason(_ today: String) -> Bool {
        guard let parts = dateParts(today) else { return false }
        return parts.month == 12 || (parts.month == 1 && parts.day <= 15)
    }

    static func year(for today: String) -> Int {
        guard let parts = dateParts(today) else { return Calendar(identifier: .gregorian).component(.year, from: .now) }
        return parts.month == 1 ? parts.year - 1 : parts.year
    }

    struct Offer: Equatable, Sendable {
        let title: String
        let year: Int
    }

    /// What the Stats page offers: this season's Rewind, or past years the rest of the time.
    static func offer(bags: [Bag], enabled: Bool, today: String) -> Offer? {
        let firstRoast = bags.compactMap(\.roastDate).min()
        guard enabled, hasHistory(firstRoast: firstRoast, today: today), let now = dateParts(today) else { return nil }
        if isSeason(today) {
            let year = year(for: today)
            return Offer(title: "\(year) Rewind", year: year)
        }
        let past = Set(bags.compactMap(bagYear)).filter { $0 < now.year }.sorted(by: >)
        guard let latest = past.first else { return nil }
        return Offer(title: past.count == 1 ? "\(latest) Rewind" : "Past rewinds", year: latest)
    }

    // MARK: Dates

    /// The roast date, else the day the bag was added.
    static func anchorDate(_ bag: Bag) -> String? {
        for value in [bag.roastDate, bag.createdAt] {
            if let value, dateParts(value) != nil { return String(value.prefix(10)) }
        }
        return nil
    }

    static func bagYear(_ bag: Bag) -> Int? {
        anchorDate(bag).flatMap(dateParts)?.year
    }

    static func dateParts(_ iso: String) -> (year: Int, month: Int, day: Int)? {
        let parts = iso.prefix(10).split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
            let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2])
        else { return nil }
        return (year, month, day)
    }

    /// Days since 1970, without time zones.
    static func dayNumber(_ iso: String) -> Int? {
        dateParts(iso).map { dayNumber(year: $0.year, month: $0.month, day: $0.day) }
    }

    private static func dayNumber(year: Int, month: Int, day: Int) -> Int {
        let y = month <= 2 ? year - 1 : year
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    static func dayOfYear(_ iso: String) -> Int {
        guard let parts = dateParts(iso), let day = dayNumber(iso) else { return 0 }
        return day - dayNumber(year: parts.year, month: 1, day: 1)
    }

    /// Where a date falls in its year, from 0 to 1.
    static func yearFraction(_ iso: String) -> Double {
        guard let parts = dateParts(iso) else { return 0 }
        let length = dayNumber(year: parts.year + 1, month: 1, day: 1) - dayNumber(year: parts.year, month: 1, day: 1)
        return Double(dayOfYear(iso)) / Double(length)
    }

    // MARK: Words

    static func grouped(_ value: Int) -> String {
        value.formatted(.number.locale(Locale(identifier: "en_US")))
    }

    static func plural(_ count: Int, _ one: String, _ many: String? = nil) -> String {
        "\(grouped(count)) \(count == 1 ? one : many ?? one + "s")"
    }

    static func grams(_ value: Int) -> String { "\(grouped(value))g" }

    static func weight(_ value: Int) -> String {
        guard value >= 1000 else { return grams(value) }
        let style = FloatingPointFormatStyle<Double>(locale: Locale(identifier: "en_US")).precision(
            .fractionLength(0...2))
        return "\((Double(value) / 1000).formatted(style))kg"
    }

    static func date(_ iso: String, withYear: Bool = true) -> String {
        guard let parts = dateParts(iso), (1...12).contains(parts.month) else { return iso }
        let day = "\(monthShort[parts.month - 1]) \(parts.day)"
        return withYear ? "\(day), \(parts.year)" : day
    }

    static func money(_ cents: Int, whole: Bool = false, currency code: String = Money.currency) -> String {
        Money.format(cents, whole: whole, currency: code)
    }

    /// Money to the nearest whole unit of the currency.
    static func dollars(_ cents: Int, currency code: String = Money.currency) -> String {
        let factor = Money.factor(code)
        return money(rounded(Double(cents) / Double(factor)) * factor, whole: true, currency: code)
    }

    /// Whole-unit difference above average, or nil when it rounds to zero.
    static func aboveAverage(_ cents: Double, currency code: String = Money.currency) -> String? {
        guard cents > 0 else { return nil }
        let factor = Money.factor(code)
        let units = rounded(cents / Double(factor))
        guard units > 0 else { return nil }
        return "\(money(units * factor, whole: true, currency: code)) above average"
    }

    /// `Math.round`, so halves go up as on the website.
    static func rounded(_ value: Double) -> Int { Int((value + 0.5).rounded(.down)) }

    private static func compareBase(_ a: String, _ b: String) -> ComparisonResult {
        a.compare(b, options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US"))
    }

    static func title(of bag: Bag, coffeeName: Bool) -> String {
        func trimmed(_ text: String?) -> String { text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
        let name = trimmed(bag.name)
        if coffeeName, !name.isEmpty { return name }
        let origin = trimmed(bag.origin?.name)
        let process = bag.processing.map { trimmed($0.name) }.filter { !$0.isEmpty }.joined(separator: ", ")
        let variety = bag.varietals.map { trimmed($0.name) }.filter { !$0.isEmpty }.joined(separator: ", ")
        let extra = [bag.region, bag.farm, bag.producer].map(trimmed).first { !$0.isEmpty } ?? ""
        if process.isEmpty, variety.isEmpty, !origin.isEmpty, !extra.isEmpty { return "\(origin), \(extra)" }
        let core = [process, origin, variety].filter { !$0.isEmpty }.joined(separator: " ")
        return [core, extra, trimmed(bag.roaster?.name), name].first { !$0.isEmpty } ?? "Untitled bag"
    }

    // MARK: Report

    struct Ranked: Identifiable, Equatable, Sendable {
        let id: Int
        let name: String
        var bags = 0
        var grams = 0
        var share = 0
        var family: NoteFamily? = nil
    }

    struct FamilyEntry: Identifiable, Equatable, Sendable {
        let family: NoteFamily
        let bags: Int
        var id: NoteFamily { family }
    }

    struct MonthItem: Identifiable, Equatable, Sendable {
        let bag: Bag
        let name: String
        let date: String
        var id: Int { bag.id }
    }

    struct Month: Identifiable, Equatable, Sendable {
        let month: Int
        var bags = 0
        var grams = 0
        var items: [MonthItem] = []
        var id: Int { month }
        var label: String { monthShort[month - 1] }
        var fullLabel: String { monthFull[month - 1] }
    }

    struct Season: Identifiable, Equatable, Sendable {
        let name: String
        let bags: Int
        let family: NoteFamily?
        var id: String { name }
    }

    struct Highlight: Equatable, Sendable {
        let bag: Bag
        let name: String
        let metric: String
        let detail: String
        var date: String? = nil
        var roaster: String? { bag.roaster?.name }
    }

    struct Persona: Equatable, Sendable {
        let title: String
        let summary: String
        let family: NoteFamily?
    }

    struct RoastDay: Equatable, Sendable {
        let date: String
        var bags: Int
        var grams: Int
    }

    struct Spread: Equatable, Sendable {
        let count: Int
        let median: Int
    }

    struct Report: Equatable, Sendable {
        let year: Int
        let currentYear: Int
        let availableYears: [Int]
        var totalBags = 0
        var totalGrams = 0
        var estimatedCups = 0
        var avgBagGrams = 0
        var uniqueRoasters = 0
        var uniqueOrigins = 0
        var uniqueTastingNotes = 0
        var months: [Month] = []
        var peakMonth: Month?
        var activeMonths = 0
        var avgBagsPerActiveMonth = 0.0
        var busiestRoastDay: RoastDay?
        var topRoasters: [Ranked] = []
        var oneOffRoasters = 0
        var roasterTrivia: [Ranked] = []
        var roasterStyle = ""
        var topOrigins: [Ranked] = []
        var topProcesses: [Ranked] = []
        var topVarietals: [Ranked] = []
        var flavorFamilies: [FamilyEntry] = []
        var seasons: [Season] = []
        var topNotes: [Ranked] = []
        var persona = Persona(title: "", summary: "", family: nil)
        var states: [BagState: Int] = [:]
        var lowCaf = 0
        var decaf = 0
        var regular = 0
        var topDecafMethod: String?
        var frozenBags = 0
        var freezeCycles = 0
        var daysFrozen = 0
        var avgDaysRested: Int?
        var restAtOpen: Spread?
        var daysToFinish: Spread?
        var firstBag: Highlight?
        var latestBag: Highlight?
        var heaviestBag: Highlight?
        var smallestBag: Highlight?
        var mostComplexBag: Highlight?
        var longestRestedBag: Highlight?
        var deepestFreezeBag: Highlight?
        var fastestFinishBag: Highlight?
    }

    static func report(bags allBags: [Bag], year: Int, currentYear: Int, coffeeName: Bool = true) -> Report {
        let years = Set(allBags.compactMap(bagYear)).union([currentYear]).sorted(by: >)
        var report = Report(year: year, currentYear: currentYear, availableYears: years)
        let bags = allBags.filter { bagYear($0) == year }.sorted { $0.id < $1.id }
        let count = bags.count
        report.totalBags = count
        report.totalGrams = bags.reduce(0) { $0 + $1.amountG }
        report.estimatedCups = rounded(Double(report.totalGrams) / Double(gramsPerCup))
        report.avgBagGrams = count > 0 ? rounded(Double(report.totalGrams) / Double(count)) : 0

        var months = (1...12).map { Month(month: $0) }
        for bag in bags {
            guard let anchor = anchorDate(bag), let month = dateParts(anchor)?.month, (1...12).contains(month) else {
                continue
            }
            months[month - 1].bags += 1
            months[month - 1].grams += bag.amountG
            months[month - 1].items.append(
                MonthItem(bag: bag, name: title(of: bag, coffeeName: coffeeName), date: anchor))
        }
        for index in months.indices {
            months[index].items.sort {
                $0.date == $1.date ? compareBase($0.name, $1.name) == .orderedAscending : $0.date < $1.date
            }
        }
        report.months = months
        report.activeMonths = months.count { $0.bags > 0 }
        report.avgBagsPerActiveMonth =
            report.activeMonths > 0 ? Double(rounded(Double(count) / Double(report.activeMonths) * 10)) / 10 : 0
        report.peakMonth =
            count > 0 ? months.min { ($1.bags, $1.grams, $0.month) < ($0.bags, $0.grams, $1.month) } : nil

        var roastDays: [String: RoastDay] = [:]
        for bag in bags {
            guard let roasted = bag.roastDate, dateParts(roasted) != nil else { continue }
            roastDays[roasted, default: RoastDay(date: roasted, bags: 0, grams: 0)].bags += 1
            roastDays[roasted]?.grams += bag.amountG
        }
        report.busiestRoastDay = roastDays.values.filter { $0.bags >= 2 }
            .min { ($1.bags, $1.grams, $0.date) < ($0.bags, $0.grams, $1.date) }

        let roasters = rankEntities(bags, \.roaster)
        report.uniqueRoasters = roasters.count
        report.topRoasters = Array(roasters.prefix(5))
        report.oneOffRoasters = roasters.count { $0.bags == 1 }
        let origins = rankEntities(bags, \.origin)
        report.uniqueOrigins = origins.count
        report.topOrigins = Array(origins.prefix(5))
        report.topProcesses = Array(rankTags(bags, \.processing).prefix(5))
        report.topVarietals = Array(rankTags(bags, \.varietals).prefix(5))
        report.roasterTrivia = trivia(report.topRoasters, year: year, totalBags: count)
        report.roasterStyle = roasterStyle(totalBags: count, unique: roasters.count, top: report.topRoasters.first)

        report.seasons = [
            ("Winter", [12, 1, 2]), ("Spring", [3, 4, 5]), ("Summer", [6, 7, 8]), ("Fall", [9, 10, 11]),
        ].map { name, seasonMonths in
            let inSeason = bags.filter { bag in
                anchorDate(bag).flatMap(dateParts).map { seasonMonths.contains($0.month) } ?? false
            }
            return Season(name: name, bags: inSeason.count, family: familyEntries(inSeason).first?.family)
        }

        let notes = rankTags(bags, \.tastingNotes)
        report.uniqueTastingNotes = notes.count
        report.topNotes = Array(notes.prefix(10))
        report.flavorFamilies = familyEntries(bags)

        var decafMethods: [String: Int] = [:]
        var rested: [Int] = []
        for bag in bags {
            report.states[bag.state, default: 0] += 1
            switch bag.caffeine {
            case .regular: report.regular += 1
            case .lowCaf: report.lowCaf += 1
            case .decaf: report.decaf += 1
            }
            if let method = bag.decafMethod, !method.isEmpty { decafMethods[method, default: 0] += 1 }
            if let freezes = bag.freezes, !freezes.isEmpty {
                report.frozenBags += 1
                report.freezeCycles += freezes.count
                report.daysFrozen += bag.daysFrozen ?? 0
            }
            // Rest on hand only means something for this year's Rewind.
            if year == currentYear, let days = bag.daysRested, days >= 0 { rested.append(days) }
        }
        report.topDecafMethod =
            decafMethods.min { a, b in
                a.value == b.value ? a.key.localizedCompare(b.key) == .orderedAscending : a.value > b.value
            }?.key
        report.avgDaysRested = rested.count >= 2 ? rounded(average(rested)) : nil

        addHighlights(to: &report, bags: bags, coffeeName: coffeeName)
        report.persona = persona(for: report)
        return report
    }

    private static func average(_ values: [Int]) -> Double {
        Double(values.reduce(0, +)) / Double(max(1, values.count))
    }

    private static func spread(_ values: [Int]) -> Spread? {
        guard values.count >= 2 else { return nil }
        let sorted = values.sorted()
        let mid = sorted.count / 2
        let median = sorted.count % 2 == 1 ? Double(sorted[mid]) : Double(sorted[mid - 1] + sorted[mid]) / 2
        return Spread(count: sorted.count, median: rounded(median))
    }

    private static func rankEntities(_ bags: [Bag], _ pick: KeyPath<Bag, NamedRef?>) -> [Ranked] {
        var order: [Int] = []
        var found: [Int: Ranked] = [:]
        for bag in bags {
            guard let item = bag[keyPath: pick] else { continue }
            if found[item.id] == nil {
                order.append(item.id)
                found[item.id] = Ranked(id: item.id, name: item.name)
            }
            found[item.id]?.bags += 1
            found[item.id]?.grams += bag.amountG
        }
        return order.compactMap { found[$0] }
            .map { entry in
                var entry = entry
                entry.share = rounded(Double(entry.bags) / Double(max(1, bags.count)) * 100)
                return entry
            }
            .sorted { a, b in
                (a.bags, a.grams) == (b.bags, b.grams)
                    ? compareBase(a.name, b.name) == .orderedAscending : (a.bags, a.grams) > (b.bags, b.grams)
            }
    }

    private static func rankTags(_ bags: [Bag], _ pick: KeyPath<Bag, [Tag]>) -> [Ranked] {
        var order: [Int] = []
        var found: [Int: Ranked] = [:]
        for bag in bags {
            for tag in bag[keyPath: pick] {
                if found[tag.id] == nil {
                    order.append(tag.id)
                    found[tag.id] = Ranked(id: tag.id, name: tag.name, family: tag.family.flatMap(NoteFamily.init))
                }
                found[tag.id]?.bags += 1
            }
        }
        return order.compactMap { found[$0] }
            .sorted { $0.bags == $1.bags ? compareBase($0.name, $1.name) == .orderedAscending : $0.bags > $1.bags }
    }

    private static func familyEntries(_ bags: [Bag]) -> [FamilyEntry] {
        var found: [NoteFamily: Set<Int>] = [:]
        for bag in bags {
            for family in bag.tastingNotes.compactMap({ $0.family.flatMap(NoteFamily.init) }) {
                found[family, default: []].insert(bag.id)
            }
        }
        return found.map { FamilyEntry(family: $0.key, bags: $0.value.count) }
            .sorted {
                $0.bags == $1.bags
                    ? $0.family.label.localizedCompare($1.family.label) == .orderedAscending : $0.bags > $1.bags
            }
    }

    /// A seeded shuffle, so the top roaster isn't always the first choice.
    private static func trivia(_ top: [Ranked], year: Int, totalBags: Int) -> [Ranked] {
        guard top.count >= 3, top[0].bags > top[1].bags else { return [] }
        var candidates = Array(top.prefix(4))
        var seed = year * 31 + totalBags * 17 + candidates.count
        for index in stride(from: candidates.count - 1, to: 0, by: -1) {
            // In doubles, to lose the same precision JavaScript does.
            let next = Double(seed) * 1_103_515_245 + 12_345
            seed = Int(next.truncatingRemainder(dividingBy: 4_294_967_296)) & 0x7fff_ffff
            candidates.swapAt(index, seed % (index + 1))
        }
        return candidates
    }

    private static func roasterStyle(totalBags: Int, unique: Int, top: Ranked?) -> String {
        guard let top, totalBags > 0 else { return "No roasters logged" }
        if totalBags >= 4, top.share >= 35 { return "Loyal regular" }
        if totalBags >= 5, Double(unique) / Double(totalBags) >= 0.65 { return "Restless explorer" }
        return "Curated rotation"
    }

    private static func persona(for report: Report) -> Persona {
        let dominant = report.flavorFamilies.first
        let total = report.totalBags
        if total == 0 {
            return Persona(
                title: "Fresh Ledger", summary: "No bags logged for this year yet. Add one to start your Rewind.",
                family: nil)
        }
        let decafShare = Double(report.decaf + report.lowCaf) / Double(total)
        if decafShare >= 0.3, total >= 4 {
            return Persona(
                title: "The All-Hours Brewer",
                summary:
                    "\(rounded(decafShare * 100))% of your bags were decaf or low-caf, so any hour was coffee hour.",
                family: dominant?.family)
        }
        if let dominant {
            let family = dominant.family
            let label = family.label
            let bags = plural(dominant.bags, "bag")
            switch family {
            case .pink, .green:
                let washed =
                    report.topProcesses.first?.name.lowercased().contains("washed") == true
                    ? " with washed lots at the top" : ""
                let cups = family == .green ? "light, herbal or tea-like" : "light, tea-like"
                return Persona(
                    title: "The Clarity Purist",
                    summary: "\(label) notes led \(bags)\(washed). You went for \(cups) cups.", family: family)
            case .yellow, .stone, .tropical, .greenFruit:
                return Persona(
                    title: "The Bright-Cup Chaser",
                    summary: "\(label) notes anchored your year across \(bags) of bright, sweet coffee.", family: family
                )
            case .red, .purple:
                return Persona(
                    title: "The Fruit-Forward Hunter",
                    summary: "\(label) notes showed up in \(bags), most of them juicy and loud.", family: family)
            case .sweet, .brown:
                return Persona(
                    title: "The Comfort Dialer",
                    summary: "\(label) notes led \(bags): syrupy coffees you could drink every day.", family: family)
            }
        }
        if total >= 5, Double(report.uniqueRoasters) / Double(total) >= 0.65 {
            return Persona(
                title: "The Roaster Nomad",
                summary:
                    "\(plural(report.uniqueRoasters, "roaster")) across \(plural(total, "bag")). You rarely bought from the same roaster twice.",
                family: nil)
        }
        return Persona(
            title: "The Steady Rotation", summary: "\(plural(total, "bag")) logged at a steady pace.", family: nil)
    }

    private static func addHighlights(to report: inout Report, bags: [Bag], coffeeName: Bool) {
        func highlight(_ bag: Bag, _ metric: String, _ detail: String, date: String? = nil) -> Highlight {
            Highlight(
                bag: bag, name: title(of: bag, coffeeName: coffeeName), metric: metric, detail: detail, date: date)
        }
        let currentYear = report.year == report.currentYear

        let byDate = bags.compactMap { bag in anchorDate(bag).map { (bag: bag, date: $0) } }
            .sorted { ($0.date, $0.bag.id) < ($1.date, $1.bag.id) }
        func dated(_ entry: (bag: Bag, date: String)) -> Highlight {
            highlight(entry.bag, date(entry.date), "Day \(dayOfYear(entry.date) + 1) of the year", date: entry.date)
        }
        report.firstBag = byDate.first.map(dated)
        report.latestBag = byDate.count > 1 ? byDate.last.map(dated) : nil

        let byWeight = bags.sorted { ($1.amountG, $0.id) < ($0.amountG, $1.id) }
        let averageGrams = bags.count > 1 ? average(bags.map(\.amountG)) : nil
        func versusAverage(_ value: Int, _ word: String) -> String {
            guard let averageGrams else { return "" }
            let difference = rounded(abs(Double(value) - averageGrams))
            return difference > 0 ? "\(grams(difference)) \(word) average" : ""
        }
        report.heaviestBag = byWeight.first.map { highlight($0, grams($0.amountG), versusAverage($0.amountG, "above")) }
        // Only a real outlier counts as a micro-lot.
        if byWeight.count > 1, let smallest = byWeight.last,
            Double(smallest.amountG) < Double(byWeight[byWeight.count / 2].amountG) * 0.75
        {
            report.smallestBag = highlight(smallest, grams(smallest.amountG), versusAverage(smallest.amountG, "below"))
        }

        let noted = bags.filter { !$0.tastingNotes.isEmpty }
        let averageNotes = noted.isEmpty ? 0 : average(noted.map(\.tastingNotes.count))
        if let top = noted.min(by: { ($1.tastingNotes.count, $0.id) < ($0.tastingNotes.count, $1.id) }),
            Double(top.tastingNotes.count) >= max(3, averageNotes + 2)
        {
            report.mostComplexBag = highlight(
                top, plural(top.tastingNotes.count, "note"), top.tastingNotes.map(\.name).joined(separator: ", "))
        }

        // Bags not opened yet count their rest so far, but only in this year's Rewind.
        let patient: [(bag: Bag, days: Int)] = bags.compactMap { bag in
            let days = bag.restAtOpen ?? (currentYear && bag.state != .empty ? bag.daysRested : nil)
            guard let days, days > 0 else { return nil }
            return (bag, days)
        }
        if let longest = patient.min(by: { ($1.days, $0.bag.id) < ($0.days, $1.bag.id) }) {
            let above = patient.count > 1 ? rounded(Double(longest.days) - average(patient.map(\.days))) : 0
            report.longestRestedBag = highlight(
                longest.bag, plural(longest.days, "day"), above > 0 ? "\(plural(above, "day")) above average" : "")
        }

        let frozen = bags.filter { ($0.daysFrozen ?? 0) > 0 }
        if let deepest = frozen.min(by: { a, b in
            (b.daysFrozen ?? 0, b.freezes?.count ?? 0, a.id) < (a.daysFrozen ?? 0, a.freezes?.count ?? 0, b.id)
        }) {
            let days = deepest.daysFrozen ?? 0
            let cycles = deepest.freezes?.count ?? 0
            let above = frozen.count > 1 ? rounded(Double(days) - average(frozen.map { $0.daysFrozen ?? 0 })) : 0
            let detail =
                cycles > 1
                ? "Frozen across \(plural(cycles, "cycle"))" : above > 0 ? "\(plural(above, "day")) above average" : ""
            report.deepestFreezeBag = highlight(deepest, plural(days, "day"), detail)
        }

        report.restAtOpen = spread(bags.compactMap(\.restAtOpen).filter { $0 >= 0 })
        let finished = bags.filter { $0.openedOn != nil && $0.emptiedOn != nil && ($0.daysOpen ?? 0) > 0 }
        let openDays = finished.map { $0.daysOpen ?? 0 }
        report.daysToFinish = spread(openDays)
        if finished.count >= 2,
            let fastest = finished.min(by: { ($0.daysOpen ?? 0, $0.id) < ($1.daysOpen ?? 0, $1.id) })
        {
            let days = fastest.daysOpen ?? 0
            // The website compares against the rounded average.
            let faster = rounded(average(openDays)) - days
            report.fastestFinishBag = highlight(
                fastest, plural(days, "day"), faster > 0 ? "\(plural(faster, "day")) faster than average" : "")
        }
    }
}

nonisolated extension NoteFamily {
    /// Sentence-case label used for Rewind sorting, cards and narrative copy.
    var label: String {
        switch self {
        case .pink: "Floral"
        case .red: "Red fruit"
        case .yellow: "Citrus"
        case .stone: "Stone fruit"
        case .tropical: "Tropical fruit"
        case .greenFruit: "Green fruit"
        case .green: "Tea & herbal"
        case .purple: "Dark fruit"
        case .brown: "Cocoa & spice"
        case .sweet: "Sugar"
        }
    }
}
