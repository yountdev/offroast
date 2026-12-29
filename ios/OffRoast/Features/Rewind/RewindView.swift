import OSLog
import SwiftUI

enum RewindSlide: String, Identifiable {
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

    static func deck(for report: Rewind.Report, spend: Rewind.Spend?) -> [RewindSlide] {
        guard report.totalBags > 0 else { return [] }
        let highlights = [report.firstBag, report.latestBag, report.heaviestBag, report.smallestBag, report.longestRestedBag,
                          report.deepestFreezeBag, report.fastestFinishBag, report.mostComplexBag].compactMap(\.self).count
        var slides: [RewindSlide] = [.cover]
        if report.activeMonths > 0 { slides.append(.rhythm) }
        if !report.topRoasters.isEmpty { slides.append(.roasters) }
        if !(report.topOrigins.isEmpty && report.topProcesses.isEmpty && report.topVarietals.isEmpty) { slides.append(.passport) }
        if !(report.flavorFamilies.isEmpty && report.topNotes.isEmpty) { slides.append(.flavors) }
        slides.append(.vault)
        if spend != nil { slides.append(.spend) }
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
    @State private var spending: SpendRows?
    @State private var isAdding = false

    init(year: Int) {
        _year = State(initialValue: year)
    }

    private var coffeeName: Bool { store.stats?.settings.coffeeNameEnabled ?? true }
    private var tracksPrices: Bool { store.stats?.settings.priceTracking ?? false }

    private var report: Rewind.Report {
        let currentYear = Rewind.dateParts(LocalDate.today)?.year ?? year
        return Rewind.report(bags: store.bags, year: year, currentYear: currentYear, coffeeName: coffeeName)
    }

    private var spend: Rewind.Spend? {
        guard tracksPrices, let spending else { return nil }
        return Rewind.spend(orders: spending.orders, subscriptions: spending.subscriptions, bags: store.bags, year: year, coffeeName: coffeeName)
    }

    var body: some View {
        let report = report
        let spend = spend
        let slides = RewindSlide.deck(for: report, spend: spend)
        let index = slides.firstIndex(of: slide) ?? 0

        Group {
            if slides.isEmpty {
                empty(report)
            } else if showsAll {
                ScrollView {
                    LazyVStack(spacing: 16) {
                        ForEach(slides) { card($0, report: report, spend: spend) }
                    }
                    .padding()
                }
            } else {
                TabView(selection: $slide) {
                    ForEach(slides) { item in
                        ScrollView {
                            card(item, report: report, spend: spend)
                                .padding(.horizontal)
                                .padding(.vertical, 8)
                        }
                        // Bars, so cards fade out under them instead of being cut off.
                        .safeAreaBar(edge: .top) { progress(slides, index: index) }
                        .safeAreaBar(edge: .bottom) { controls(slides, index: index) }
                        .tag(item)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .ignoresSafeArea(edges: .bottom)
            }
        }
        .canvasBackground()
        .navigationTitle("Off Roast Rewind")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(role: .close) { dismiss() }
            }
            if !slides.isEmpty {
                ToolbarItem(placement: .primaryAction) { options(report) }
            }
        }
        .sheet(isPresented: $isAdding) { AddBagView() }
        .onChange(of: year) {
            slide = .cover
            guess = nil
        }
        .task { await load() }
    }

    private func card(_ item: RewindSlide, report: Rewind.Report, spend: Rewind.Spend?) -> some View {
        RewindCard(slide: item, report: report, spend: spend, showsAll: showsAll, guess: $guess)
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

    private func go(to slide: RewindSlide) {
        withAnimation(reduceMotion ? nil : .snappy) { self.slide = slide }
    }

    private func progress(_ slides: [RewindSlide], index: Int) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(slides.enumerated()), id: \.element) { position, item in
                Button { go(to: item) } label: {
                    Capsule()
                        .fill(position < index ? AnyShapeStyle(Color.primary) : position == index ? AnyShapeStyle(.accentFill) : AnyShapeStyle(Color.hairline))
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

    private func controls(_ slides: [RewindSlide], index: Int) -> some View {
        let isLast = index == slides.count - 1
        return HStack {
            Button("Previous", systemImage: "chevron.left") { go(to: slides[index - 1]) }
                .labelStyle(.iconOnly)
                .buttonStyle(.glass)
                .disabled(index == 0)
            Spacer()
            VStack(spacing: 0) {
                Text("\(index + 1) of \(slides.count)")
                    .brandFont(.subheadline, monospacedDigits: true)
                Text(slides[index].label)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
            .accessibilityElement(children: .combine)
            Spacer()
            Button(isLast ? "Replay" : "Next", systemImage: isLast ? "arrow.counterclockwise" : "chevron.right") {
                if isLast { guess = nil }
                go(to: slides[isLast ? 0 : index + 1])
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.glass)
        }
        .controlSize(.large)
        .padding(.horizontal, 20)
        .padding(.bottom, 8)
    }

    private func empty(_ report: Rewind.Report) -> some View {
        ContentUnavailableView {
            EmptyTitle("No bags logged in \(String(report.year))", systemImage: "book.closed")
        } description: {
            Text("Off Roast Rewind builds your year from roast dates (or log dates when a roast date isn't set). Add a bag from \(String(report.year)) or switch to another year to see its Rewind.")
                .foregroundStyle(Color.inkMuted)
                .brandFont(.subheadline)
        } actions: {
            Button("Add bag") { isAdding = true }
            ForEach(report.availableYears.filter { $0 != report.year }, id: \.self) { other in
                Button("View \(String(other))") { year = other }
            }
        }
    }

    private func load() async {
        do throws(APIError) {
            // Bags cached by an earlier version lack the dates and prices Rewind reads.
            try await store.refresh(using: session.client)
            if tracksPrices { spending = try await session.client.rewindSpendRows() }
        } catch {
            Log.app.error("Loading Rewind failed: \(error)")
            session.handle(error)
        }
    }
}

/// The order rows from a full `GET /changes`, the one route that lists every order's price.
nonisolated struct SpendRows: Decodable, Sendable {
    let orders: [Rewind.Order]
    let subscriptions: [Rewind.Subscription]
}

extension APIClient {
    func rewindSpendRows() async throws(APIError) -> SpendRows {
        nonisolated struct Response: Decodable, Sendable { let changes: SpendRows }
        return try await send(.get, "changes", as: Response.self).changes
    }
}
