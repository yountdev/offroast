import OSLog
import SwiftUI

nonisolated enum RewindSlide: String, Identifiable, Sendable {
    case cover, rhythm, roasters, passport, flavors, vault, spend, superlatives, keepsake

    var id: Self { self }

    var label: String {
        switch self {
        case .cover: "Overview"
        case .rhythm: "Calendar"
        case .roasters: "Roasters"
        case .passport: "Passport"
        case .flavors: "Flavors"
        case .vault: "Vault & pace"
        case .spend: "Spending"
        case .superlatives: "Highlights"
        case .keepsake: "Receipt"
        }
    }

    static func deck(for report: Rewind.Report, spend: Rewind.Spend?, hasSpendError: Bool = false) -> [RewindSlide] {
        guard report.totalBags > 0 else { return [] }
        let highlights = [
            report.firstBag, report.latestBag, report.heaviestBag, report.smallestBag, report.longestRestedBag,
            report.deepestFreezeBag, report.fastestFinishBag, report.mostComplexBag,
        ].compactMap(\.self).count
        var slides: [RewindSlide] = [.cover]
        if report.activeMonths > 0 { slides.append(.rhythm) }
        if !report.topRoasters.isEmpty { slides.append(.roasters) }
        if !(report.topOrigins.isEmpty && report.topProcesses.isEmpty && report.topVarietals.isEmpty) {
            slides.append(.passport)
        }
        if !(report.flavorFamilies.isEmpty && report.topNotes.isEmpty) { slides.append(.flavors) }
        slides.append(.vault)
        if spend != nil || hasSpendError { slides.append(.spend) }
        if highlights + (report.busiestRoastDay == nil ? 0 : 1) >= 2 { slides.append(.superlatives) }
        slides.append(.keepsake)
        return slides
    }
}

struct RewindView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var year: Int
    @State private var slide = RewindSlide.cover
    @State private var showsAll = false
    /// The roaster guessed for this year, or 0 once skipped.
    @State private var guess: Int?
    @State private var spendByYear: [Int: SpendReport.Spend] = [:]
    @State private var loadingSpendYears: Set<Int> = []
    @State private var isAdding = false
    @State private var onScreen: Set<RewindSlide> = []
    @State private var controlsHeight: CGFloat = 0
    @State private var bottomInset: CGFloat = 0
    @State private var cache = RewindSnapshotCache()
    @State private var loadErrorState = RewindLoadErrorState()
    @State private var spendErrorState = RewindSpendErrorState()

    init(year: Int) {
        _year = State(initialValue: year)
    }

    private var coffeeName: Bool { store.stats?.settings.coffeeNameEnabled ?? true }
    private var tracksPrices: Bool { store.stats?.settings.priceTracking ?? false }

    private var inputKey: RewindSnapshot.Input {
        RewindSnapshot.Input(
            bags: store.bags,
            year: year,
            spendSummary: spendByYear[year],
            coffeeName: coffeeName,
            tracksPrices: tracksPrices,
            hasLoaded: store.hasLoaded,
            spendError: spendErrorState.error(for: year)
        )
    }

    var body: some View {
        Group {
            if let snapshot = cache.snapshot {
                let report = snapshot.report
                let spend = snapshot.spend
                let slides = snapshot.slides
                let index = slides.firstIndex(of: slide) ?? 0
                let errorPresentation = loadErrorState.presentation(
                    slidesEmpty: slides.isEmpty, hasBags: !store.bags.isEmpty)

                if let lock = snapshot.lock, lock.isLocked {
                    locked(lock)
                } else if case .fullScreen(let message) = errorPresentation {
                    LoadErrorView("Couldn't Load Rewind", message: message) {
                        await load()
                    }
                } else if slides.isEmpty {
                    empty(report)
                } else if showsAll {
                    ScrollView {
                        LazyVStack(spacing: 16) {
                            if case .inlineBanner(let message) = errorPresentation {
                                errorBanner(message)
                            }
                            ForEach(slides) { card($0, report: report, spend: spend, spendError: snapshot.spendError) }
                        }
                        .padding()
                    }
                } else {
                    // The years, chapters and buttons sit outside the pages, so only the cards move.
                    VStack(spacing: 0) {
                        if report.availableYears.count > 1 { years(report) }
                        progress(slides, index: index)
                        if case .inlineBanner(let message) = errorPresentation {
                            errorBanner(message)
                                .padding(.horizontal)
                                .padding(.bottom, 8)
                        }
                        ZStack(alignment: .bottom) {
                            ScrollView(.horizontal) {
                                LazyHStack(spacing: 0) {
                                    ForEach(slides) { item in
                                        ScrollView {
                                            card(item, report: report, spend: spend, spendError: snapshot.spendError)
                                                .environment(\.isRewindOnScreen, onScreen.contains(item))
                                                .padding(.horizontal)
                                                .padding(.vertical, 12)
                                        }
                                        // The end of a card can scroll clear of the floating buttons.
                                        .contentMargins(.bottom, controlsHeight + bottomInset, for: .scrollContent)
                                        .containerRelativeFrame(.horizontal)
                                        .onScrollVisibilityChange(threshold: 0.01) { isVisible in
                                            if isVisible { onScreen.insert(item) } else { onScreen.remove(item) }
                                        }
                                        .id(item)
                                    }
                                }
                                .scrollTargetLayout()
                            }
                            .scrollTargetBehavior(.paging)
                            .scrollPosition(id: Binding(get: { slide }, set: { if let next = $0 { slide = next } }))
                            .scrollIndicators(.hidden)
                            .ignoresSafeArea(edges: .bottom)
                            // Cards fade out under the chapter bar instead of being cut off.
                            .mask {
                                VStack(spacing: 0) {
                                    LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(
                                        height: 12)
                                    Color.black
                                }
                                .ignoresSafeArea(edges: .bottom)
                            }
                            controls(slides, index: index)
                                .onGeometryChange(for: CGFloat.self, of: \.size.height) { controlsHeight = $0 }
                        }
                        .onGeometryChange(for: CGFloat.self, of: \.safeAreaInsets.bottom) { bottomInset = $0 }
                    }
                    .sensoryFeedback(.selection, trigger: slide)
                }
            }
        }
        .canvasBackground()
        .navigationTitle("Off Roast Rewind")
        .toolbarTitleDisplayMode(.inline)
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(role: .close) { dismiss() }
            }
            if let snapshot = cache.snapshot, snapshot.lock?.isLocked != true, !snapshot.slides.isEmpty {
                ToolbarItem(placement: .primaryAction) { options(snapshot.report) }
            }
        }
        .sheet(isPresented: $isAdding) { AddBagView() }
        .onChange(of: year) {
            slide = .cover
            guess = nil
            loadErrorState.recordSuccess()
        }
        .onChange(of: inputKey, initial: true) { _, nextInput in
            let (next, _) = cache.resolve(for: nextInput)
            if !next.slides.isEmpty, !next.slides.contains(slide) {
                slide = next.slides[0]
            }
            onScreen.formIntersection(next.slides)
        }
        .task { await load() }
        .task(id: year) { await loadSpend(for: year) }
    }

    private func card(
        _ item: RewindSlide, report: Rewind.Report, spend: Rewind.Spend?, spendError: String?
    ) -> some View {
        RewindCard(
            slide: item,
            report: report,
            spend: spend,
            showsAll: showsAll,
            guess: $guess,
            spendError: spendError,
            isLoadingSpend: loadingSpendYears.contains(report.year),
            onRetrySpend: { Task { await loadSpend(for: report.year) } }
        )
    }

    private func options(_ report: Rewind.Report) -> some View {
        Menu("Options", systemImage: "ellipsis") {
            Toggle("All cards", isOn: $showsAll)
            if report.availableYears.count > 1 {
                Picker("Choose year", selection: $year) {
                    ForEach(report.availableYears, id: \.self) { Text(verbatim: String($0)).tag($0) }
                }
            }
        }
        .menuItemTint()
    }

    private func years(_ report: Rewind.Report) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                ForEach(report.availableYears, id: \.self) { other in
                    let isCurrent = other == report.year
                    Button {
                        year = other
                    } label: {
                        Text(verbatim: String(other))
                            .brandFont(.subheadline, weight: isCurrent ? .semibold : nil, monospacedDigits: true)
                            .foregroundStyle(isCurrent ? Color.primary : Color.inkMuted)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 34)
                            .background(isCurrent ? Color.surface : Color.clear, in: .capsule)
                            .overlay { Capsule().strokeBorder(isCurrent ? Color.primary : Color.hairline) }
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isCurrent ? .isSelected : [])
                }
            }
            .padding(.horizontal)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
    }

    private func go(to slide: RewindSlide) {
        withAnimation(reduceMotion ? nil : .snappy) { self.slide = slide }
    }

    private func progress(_ slides: [RewindSlide], index: Int) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(slides.enumerated()), id: \.element) { position, item in
                Button {
                    go(to: item)
                } label: {
                    Capsule()
                        .fill(
                            position < index
                                ? AnyShapeStyle(Color.primary)
                                : position == index ? AnyShapeStyle(.accentFill) : AnyShapeStyle(Color.hairline)
                        )
                        .frame(height: 3)
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Chapter \(position + 1) of \(slides.count): \(item.label)")
                .accessibilityAddTraits(position == index ? .isSelected : [])
            }
        }
        .padding(.horizontal)
    }

    /// The website's row: Previous, where you are, then Next or Replay.
    private func controls(_ slides: [RewindSlide], index: Int) -> some View {
        let isLast = index == slides.count - 1
        return HStack(spacing: 12) {
            Button {
                go(to: slides[index - 1])
            } label: {
                Label("Previous", systemImage: "chevron.left").brandFont(.subheadline, weight: .semibold)
            }
            .buttonStyle(.glass)
            .disabled(index == 0)
            .frame(maxWidth: .infinity, alignment: .leading)

            Text("\(index + 1) / \(slides.count)")
                .brandFont(.subheadline, monospacedDigits: true)
                .fixedSize()
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .glassEffect(.regular, in: .capsule)
                .accessibilityLabel("\(index + 1) of \(slides.count), \(slides[index].label)")

            // Both stay in place: swapping one for the other mid-slide cancels the slide.
            ZStack(alignment: .trailing) {
                Button {
                    guess = nil
                    go(to: slides[0])
                } label: {
                    Label("Replay", systemImage: "arrow.counterclockwise").brandFont(.subheadline, weight: .semibold)
                }
                .buttonStyle(.glass)
                .shown(isLast)

                Button {
                    go(to: slides[min(index + 1, slides.count - 1)])
                } label: {
                    Label("Next", systemImage: "chevron.right")
                        .labelStyle(TrailingIconLabelStyle())
                        .brandFont(.subheadline, weight: .semibold)
                        .foregroundStyle(.onAccent)
                }
                .buttonStyle(.glassProminent)
                .accentFillTint()
                .shown(!isLast)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .controlSize(.large)
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
    }

    private func locked(_ lock: RewindLock) -> some View {
        ContentUnavailableView {
            EmptyTitle("Rewind unlocks after \(RewindLock.minimumDays) full days of roasts", systemImage: "lock")
        } description: {
            VStack(spacing: 12) {
                if let remaining = lock.daysRemaining {
                    Text(
                        "It opens once your oldest bag's roast date is more than \(RewindLock.minimumDays) days old. \(Rewind.plural(remaining, "day")) to go."
                    )
                    ProgressView(
                        value: Double(RewindLock.minimumDays + 1 - remaining), total: Double(RewindLock.minimumDays + 1)
                    )
                } else {
                    Text("Add a bag with a roast date to start the clock.")
                }
            }
            .foregroundStyle(Color.inkMuted)
            .brandFont(.subheadline)
        } actions: {
            Button("Add bag") { isAdding = true }
        }
    }

    private func empty(_ report: Rewind.Report) -> some View {
        ContentUnavailableView {
            EmptyTitle("No bags logged in \(String(report.year))", systemImage: "book.closed")
        } description: {
            Text(
                "Off Roast Rewind builds your year from roast dates (or log dates when a roast date isn't set). Add a bag from \(String(report.year)) or switch to another year to see its Rewind."
            )
            .foregroundStyle(Color.inkMuted)
            .brandFont(.subheadline)
        } actions: {
            Button("Add bag") { isAdding = true }
            ForEach(report.availableYears.filter { $0 != report.year }, id: \.self) { other in
                Button("View \(String(other))") { year = other }
            }
        }
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(spacing: 12) {
            Label(message, systemImage: "exclamationmark.triangle")
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Try Again") {
                Task { await load() }
            }
            .brandFont(.subheadline, weight: .semibold)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .surfaceBackground(in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.hairline))
    }

    private func load() async {
        let targetYear = year
        let shouldLoadSpend =
            tracksPrices && spendByYear[targetYear] == nil && loadingSpendYears.insert(targetYear).inserted
        defer { if shouldLoadSpend { loadingSpendYears.remove(targetYear) } }
        if shouldLoadSpend {
            async let bagsOutcome = fetchBags()
            async let spendOutcome = fetchSpend(for: targetYear)
            let (bagsResult, spendResult) = await (bagsOutcome, spendOutcome)
            handleBagsResult(bagsResult)
            handleSpendResult(spendResult, for: targetYear)
        } else {
            handleBagsResult(await fetchBags())
        }
    }

    private func loadSpend(for targetYear: Int) async {
        guard tracksPrices, spendByYear[targetYear] == nil, loadingSpendYears.insert(targetYear).inserted else {
            return
        }
        defer { loadingSpendYears.remove(targetYear) }
        handleSpendResult(await fetchSpend(for: targetYear), for: targetYear)
    }

    private func fetchBags() async -> Result<Void, any Error> {
        do {
            // Bags cached by an earlier version lack the dates and prices Rewind reads.
            try await store.refresh(using: session.client)
            return .success(())
        } catch {
            return .failure(error)
        }
    }

    private func fetchSpend(for targetYear: Int) async -> Result<SpendReport.Spend, APIError> {
        do throws(APIError) {
            return .success(try await session.client.spend(year: String(targetYear)).spend)
        } catch {
            return .failure(error)
        }
    }

    private func handleBagsResult(_ result: Result<Void, any Error>) {
        switch result {
        case .success:
            loadErrorState.recordSuccess()
        case .failure(let error as APIError):
            guard loadErrorState.recordFailure(error) else { return }
            Log.app.error("Loading Rewind failed: \(error)")
            session.handle(error)
        case .failure(let error):
            guard loadErrorState.recordFailure(error, isTaskCancelled: Task.isCancelled) else { return }
            Log.app.error("Loading Rewind failed: \(error)")
        }
    }

    private func handleSpendResult(_ result: Result<SpendReport.Spend, APIError>, for targetYear: Int) {
        switch result {
        case .success(let summary):
            spendByYear[targetYear] = summary
            spendErrorState.clear(year: targetYear)
        case .failure(let error):
            guard spendErrorState.recordFailure(error, for: targetYear, isTaskCancelled: Task.isCancelled) else {
                return
            }
            Log.app.error("Loading Rewind spend failed: \(error)")
            session.handle(error)
        }
    }
}

nonisolated struct RewindSpendErrorState: Equatable, Sendable {
    private(set) var errorsByYear: [Int: String] = [:]

    func error(for year: Int) -> String? {
        errorsByYear[year]
    }

    mutating func clear(year: Int) {
        errorsByYear.removeValue(forKey: year)
    }

    @discardableResult
    mutating func recordFailure(_ error: APIError, for year: Int, isTaskCancelled: Bool = false) -> Bool {
        guard !error.isCancelled, !isTaskCancelled else { return false }
        errorsByYear[year] = error.localizedDescription
        return true
    }
}

nonisolated struct RewindLoadErrorState: Equatable, Sendable {
    enum Presentation: Equatable, Sendable {
        case none
        case fullScreen(String)
        case inlineBanner(String)
    }

    private(set) var message: String?

    mutating func recordSuccess() {
        message = nil
    }

    @discardableResult
    mutating func recordFailure(_ error: APIError) -> Bool {
        guard !error.isCancelled else { return false }
        message = error.localizedDescription
        return true
    }

    @discardableResult
    mutating func recordFailure(_ error: any Error, isTaskCancelled: Bool = false) -> Bool {
        if let apiError = error as? APIError {
            return recordFailure(apiError)
        }
        if error is CancellationError || isTaskCancelled { return false }
        message = error.localizedDescription
        return true
    }

    func presentation(slidesEmpty: Bool, hasBags: Bool) -> Presentation {
        guard let message else { return .none }
        if slidesEmpty {
            return hasBags ? .none : .fullScreen(message)
        }
        return .inlineBanner(message)
    }
}

nonisolated struct RewindSnapshot: Equatable, Sendable {
    nonisolated struct Input: Equatable, Sendable {
        let bags: [Bag]
        let year: Int
        let spendSummary: SpendReport.Spend?
        let coffeeName: Bool
        let tracksPrices: Bool
        let hasLoaded: Bool
        var spendError: String?
    }

    let report: Rewind.Report
    let spend: Rewind.Spend?
    let spendError: String?
    let slides: [RewindSlide]
    let lock: RewindLock?

    init(input: Input, today: String = LocalDate.today, now: Date = .now) {
        let currentYear = Rewind.dateParts(today)?.year ?? input.year
        let report = Rewind.report(
            bags: input.bags, year: input.year, currentYear: currentYear, coffeeName: input.coffeeName)
        let spend: Rewind.Spend? =
            if input.tracksPrices, let summary = input.spendSummary {
                Rewind.spend(from: summary, bags: input.bags)
            } else {
                nil
            }
        let activeSpendError: String? = input.tracksPrices && spend == nil ? input.spendError : nil
        self.report = report
        self.spend = spend
        self.spendError = activeSpendError
        self.slides = RewindSlide.deck(for: report, spend: spend, hasSpendError: activeSpendError != nil)
        self.lock = input.hasLoaded ? RewindLock(bags: input.bags, today: now) : nil
    }
}

nonisolated struct RewindSnapshotCache: Equatable, Sendable {
    private(set) var input: RewindSnapshot.Input?
    private(set) var snapshot: RewindSnapshot?

    @discardableResult
    mutating func resolve(for input: RewindSnapshot.Input, today: String = LocalDate.today, now: Date = .now) -> (
        snapshot: RewindSnapshot, recomputed: Bool
    ) {
        if self.input == input, let snapshot {
            return (snapshot, false)
        }
        let next = RewindSnapshot(input: input, today: today, now: now)
        self.input = input
        self.snapshot = next
        return (next, true)
    }
}

/// Rewind waits for a month of roasts, as the website's does (`src/lib/rewind-dates.ts`).
nonisolated struct RewindLock: Equatable, Sendable {
    static let minimumDays = 30
    /// Nil when no bag has a roast date yet.
    let daysRemaining: Int?
    var isLocked: Bool { daysRemaining != 0 }

    /// Nil with no bags at all, which the empty year screen already covers.
    init?(bags: [Bag], today: Date = .now) {
        guard !bags.isEmpty else { return nil }
        guard let first = bags.compactMap({ $0.roastDate.flatMap(LocalDate.parse) }).min() else {
            daysRemaining = nil
            return
        }
        let calendar = Calendar.current
        let days =
            calendar.dateComponents([.day], from: calendar.startOfDay(for: first), to: calendar.startOfDay(for: today))
            .day ?? 0
        daysRemaining = days > Self.minimumDays ? 0 : Self.minimumDays + 1 - max(0, days)
    }
}

extension View {
    fileprivate func shown(_ isShown: Bool) -> some View {
        opacity(isShown ? 1 : 0)
            .allowsHitTesting(isShown)
            .accessibilityHidden(!isShown)
    }
}

private struct TrailingIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.title
            configuration.icon
        }
    }
}

extension EnvironmentValues {
    /// True while any of the card shows, so its animations play as it arrives.
    @Entry var isRewindOnScreen = true
}
