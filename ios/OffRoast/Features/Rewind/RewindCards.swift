import SwiftUI

/// One chapter of the deck, with the website's words.
struct RewindCard: View {
    let slide: RewindSlide
    let report: Rewind.Report
    let spend: Rewind.Spend?
    let showsAll: Bool
    @Binding var guess: Int?
    var spendError: String?
    var isLoadingSpend = false
    var onRetrySpend: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            switch slide {
            case .cover: CoverCard(report: report)
            case .rhythm: RhythmCard(report: report)
            case .roasters: RoastersCard(report: report, showsAll: showsAll, guess: $guess)
            case .passport: PassportCard(report: report)
            case .flavors: FlavorsCard(report: report)
            case .vault: VaultCard(report: report)
            case .spend:
                if let spend {
                    SpendCard(report: report, spend: spend)
                } else if let spendError {
                    SpendErrorCard(
                        year: report.year,
                        message: spendError,
                        isLoading: isLoadingSpend,
                        onRetry: { onRetrySpend?() }
                    )
                }
            case .superlatives: HighlightsCard(report: report)
            case .keepsake: KeepsakeCard(report: report, spend: spend)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        // The cover is the one inverted surface (DESIGN.md).
        .foregroundStyle(slide == .cover ? Color(uiColor: .systemBackground) : Color.primary)
        .background(slide == .cover ? Color.primary : Color.surface, in: .rect(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(slide == .cover ? Color.clear : Color.hairline) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(slide.label)
    }
}

// MARK: Motion

/// The website's entrances: bars grow from their start and the cover's figures rise in turn. They replay each visit.
private struct RewindEntrance: ViewModifier {
    enum Kind { case growRight, growUp, rise }

    let kind: Kind
    var delay = 0.0

    @Environment(\.isRewindOnScreen) private var isOnScreen
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isShown = false

    func body(content: Content) -> some View {
        let done = isShown || reduceMotion
        content
            .scaleEffect(x: kind == .growRight && !done ? 0.001 : 1, anchor: .leading)
            .scaleEffect(y: kind == .growUp && !done ? 0.001 : 1, anchor: .bottom)
            .opacity(kind == .rise && !done ? 0 : 1)
            .offset(y: kind == .rise && !done ? 10 : 0)
            // It only resets once the card is out of sight, so nothing you can see ever blanks.
            .onChange(of: isOnScreen, initial: true) {
                if isOnScreen {
                    withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 0.55).delay(delay)) { isShown = true }
                } else {
                    isShown = false
                }
            }
    }
}

extension View {
    fileprivate func rewindEntrance(_ kind: RewindEntrance.Kind, delay: Double = 0) -> some View {
        modifier(RewindEntrance(kind: kind, delay: delay))
    }
}

// MARK: Shared pieces

struct RewindHeading: View {
    let title: String
    var subtitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .brandFont(.title2, weight: .bold)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .brandFont(.callout)
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }
}

struct RewindSubhead: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .brandFont(.subheadline, weight: .semibold)
            .foregroundStyle(Color.inkMuted)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A labeled figure with a note under it.
struct RewindFigure: View {
    let label: String
    let value: String
    var note: String?
    var style: Font.TextStyle = .title3

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
            Text(value)
                .brandFont(style, weight: .bold, monospacedDigits: true)
            if let note, !note.isEmpty {
                Text(note)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Two columns, or one at accessibility text sizes.
struct RewindGrid<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder let content: Content

    var body: some View {
        LazyVGrid(
            columns: Array(
                repeating: GridItem(.flexible(), spacing: 16, alignment: .topLeading),
                count: typeSize.isAccessibilitySize ? 1 : 2),
            alignment: .leading, spacing: 18
        ) {
            content
        }
    }
}

struct FamilyChip: View {
    let family: NoteFamily?
    let text: String
    var count: Int?

    private var tone: Tone? {
        family.flatMap { Tag(id: 0, name: "", family: $0.rawValue).tone }
    }

    var body: some View {
        HStack(spacing: 6) {
            Text(text)
            if let count {
                Text(count, format: .number)
            }
        }
        .brandFont(.subheadline)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .foregroundStyle(tone?.foreground ?? Color.primary)
        .background(tone?.background ?? Color.hairline.opacity(0.6), in: .rect(cornerRadius: 4))
        .accessibilityElement(children: .combine)
    }
}

/// A bar filled in proportion to the longest in its group.
private struct ProportionBar<S: ShapeStyle>: View {
    let fraction: Double
    let style: S

    var body: some View {
        GeometryReader { proxy in
            Capsule()
                .fill(style)
                .frame(width: max(4, proxy.size.width * fraction))
                .rewindEntrance(.growRight)
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }
}

private struct BagLink<Content: View>: View {
    let bag: Bag
    @ViewBuilder let content: Content

    var body: some View {
        NavigationLink(value: bag) {
            content.contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

// MARK: Cover

private struct CoverCard: View {
    @Environment(\.typeface) private var typeface
    @ScaledMetric(relativeTo: .largeTitle) private var yearSize = 104.0
    let report: Rewind.Report

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(verbatim: String(report.year))
                .font(
                    typeface == .brand
                        ? .custom("SchibstedGrotesk-Regular", fixedSize: yearSize) : .system(size: yearSize)
                )
                .fontWeight(.black)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .rewindEntrance(.rise)
            Text("Your year on the counter")
                .brandFont(.title2, weight: .bold)
                .accessibilityAddTraits(.isHeader)
            Text(
                "\(Rewind.plural(report.uniqueRoasters, "roaster")) and \(Rewind.plural(report.uniqueOrigins, "origin")) logged across \(Rewind.plural(report.activeMonths, "month"))."
            )
            .brandFont(.body)
            .opacity(0.7)
        }
        Divider().overlay(Color(uiColor: .systemBackground).opacity(0.2))
        RewindGrid {
            total("Bags logged", Rewind.grouped(report.totalBags)).rewindEntrance(.rise, delay: 0.1)
            total("Total coffee", Rewind.weight(report.totalGrams)).rewindEntrance(.rise, delay: 0.2)
            total("Est. cups (15g)", "~\(Rewind.grouped(report.estimatedCups))").rewindEntrance(.rise, delay: 0.3)
            total("Tasting notes", Rewind.grouped(report.uniqueTastingNotes)).rewindEntrance(.rise, delay: 0.4)
        }
    }

    private func total(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .brandFont(.footnote)
                .opacity(0.7)
            Text(value)
                .brandFont(.title, weight: .bold, monospacedDigits: true)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

// MARK: Calendar

private struct RhythmCard: View {
    let report: Rewind.Report
    @State private var selected: Int?

    var body: some View {
        if let peak = report.peakMonth {
            let logged =
                report.activeMonths == 12
                ? "You logged coffee every month." : "You logged coffee in \(report.activeMonths) of 12 months."
            RewindHeading(
                title: "\(peak.fullLabel) was your biggest month",
                subtitle:
                    "\(Rewind.plural(peak.bags, "bag")) (\(Rewind.weight(peak.grams))) in \(peak.fullLabel), your busiest month. \(logged) Tap any month to inspect its bags."
            )
        } else {
            RewindHeading(title: "Your coffee calendar")
        }

        chart

        if let month = report.months.first(where: { $0.month == selected }) {
            monthList(month)
        }

        Divider()
        RewindGrid {
            RewindFigure(label: "Average bag", value: Rewind.grams(report.avgBagGrams))
            RewindFigure(
                label: "Active pace",
                value: "\(report.avgBagsPerActiveMonth.formatted(.number.precision(.fractionLength(0...1)))) per month")
            RewindFigure(label: "Active months", value: "\(report.activeMonths) of 12")
        }
    }

    private var chart: some View {
        let most = max(1, report.months.map(\.bags).max() ?? 1)
        return HStack(alignment: .bottom, spacing: 4) {
            ForEach(report.months) { month in
                let isPeak = report.peakMonth?.month == month.month && month.bags > 0
                let isSelected = selected == month.month
                Button {
                    selected = isSelected ? nil : month.month
                } label: {
                    VStack(spacing: 6) {
                        Text(month.bags > 0 ? "\(month.bags)" : " ")
                        ZStack(alignment: .bottom) {
                            RoundedRectangle(cornerRadius: 4)
                                .fill(Color.hairline.opacity(isSelected ? 0.8 : 0.35))
                            if month.bags > 0 {
                                RoundedRectangle(cornerRadius: 4)
                                    .fill(
                                        isSelected
                                            ? AnyShapeStyle(.accentFill)
                                            : AnyShapeStyle(Color.primary.opacity(isPeak ? 1 : 0.4))
                                    )
                                    .frame(height: 140 * max(0.1, Double(month.bags) / Double(most)))
                                    .rewindEntrance(.growUp, delay: Double(month.month) * 0.03)
                            }
                        }
                        .frame(height: 140)
                        Text(month.label.prefix(1))
                    }
                    .brandFont(.caption2, weight: isPeak || isSelected ? .semibold : nil)
                    .foregroundStyle(isPeak || isSelected ? Color.primary : Color.inkMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(month.bags == 0)
                .accessibilityLabel("\(month.fullLabel): \(Rewind.plural(month.bags, "bag"))")
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
    }

    private func monthList(_ month: Rewind.Month) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: "\(month.fullLabel) \(report.year)")
                        .brandFont(.headline)
                    Text("\(Rewind.plural(month.bags, "bag")), \(Rewind.weight(month.grams))")
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                Spacer()
                Button("Close") { selected = nil }
                    .brandFont(.subheadline)
                    .buttonStyle(.bordered)
            }
            ForEach(month.items) { item in
                BagLink(bag: item.bag) {
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.name).brandFont(.subheadline, weight: .medium)
                            if let roaster = item.bag.roaster?.name, roaster != item.name {
                                Text(roaster).brandFont(.footnote).foregroundStyle(Color.inkMuted)
                            }
                        }
                        Spacer()
                        Text(Rewind.grams(item.bag.amountG))
                            .brandFont(.footnote, monospacedDigits: true)
                            .foregroundStyle(Color.inkMuted)
                    }
                    .frame(minHeight: 36)
                }
            }
        }
    }
}

// MARK: Roasters

private struct RoastersCard: View {
    let report: Rewind.Report
    let showsAll: Bool
    @Binding var guess: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) { chapter }
            .sensoryFeedback(trigger: guess) { _, pick in
                guard let pick, pick != 0 else { return nil }
                return pick == report.topRoasters.first?.id ? .success : .error
            }
    }

    @ViewBuilder private var chapter: some View {
        if !showsAll, report.roasterTrivia.count >= 3, guess == nil {
            trivia
        } else if let leader = report.topRoasters.first {
            RewindHeading(
                title: "\(leader.name) led your rotation",
                subtitle: verdict(leader)
                    ?? "\(Rewind.plural(report.uniqueRoasters, "roaster")) across \(Rewind.plural(report.totalBags, "bag")). \(report.roasterStyle)."
            )
            ranking
            if report.oneOffRoasters > 0, report.uniqueRoasters > 1 {
                let one = report.oneOffRoasters == 1
                Divider()
                Text(
                    "\(Rewind.plural(report.oneOffRoasters, "roaster")) of \(report.uniqueRoasters) \(one ? "was a" : "were") single-bag \(one ? "visit" : "visits")."
                )
                .brandFont(.subheadline)
                .foregroundStyle(Color.inkMuted)
            }
        }
    }

    @ViewBuilder private var trivia: some View {
        RewindHeading(
            title: "Who showed up most in \(report.year)?",
            subtitle:
                "You poured from \(Rewind.plural(report.uniqueRoasters, "roaster")) this year. Take a guess before the reveal."
        )
        VStack(spacing: 10) {
            ForEach(report.roasterTrivia) { option in
                Button {
                    guess = option.id
                } label: {
                    HStack {
                        Text(option.name).brandFont(.body, weight: .medium)
                        Spacer()
                        Text("Pick").brandFont(.footnote).foregroundStyle(Color.inkMuted)
                    }
                    .foregroundStyle(Color.primary)
                    .padding(.vertical, 4)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.roundedRectangle)
                .controlSize(.large)
            }
        }
        Button("Skip straight to the ranking") { guess = 0 }
            .brandFont(.subheadline)
            .foregroundStyle(.tint)
            .frame(minHeight: 44)
    }

    private func verdict(_ winner: Rewind.Ranked) -> String? {
        guard let guess, guess != 0 else { return nil }
        if guess == winner.id { return "Nailed it. \(winner.name) led with \(Rewind.plural(winner.bags, "bag"))." }
        guard let picked = report.roasterTrivia.first(where: { $0.id == guess }) else { return nil }
        return
            "Not quite. You picked \(picked.name) (\(Rewind.plural(picked.bags, "bag"))), but \(winner.name) led with \(Rewind.plural(winner.bags, "bag"))."
    }

    private var ranking: some View {
        let most = max(1, report.topRoasters.map(\.bags).max() ?? 1)
        return VStack(spacing: 14) {
            ForEach(Array(report.topRoasters.enumerated()), id: \.element.id) { index, roaster in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(index + 1)")
                            .brandFont(.footnote, monospacedDigits: true)
                            .foregroundStyle(Color.inkMuted)
                        Text(roaster.name)
                            .brandFont(index == 0 ? .headline : .callout)
                        Spacer(minLength: 8)
                        Text("\(Rewind.plural(roaster.bags, "bag")), \(Rewind.weight(roaster.grams))")
                            .brandFont(.footnote)
                            .foregroundStyle(Color.inkMuted)
                    }
                    ProportionBar(
                        fraction: Double(roaster.bags) / Double(most),
                        style: Color.primary.opacity(index == 0 ? 1 : 0.4))
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

// MARK: Passport

private struct PassportCard: View {
    let report: Rewind.Report

    var body: some View {
        RewindHeading(
            title: report.uniqueOrigins > 0
                ? "\(Rewind.plural(report.uniqueOrigins, "origin")) in your passport" : "Processes & varieties",
            subtitle: report.topOrigins.first.map {
                "\($0.name) was your most-brewed origin (\(Rewind.plural($0.bags, "bag")), \(Rewind.weight($0.grams)))."
            }
        )
        let most = max(1, report.topOrigins.map(\.bags).max() ?? 1)
        ForEach(Array(report.topOrigins.enumerated()), id: \.element.id) { index, origin in
            HStack(spacing: 12) {
                Text(origin.name)
                    .brandFont(.subheadline, weight: index == 0 ? .semibold : nil)
                    .frame(width: 110, alignment: .leading)
                ProportionBar(
                    fraction: Double(origin.bags) / Double(most), style: Color.primary.opacity(index == 0 ? 1 : 0.4))
                Text("\(origin.bags)")
                    .brandFont(.footnote, monospacedDigits: true)
                    .foregroundStyle(Color.inkMuted)
            }
            .accessibilityElement(children: .combine)
        }
        if !report.topProcesses.isEmpty || !report.topVarietals.isEmpty {
            Divider()
            chips("Top processes, by bags", report.topProcesses)
            chips("Top varieties, by bags", report.topVarietals)
        }
    }

    @ViewBuilder private func chips(_ title: String, _ entries: [Rewind.Ranked]) -> some View {
        if !entries.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                RewindSubhead(title)
                FlowLayout(spacing: 8) {
                    ForEach(entries) { FamilyChip(family: nil, text: $0.name, count: $0.bags) }
                }
            }
        }
    }
}

// MARK: Flavors

private struct FlavorsCard: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let report: Rewind.Report
    @State private var pinned: NoteFamily?

    /// Rainbow order, as on the website.
    private var families: [Rewind.FamilyEntry] {
        NoteFamily.allCases.compactMap { family in report.flavorFamilies.first { $0.family == family } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let family = report.persona.family {
                FamilyChip(family: family, text: family.label)
            }
            RewindHeading(title: report.persona.title, subtitle: report.persona.summary)
        }

        if !families.isEmpty {
            Divider()
            spectrum
        }

        if report.seasons.count(where: { $0.bags > 0 }) >= 2 {
            Divider()
            RewindSubhead("Palate across the seasons")
            RewindGrid {
                ForEach(report.seasons) { season in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(season.name), \(Rewind.plural(season.bags, "bag"))")
                            .brandFont(.footnote)
                            .foregroundStyle(Color.inkMuted)
                        if let family = season.family {
                            FamilyChip(family: family, text: family.label)
                        } else {
                            Text("—").brandFont(.footnote).foregroundStyle(Color.inkMuted)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }

        if !report.topNotes.isEmpty {
            Divider()
            RewindSubhead("Most-tasted notes, by bags")
            FlowLayout(spacing: 8) {
                ForEach(report.topNotes) { FamilyChip(family: $0.family, text: $0.name, count: $0.bags) }
            }
        }
    }

    @ViewBuilder private var spectrum: some View {
        let hits = max(1, families.reduce(0) { $0 + $1.bags })
        let most = max(1, families.map(\.bags).max() ?? 1)
        HStack {
            Text("Flavor spectrum")
            Spacer()
            if let entry = families.first(where: { $0.family == pinned }) {
                Text("\(entry.family.label), \(Rewind.plural(entry.bags, "bag"))").foregroundStyle(Color.primary)
            } else {
                Text(Rewind.plural(report.uniqueTastingNotes, "tasting note"))
            }
        }
        .brandFont(.footnote)
        .foregroundStyle(Color.inkMuted)

        GeometryReader { proxy in
            let width = proxy.size.width - 2 * Double(families.count - 1)
            HStack(spacing: 2) {
                ForEach(families) { entry in
                    Rectangle()
                        .fill(entry.family.barColor)
                        .opacity(pinned == nil || pinned == entry.family ? 1 : 0.35)
                        .frame(width: max(0, width * Double(entry.bags) / Double(hits)))
                        .onTapGesture { toggle(entry.family) }
                }
            }
        }
        .frame(height: 14)
        .clipShape(.rect(cornerRadius: 4))
        .rewindEntrance(.growRight)
        .accessibilityHidden(true)

        Text("Bags with at least one note in each family")
            .brandFont(.footnote)
            .foregroundStyle(Color.inkMuted)
        ForEach(families) { entry in
            Button {
                toggle(entry.family)
            } label: {
                let layout =
                    typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                    : AnyLayout(HStackLayout(spacing: 12))
                layout {
                    FamilyChip(family: entry.family, text: entry.family.label)
                        .frame(width: typeSize.isAccessibilitySize ? nil : 140, alignment: .leading)
                    HStack(spacing: 10) {
                        ProportionBar(fraction: Double(entry.bags) / Double(most), style: entry.family.barColor)
                            .opacity(pinned == nil || pinned == entry.family ? 1 : 0.35)
                        Text("\(entry.bags)")
                            .brandFont(.footnote, monospacedDigits: true)
                            .foregroundStyle(Color.inkMuted)
                    }
                }
                .frame(minHeight: 36)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(pinned == entry.family ? .isSelected : [])
        }
    }

    private func toggle(_ family: NoteFamily) {
        pinned = pinned == family ? nil : family
    }
}

// MARK: Vault

private struct VaultCard: View {
    let report: Rewind.Report

    private var states: [(state: BagState, count: Int)] {
        [BagState.empty, .open, .sealed, .frozen].map { ($0, report.states[$0] ?? 0) }.filter { $0.1 > 0 }
    }

    var body: some View {
        let finished = report.states[.empty] ?? 0
        RewindHeading(
            title: "How the bags moved",
            subtitle:
                "\(Rewind.plural(finished, "bag")) finished so far; \(Rewind.plural(report.totalBags - finished, "bag")) still on hand from \(report.year)."
        )
        GeometryReader { proxy in
            let width = proxy.size.width - 2 * Double(states.count - 1)
            HStack(spacing: 2) {
                ForEach(states, id: \.state) { item in
                    Rectangle()
                        .fill(item.state.color)
                        .frame(width: max(0, width * Double(item.count) / Double(max(1, report.totalBags))))
                }
            }
        }
        .frame(height: 12)
        .clipShape(.rect(cornerRadius: 4))
        .rewindEntrance(.growRight)
        .accessibilityHidden(true)

        FlowLayout(spacing: 8) {
            ForEach(states, id: \.state) { item in
                HStack(spacing: 6) {
                    Text(item.state.title)
                    Text(item.count, format: .number)
                }
                .brandFont(.subheadline, weight: .semibold)
                .foregroundStyle(item.state.tone.foreground)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(item.state.tone.background, in: .rect(cornerRadius: 4))
                .accessibilityElement(children: .combine)
            }
        }

        Divider()
        VStack(alignment: .leading, spacing: 18) {
            figures
        }
    }

    @ViewBuilder private var figures: some View {
        RewindGrid {
            RewindFigure(label: "Bags frozen", value: "\(report.frozenBags)", note: frozenNote)
            RewindFigure(
                label: "Average rest (on hand)",
                value: report.avgDaysRested.map { Rewind.plural($0, "day") } ?? "—",
                note: report.avgDaysRested == nil ? "Not enough bags on hand" : "Across current active bags")
            if let rest = report.restAtOpen {
                RewindFigure(
                    label: "Typical rest at opening", value: Rewind.plural(rest.median, "day"),
                    note: "Median across \(Rewind.plural(rest.count, "bag"))")
            }
            if let finish = report.daysToFinish {
                RewindFigure(
                    label: "Typical days to finish", value: Rewind.plural(finish.median, "day"),
                    note: "Median across \(Rewind.plural(finish.count, "bag"))")
            }
        }
        // On its own row, so the percentage doesn't wrap.
        RewindFigure(
            label: "Caffeine",
            value: "\(Rewind.rounded(Double(report.regular) / Double(max(1, report.totalBags)) * 100))% full caffeine",
            note: caffeineNote)
    }

    private var frozenNote: String? {
        guard report.freezeCycles > 0 else { return nil }
        let cycles = report.freezeCycles == report.frozenBags ? "" : "\(Rewind.plural(report.freezeCycles, "cycle")), "
        return "\(cycles)\(Rewind.plural(report.daysFrozen, "day")) frozen"
    }

    private var caffeineNote: String {
        guard report.decaf > 0 || report.lowCaf > 0 else { return "All full-caffeine lots" }
        let counts = [
            report.decaf > 0 ? "\(report.decaf) decaf" : nil, report.lowCaf > 0 ? "\(report.lowCaf) low-caf" : nil,
        ]
        .compactMap(\.self).joined(separator: ", ")
        return report.topDecafMethod.map { "\(counts) (\($0))" } ?? counts
    }
}

// MARK: Spending

private struct SpendCard: View {
    @Environment(BagStore.self) private var store
    let report: Rewind.Report
    let spend: Rewind.Spend

    var body: some View {
        let currency = store.currency
        let scope =
            spend.pricedBags < report.totalBags
            ? " across \(Rewind.plural(spend.pricedBags, "priced bag"))"
            : " on coffee in \(report.year)"
        RewindHeading(
            title: Rewind.dollars(spend.total, currency: currency) + scope,
            subtitle:
                "Across \(Rewind.plural(spend.orders, "order")), at \(Rewind.money(spend.per100, currency: currency)) per 100g on average."
        )
        if let best = spend.best {
            priced("Best value", best)
        }
        if let priciest = spend.priciest, priciest.bag.id != spend.best?.bag.id {
            priced("Priciest per 100g", priciest)
        }
        if let name = spend.topRoaster {
            Divider()
            RewindFigure(
                label: "Most spent with", value: name,
                note: [
                    Rewind.money(spend.topRoasterCents, whole: true, currency: currency),
                    spend.aboveAverageCents.flatMap { Rewind.aboveAverage($0, currency: currency) },
                ].compactMap(\.self).joined(separator: ", "))
        }
    }

    private func priced(_ label: String, _ item: Rewind.PricedBag) -> some View {
        let currency = store.currency
        return VStack(alignment: .leading, spacing: 12) {
            Divider()
            BagLink(bag: item.bag) {
                RewindFigure(
                    label: label, value: item.name,
                    note: [
                        item.bag.roaster?.name == item.name ? nil : item.bag.roaster?.name,
                        "\(Rewind.money(item.per100 ?? 0, currency: currency)) per 100g",
                        item.bag.amountG == 100
                            ? nil
                            : "\(Rewind.money(item.cents, whole: true, currency: currency)) for \(Rewind.grams(item.bag.amountG))",
                    ].compactMap(\.self).joined(separator: ", "))
            }
        }
    }
}

private struct SpendErrorCard: View {
    let year: Int
    let message: String
    let isLoading: Bool
    let onRetry: () -> Void

    var body: some View {
        RewindHeading(
            title: "Couldn't load \(year) spending",
            subtitle: "Your other Rewind chapters are ready, and you can retry spending any time."
        )
        Label(message, systemImage: "exclamationmark.triangle")
            .brandFont(.subheadline)
            .foregroundStyle(Color.inkMuted)
        if isLoading {
            ProgressView()
                .accessibilityLabel("Loading")
        } else {
            Button("Try Again", action: onRetry)
                .brandFont(.subheadline, weight: .semibold)
                .buttonStyle(.bordered)
        }
    }
}

// MARK: Highlights

private struct HighlightsCard: View {
    let report: Rewind.Report

    private struct Moment: Identifiable {
        let id: String
        let date: String
        let name: String
        var bag: Bag?
        var detail: String?
    }

    private var moments: [Moment] {
        var moments = [("First of the year", report.firstBag), ("Latest addition", report.latestBag)].compactMap {
            label, item -> Moment? in
            guard let item, let date = item.date else { return nil }
            let roaster = item.roaster == item.name ? nil : item.roaster
            return Moment(id: label, date: date, name: item.name, bag: item.bag, detail: roaster)
        }
        if let day = report.busiestRoastDay {
            moments.append(
                Moment(
                    id: "Busiest roast day", date: day.date, name: Rewind.plural(day.bags, "bag"),
                    detail: "\(Rewind.weight(day.grams)) roasted on one day"))
        }
        return moments.sorted { $0.date < $1.date }
    }

    private var records: [(label: String, item: Rewind.Highlight)] {
        [
            ("Biggest bag", report.heaviestBag), ("Smallest micro-lot", report.smallestBag),
            ("Most patient rest", report.longestRestedBag),
            ("Deepest freeze", report.deepestFreezeBag), ("Fastest finish", report.fastestFinishBag),
            ("Most tasting notes", report.mostComplexBag),
        ]
        .compactMap { label, item in item.map { (label, $0) } }
    }

    var body: some View {
        RewindHeading(
            title: "Standout bags of \(report.year)",
            subtitle: "Records from this year, from the first roast to the longest freeze.")
        if !moments.isEmpty {
            RewindSubhead("Across the year")
            timeline
            ForEach(moments) { moment in
                if let bag = moment.bag {
                    BagLink(bag: bag) { figure(moment) }
                } else {
                    figure(moment)
                }
            }
        }
        if !records.isEmpty {
            if !moments.isEmpty { Divider() }
            RewindSubhead("Records")
            RewindGrid {
                ForEach(records, id: \.label) { record in
                    BagLink(bag: record.item.bag) {
                        VStack(alignment: .leading, spacing: 4) {
                            RewindFigure(label: record.label, value: record.item.metric)
                            Text(
                                [record.item.name, record.item.roaster == record.item.name ? nil : record.item.roaster]
                                    .compactMap(\.self).joined(separator: ", ")
                            )
                            .brandFont(.subheadline, weight: .medium)
                            if !record.item.detail.isEmpty {
                                Text(record.item.detail)
                                    .brandFont(.footnote)
                                    .foregroundStyle(Color.inkMuted)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private func figure(_ moment: Moment) -> some View {
        RewindFigure(
            label: moment.id, value: Rewind.date(moment.date),
            note: [moment.name, moment.detail].compactMap(\.self).joined(separator: ", "), style: .headline)
    }

    private var timeline: some View {
        VStack(spacing: 4) {
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Color.hairline.frame(height: 1)
                    ForEach(moments) { moment in
                        Circle()
                            .fill(Color.primary)
                            .frame(width: 12, height: 12)
                            // A ring keeps dates that land together apart.
                            .overlay(Circle().stroke(Color(uiColor: .secondarySystemGroupedBackground), lineWidth: 2))
                            .offset(x: (proxy.size.width - 12) * Rewind.yearFraction(moment.date))
                    }
                }
                .frame(maxHeight: .infinity)
            }
            .frame(height: 16)
            HStack(spacing: 0) {
                ForEach(Array(Rewind.monthShort.enumerated()), id: \.offset) { _, month in
                    Text(month.prefix(1))
                        .brandFont(.caption2)
                        .foregroundStyle(Color.inkMuted)
                        .frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityHidden(true)
    }
}
