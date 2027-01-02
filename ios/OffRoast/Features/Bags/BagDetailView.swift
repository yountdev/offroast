import OSLog
import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var photoError: String?
    @State private var isShowingProductPhotos = false
    let initial: Bag
    @State private var notes: [BagNote] = []
    @State private var isEditing = false

    /// The store's copy, so actions taken here or in the list show up right away.
    private var bag: Bag { store.bags.first { $0.id == initial.id } ?? initial }
    private var isDeleted: Bool { store.lastChange?.action == .delete && store.lastChange?.before.id == initial.id }
    private var actions: [BagAction] { BagAction.available(for: bag) }
    /// A finished bag has no next step to push, so reopening it stays in the menu.
    private var primary: BagAction? {
        bag.state == .empty ? nil : actions.first.flatMap { $0.isDestructive ? nil : $0 }
    }

    var body: some View {
        List {
            Group {
                // What the bag is, then its next step, so both are on screen without scrolling.
                Section {
                    VStack(alignment: .leading, spacing: 14) {
                        header
                        Divider()
                        facts
                        RestSummary(
                            bag: bag,
                            showLevel: store.stats?.settings.showRoastLevel ?? true,
                            restWindowsEnabled: store.restWindowsEnabled
                        )
                        nextSteps
                    }
                    .padding(.vertical, 4)
                } footer: {
                    if let photoError {
                        SectionNote(error: photoError)
                    }
                }

                if bag.imageKey == nil, bag.productUrl != nil, let reason = bag.imageScrapeError {
                    Section {
                        Button("Try the Product Page Again", systemImage: "globe") { isShowingProductPhotos = true }
                    } footer: {
                        SectionNote("\(reason) You can also tap the photo box to add your own.")
                    }
                    .sheet(isPresented: $isShowingProductPhotos) {
                        ProductPhotosView(bag: bag) { (url: URL) async throws(APIError) in
                            try await store.setPhoto(from: url, for: bag.id, using: session.client)
                            photoError = nil
                        }
                    }
                }
                TastingNotesSection(bag: bag)

                details

                BagPriceSection(bag: bag)

                BagHistorySection(bag: bag)

                NotesSection(bag: bag, notes: $notes)
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .inlineTitleSpacing()
        .warmBackground()
        .animation(.default, value: bag)
        .navigationTitle(bag.title(coffeeName: store.coffeeNameEnabled))
        .toolbarTitleDisplayMode(.inline)
        // The page starts with the name, so the bar doesn't repeat it.
        .toolbar(removing: .title)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Edit") { isEditing = true }
                    .accessibilityIdentifier("edit-bag")
            }
            ToolbarItem(placement: .primaryAction) {
                Menu("Actions", systemImage: "ellipsis") {
                    ForEach(actions.filter { $0 != primary }) {
                        BagActionButton(action: $0, bag: bag).menuItemTint(destructive: $0.isDestructive)
                    }
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            UndoBannerSlot()
        }
        .sheet(isPresented: $isEditing) {
            EditBagView(bag: bag)
        }
        .onChange(of: isDeleted) { _, deleted in
            if deleted { dismiss() }
        }
        .task(id: initial.id) { await load() }
        .onChange(of: notes) { _, notes in
            // Not after signing out, which empties the cache while a request may still be on its way.
            if session.isSignedIn { store.cacheNotes(notes, for: initial.id) }
        }
    }

    /// The bag's next step, with thawing its frozen doses beside it. The bag stays open, so Finish leads.
    @ViewBuilder private var nextSteps: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 10))
            : AnyLayout(HStackLayout(spacing: 10))
        if let primary {
            let pending = store.pendingActions[bag.id]
            let isPending = pending != nil
            layout {
                Button {
                    bagAction(primary, bag)
                } label: {
                    let isRunning = pending == primary
                    ZStack {
                        Label(primary.title, systemImage: primary.systemImage)
                            .opacity(isRunning ? 0 : 1)
                            .accessibilityHidden(isRunning)
                        if isRunning {
                            ProgressView()
                                .tint(primary.onFill)
                                .accessibilityLabel(primary.title)
                        }
                    }
                    .brandFont(.body, weight: .semibold)
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(primary.onFill)
                }
                .buttonStyle(.borderedProminent)
                .tint(primary.fill)
                .disabled(isPending)
                .accessibilityIdentifier("primary-action")
                if bag.dosesSince != nil {
                    Button {
                        bagAction(.thawDoses, bag)
                    } label: {
                        let isRunning = pending == .thawDoses
                        // No icon: with one, the words don't fit beside Finish.
                        ZStack {
                            Text("Thaw Doses")
                                .lineLimit(1)
                                .opacity(isRunning ? 0 : 1)
                                .accessibilityHidden(isRunning)
                            if isRunning {
                                ProgressView()
                                    .tint(BagState.frozen.tone.foreground)
                                    .accessibilityLabel("Thaw Doses")
                            }
                        }
                        .brandFont(.body, weight: .semibold)
                        .frame(maxWidth: .infinity)
                        .foregroundStyle(BagState.frozen.tone.foreground)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(BagState.frozen.tone.background)
                    .disabled(isPending)
                    .accessibilityIdentifier("thaw-doses")
                }
            }
            .buttonBorderShape(.capsule)
            .controlSize(.large)
        }
    }

    private var header: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
        let coffeeName = store.coffeeNameEnabled
        let showsRoaster = bag.usesExplicitName(coffeeName: coffeeName) || !bag.composeTitle().usedRoaster
        return layout {
            PhotoButton(bag: bag, error: $photoError)
            VStack(alignment: .leading, spacing: 4) {
                Text(bag.title(coffeeName: coffeeName))
                    .brandFont(.title2, weight: .bold)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if showsRoaster, let roaster = bag.roaster {
                    Text(roaster.name)
                        .brandFont(.body)
                        .foregroundStyle(Color.inkMuted)
                }
                StateChip(state: bag.state)
                    .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The bag's timing, or weight, in equal columns so no one number shouts.
    @ViewBuilder private var facts: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
        layout {
            fact("Rested", bag.daysRested.map(BagStatus.days))
            switch bag.state {
            case .sealed:
                fact("Roasted", shortDate(bag.roastDate))
                fact("Weight", weight)
            case .open:
                fact("Opened", shortDate(bag.openedOn))
                fact("Roasted", shortDate(bag.roastDate))
                fact("Doses Frozen", shortDate(bag.dosesSince))
            case .frozen:
                // All its time frozen, not only the current freeze.
                fact("In Freezer", bag.daysFrozen.map(BagStatus.days))
                fact("Roasted", shortDate(bag.roastDate))
            case .empty:
                fact("Opened", shortDate(bag.openedOn))
                fact("Finished", shortDate(bag.emptiedOn))
            }
        }
    }

    @ViewBuilder private func fact(_ title: LocalizedStringKey, _ value: String?) -> some View {
        if let value {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Text(value)
                    .brandFont(.body, weight: .semibold, monospacedDigits: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    private var weight: String {
        Rewind.grams(bag.amountG)
    }

    /// "Today", or the month and day, with the year only when it isn't this one.
    private func shortDate(_ value: String?) -> String? {
        guard let date = value.flatMap(Self.parseDate) else { return nil }
        if Calendar.current.isDateInToday(date) { return String(localized: "Today") }
        let thisYear = Calendar.current.isDate(date, equalTo: .now, toGranularity: .year)
        return date.formatted(thisYear ? .dateTime.month().day() : .dateTime.month().day().year())
    }

    /// The facts, grouped by what they're about: where it's from, what the coffee is, and this bag of it.
    @ViewBuilder private var details: some View {
        let level =
            store.stats?.settings.showRoastLevel ?? true
            ? bag.roastLevel.flatMap(RoastLevel.init(rawValue:)).map(\.title) : nil
        let agtron = store.stats?.settings.agtronEnabled == true ? bag.agtron.map { $0.formatted() } : nil
        let restDays = store.restWindowsEnabled ? bag.restDays.map(BagStatus.days) : nil
        let caffeine =
            bag.caffeine == .regular
            ? nil : [bag.caffeine.title, bag.decafMethod].compactMap(\.self).joined(separator: ", ")

        if [bag.origin?.name, bag.region, bag.producer, bag.farm].contains(where: { $0?.isEmpty == false }) {
            Section(titled: "Origin") {
                row("Country", bag.origin?.name)
                row("Region", bag.region)
                row("Producer", bag.producer)
                row("Farm or Station", bag.farm)
            }
        }
        if !bag.processing.isEmpty || !bag.varietals.isEmpty || level != nil || agtron != nil || restDays != nil
            || caffeine != nil
        {
            Section(titled: "Coffee") {
                row("Process", names(bag.processing))
                row("Variety", names(bag.varietals))
                row("Roast Level", level)
                row("Agtron", agtron)
                row("Rest", restDays)
                row("Caffeine", caffeine)
            }
        }
        if bag.state != .sealed || bag.productUrl?.isEmpty == false {
            Section(titled: "This Bag") {
                // Only what the columns at the top don't already show.
                if bag.state != .sealed { row("Weight", weight) }
                if let link = bag.productUrl.flatMap(URL.init(string:)), let host = link.host() {
                    Link(destination: link) {
                        LabeledContent {
                            HStack(spacing: 4) {
                                Text(host.replacingOccurrences(of: "www.", with: ""))
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.7)
                                Image(systemName: "arrow.up.forward")
                                    .accessibilityHidden(true)
                            }
                            .foregroundStyle(.tint)
                        } label: {
                            Text("Product Page").foregroundStyle(Color.primary)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func row(_ title: LocalizedStringKey, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            LabeledContent(title, value: value)
        }
    }

    private func names(_ tags: [Tag]) -> String {
        tags.map(\.name).joined(separator: ", ")
    }

    private func date(_ value: String?) -> String? {
        value.flatMap(Self.parseDate)?.formatted(.dateTime.month().day().year())
    }

    private func load() async {
        if notes.isEmpty { notes = await store.cachedNotes(for: initial.id) }
        // `async let` doesn't carry typed throws, so this catch is untyped.
        do {
            async let fresh = session.client.bag(initial.id)
            async let loadedNotes = session.client.notes(for: initial.id)
            store.replace(try await fresh)
            notes = try await loadedNotes
        } catch let error as APIError {
            // Offline, the cached bag and notes stay on screen.
            session.handle(error)
        } catch {
            Log.app.error("Loading bag \(initial.id) failed: \(error)")
        }
    }

    private static func parseDate(_ value: String) -> Date? {
        try? Date(value, strategy: Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let result = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? result.width, height: result.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(width: bounds.width, subviews: subviews)
        for (subview, point) in zip(subviews, result.points) {
            subview.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: .unspecified)
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (points: [CGPoint], width: CGFloat, height: CGFloat) {
        var points: [CGPoint] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var maxX: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            points.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            maxX = max(maxX, x - spacing)
            rowHeight = max(rowHeight, size.height)
        }
        return (points, maxX, y + rowHeight)
    }
}

/// The bag's state and how long it has rested, with the days as the page's one hero numeral (DESIGN.md).
private struct RestSummary: View {
    let bag: Bag
    var showLevel = true
    var restWindowsEnabled = false
    @State private var isExplaining = false

    var body: some View {
        if let ruler = RestRuler(bag: bag, showLevel: showLevel) {
            RestRulerView(ruler: ruler)
                .overlay(alignment: .bottomTrailing) {
                    Button("About Rest Windows", systemImage: "info.circle") { isExplaining = true }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                        .frame(width: RestRulerView.infoWidth, height: 44, alignment: .trailing)
                        .contentShape(.rect)
                        .accessibilityIdentifier("rest-info")
                }
                .sheet(isPresented: $isExplaining) { RestWindowsInfo() }
        } else if let guidance = RestRuler.missingRoastLevelGuidance(for: bag, restWindowsEnabled: restWindowsEnabled) {
            Text(guidance)
                .brandFont(.footnote)
                .foregroundStyle(Color.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("rest-missing-level")
        }
    }
}
