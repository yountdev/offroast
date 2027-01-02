import SwiftUI

/// The Queue tab: bags on hand, Up next at the top, then open, sealed and frozen bags in queue order.
struct QueueView: View {
    var showInHistory: (String) -> Void = { _ in }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    enum Filter: Hashable, CaseIterable {
        case onHand, open, sealed, frozen

        var title: LocalizedStringResource {
            switch self {
            case .onHand: "On Hand"
            case .open: "Open"
            case .sealed: "Sealed"
            case .frozen: "Frozen"
            }
        }

        var emptyHint: LocalizedStringResource {
            switch self {
            case .onHand: "Add the coffee you have on hand."
            case .open: "Bags you open show up here."
            case .sealed: "Bags waiting to be opened show up here."
            case .frozen: "Bags you freeze show up here."
            }
        }

        func includes(_ bag: Bag) -> Bool {
            switch self {
            case .onHand: bag.isOnHand
            case .open: bag.state == .open
            case .sealed: bag.state == .sealed
            case .frozen: bag.state == .frozen
            }
        }
    }

    @State private var filter = Filter.onHand
    @State private var isAdding = false
    @State private var query = ""

    private var isSearching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    private static let sectionOrder: [BagState] = [.open, .sealed, .frozen]

    private var visible: [Bag] { store.bags.filter(filter.includes).sorted(by: RestQueue.compareQueue) }
    /// Searching looks through every bag on hand, whatever the filter.
    private var shown: [Bag] {
        isSearching
            ? store.bags.filter { $0.isOnHand && $0.matches(query, coffeeName: store.coffeeNameEnabled) }.sorted(
                by: RestQueue.compareQueue)
            : visible
    }

    /// The website's rule: shown on everything but Open, when the setting is on.
    private var upNext: Bag? {
        guard filter != .open, !isSearching, store.stats?.settings.upNextEnabled ?? true else { return nil }
        return RestQueue.nextToOpen(visible)
    }

    enum QueueSection: Identifiable {
        case upNext(Bag)
        case state(BagState, [Bag])

        var id: String {
            switch self {
            case .upNext: "up-next"
            case .state(let state, _): state.rawValue
            }
        }
    }

    private var sections: [QueueSection] {
        let bags = shown
        var sections: [QueueSection] = upNext.map { [.upNext($0)] } ?? []
        for state in Self.sectionOrder {
            let group = bags.filter { $0.state == state }
            if !group.isEmpty { sections.append(.state(state, group)) }
        }
        return sections
    }

    var body: some View {
        List {
            Group {
                OfflineNoticeSection()
                // Sections come from one identified list, so the list can animate rows and sections changing together.
                ForEach(sections) { section in
                    switch section {
                    case .upNext(let bag):
                        Section(titled: "Up Next") {
                            UpNextRow(bag: bag)
                                .id(bag.id)
                        }
                    case .state(let state, let bags):
                        Section(titled: Text(state.title), count: bags.count) {
                            ForEach(bags) { bag in
                                NavigationLink(value: bag) { BagRow(bag: bag, hasOwnChevron: true) }
                                    .navigationLinkIndicatorVisibility(.hidden)
                                    .accessibilityIdentifier("bag-row")
                                    .bagActions(for: bag)
                            }
                        }
                    }
                }
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .animation(.default, value: store.bags)
        .overlay { emptyState }
        .overlay(alignment: .bottom) { UndoBannerSlot() }
        .navigationTitle("Queue")
        .toolbarTitleDisplayMode(.large)
        .searchable(text: $query, placement: .toolbar, prompt: Text("Search Queue"))
        .searchToolbarBehavior(.minimize)
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                filterMenu
            }
            ToolbarSpacer(.fixed, placement: .primaryAction)
            ToolbarItem(placement: .primaryAction) {
                Button("Add Bag", systemImage: "plus") { isAdding = true }
            }
        }
        .sheet(isPresented: $isAdding) {
            AddBagView()
        }
        .refreshable { await store.sync(in: session, forceRefresh: true) }
    }

    /// Picks which bags show, with how many each choice has.
    private var filterMenu: some View {
        Menu {
            // Toggles rather than a Picker, whose menu rows can't have subtitles.
            ForEach(Filter.allCases, id: \.self) { option in
                Toggle(isOn: Binding(get: { filter == option }, set: { _ in withAnimation { filter = option } })) {
                    Text(option.title)
                    Text(Self.bagCount(store.bags.count(where: option.includes)))
                }
            }
        } label: {
            Label(
                "Show",
                systemImage: filter == .onHand ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill"
            )
        }
        .accessibilityIdentifier("filter")
        .accessibilityValue(Text(filter.title))
    }

    private static func bagCount(_ count: Int) -> String {
        count == 1 ? String(localized: "1 bag") : String(localized: "\(count) bags")
    }

    @ViewBuilder private var emptyState: some View {
        if isSearching, shown.isEmpty {
            let finished = store.bags.count {
                $0.state == .empty && $0.matches(query, coffeeName: store.coffeeNameEnabled)
            }
            if finished > 0 {
                ContentUnavailableView {
                    EmptyTitle("None on Hand", systemImage: "magnifyingglass")
                } description: {
                    Text(
                        finished == 1
                            ? "1 finished bag in History matches “\(query)”."
                            : "\(finished) finished bags in History match “\(query)”."
                    )
                    .foregroundStyle(Color.inkMuted)
                    .brandFont(.subheadline)
                } actions: {
                    Button("Show in History") { showInHistory(query) }
                }
            } else {
                EmptySearch(query: query)
            }
        } else if shown.isEmpty, let error = store.lastError {
            LoadErrorView("Couldn't Load Bags", message: error.localizedDescription) {
                await store.sync(in: session)
            }
        } else if shown.isEmpty, store.hasLoaded {
            if filter == .onHand {
                ContentUnavailableView {
                    VStack(spacing: 16) {
                        Image("Sunset")
                            .resizable().scaledToFit()
                            .frame(maxWidth: 240)
                            .clipShape(.rect(cornerRadius: 20))
                            .accessibilityHidden(true)
                        Text("No Bags Yet")
                            .brandFont(.title2, weight: .semibold)
                    }
                } description: {
                    Text(filter.emptyHint).foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                } actions: {
                    Button("Add Bag") { isAdding = true }
                        .controlSize(.large)
                        .buttonStyle(.glassProminent)
                        .accentFillTint()
                        .foregroundStyle(.onAccent)
                }
            } else {
                ContentUnavailableView {
                    EmptyTitle("No \(filter.title) Bags", systemImage: "line.3.horizontal.decrease")
                } description: {
                    Text(filter.emptyHint).foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                }
            }
        }
    }
}

/// Offline notice shown at the top of bag lists when cached bags are displayed without a connection.
struct OfflineNoticeSection: View {
    @Environment(BagStore.self) private var store

    var body: some View {
        if store.isOffline, !store.bags.isEmpty {
            Section {
                Label {
                    notice
                } icon: {
                    Image(systemName: "wifi.slash")
                }
                .foregroundStyle(Color.inkMuted)
            }
        }
    }

    /// Offline, how old the list is.
    private var notice: Text {
        guard let synced = store.lastSynced else { return Text("Offline") }
        return Text("Offline, updated \(synced, format: .relative(presentation: .named))")
    }
}

/// The History tab: finished bags, most recently finished first.
struct HistoryView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    @Binding var query: String
    @Binding var isSearching: Bool

    @State private var filter = HistoryFilter()

    /// Finished bags by month, newest first. Bags without a date come last.
    private func months(for bags: [Bag]) -> [(title: String, bags: [Bag])] {
        Dictionary(grouping: bags) { String(($0.emptiedOn ?? "").prefix(7)) }
            .sorted { $0.key > $1.key }
            .map { _, bags in
                let date = bags.first?.emptiedOn.flatMap(LocalDate.parse)
                return (date?.formatted(.dateTime.month(.wide).year()) ?? String(localized: "No Date"), bags)
            }
    }

    private func filterMenu(choicesByKind: [HistoryFilter.Kind: [String]]) -> some View {
        Menu {
            ForEach(HistoryFilter.Kind.allCases, id: \.self) { kind in
                let choices = choicesByKind[kind] ?? []
                if !choices.isEmpty, kind != .roastLevel || store.stats?.settings.showRoastLevel ?? true {
                    Picker(selection: Binding(get: { filter.selected[kind] }, set: { filter.selected[kind] = $0 })) {
                        Text("Any").tag(String?.none)
                        ForEach(choices, id: \.self) { Text($0).tag(Optional($0)) }
                    } label: {
                        Text(kind.title)
                        if let value = filter.selected[kind] { Text(value) }
                    }
                    .pickerStyle(.menu)
                }
            }
            if !filter.isEmpty {
                Divider()
                Button("Clear Filters", systemImage: "xmark") { filter = HistoryFilter() }
            }
        } label: {
            Label(
                "Filter",
                systemImage: filter.isEmpty ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
        }
        .accessibilityIdentifier("history-filter")
    }

    /// The filters in effect, each removable, and how many bags they leave.
    private func activeFilters(matchingCount: Int, totalCount: Int) -> some View {
        Section {
            FlowLayout(spacing: 8) {
                ForEach(HistoryFilter.Kind.allCases, id: \.self) { kind in
                    if let value = filter.selected[kind] {
                        Button {
                            filter.selected[kind] = nil
                        } label: {
                            HStack(spacing: 6) {
                                Text(value)
                                Image(systemName: "xmark").imageScale(.small)
                            }
                            .brandFont(.subheadline, weight: .semibold)
                        }
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                        .accessibilityLabel("Remove filter: \(String(localized: kind.title)) \(value)")
                    }
                }
            }
        } footer: {
            SectionNote("\(matchingCount) of \(totalCount) bags")
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
    }

    @ViewBuilder private func emptyState(finishedIsEmpty: Bool, hasFinishedBags: Bool) -> some View {
        if finishedIsEmpty, hasFinishedBags, !filter.isEmpty {
            ContentUnavailableView {
                EmptyTitle("No Matching Bags", systemImage: "line.3.horizontal.decrease")
            } actions: {
                Button("Clear Filters") { filter = HistoryFilter() }
            }
        } else if finishedIsEmpty, hasFinishedBags {
            EmptySearch(query: query)
        } else if finishedIsEmpty, let error = store.lastError {
            LoadErrorView("Couldn't Load Bags", message: error.localizedDescription) {
                await store.sync(in: session)
            }
        } else if !store.hasLoaded, store.lastError == nil {
            ProgressView()
        } else if finishedIsEmpty, store.hasLoaded {
            ContentUnavailableView {
                EmptyTitle("No Finished Bags", systemImage: "clock.arrow.circlepath")
            } description: {
                Text("Bags you finish show up here.").foregroundStyle(Color.inkMuted)
                    .brandFont(.subheadline)
            }
        }
    }

    var body: some View {
        let allFinished = store.finishedBags
        let hasQuery = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let finished =
            hasQuery || !filter.isEmpty
            ? allFinished.filter {
                (!hasQuery || $0.matches(query, coffeeName: store.coffeeNameEnabled))
                    && (filter.isEmpty || filter.includes($0))
            }
            : allFinished
        let months = months(for: finished)

        List {
            OfflineNoticeSection()
                .warmRows()
            if !filter.isEmpty { activeFilters(matchingCount: finished.count, totalCount: allFinished.count) }
            ForEach(months, id: \.title) { month in
                Section(titled: Text(month.title), count: month.bags.count) {
                    ForEach(month.bags) { bag in
                        NavigationLink(value: bag) { BagRow(bag: bag) }
                            .accessibilityIdentifier("bag-row")
                            .bagActions(for: bag)
                    }
                }
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .animation(.default, value: store.bags)
        .overlay {
            emptyState(finishedIsEmpty: finished.isEmpty, hasFinishedBags: !allFinished.isEmpty)
        }
        .overlay(alignment: .bottom) { UndoBannerSlot() }
        .navigationTitle("History")
        .toolbar {
            if !allFinished.isEmpty {
                ToolbarItem(placement: .primaryAction) { filterMenu(choicesByKind: store.historyFilterChoices) }
            }
        }
        .toolbarTitleDisplayMode(.large)
        .searchable(text: $query, isPresented: $isSearching, placement: .toolbar, prompt: Text("Search History"))
        .searchToolbarBehavior(.minimize)
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .refreshable { await store.sync(in: session, forceRefresh: true) }
    }
}

/// The website's Up next band: the one bag to open (or thaw) next and why. Its page has the action.
struct UpNextRow: View {
    @AppStorage(BagPhoto.showsInListsKey) private var showsPhotos = true
    @Environment(\.dynamicTypeSize) private var typeSize
    let bag: Bag

    private var reason: UpNextReason? { RestQueue.upNextReason(for: bag) }

    @ScaledMetric(relativeTo: .headline) private var thumbnail = 52.0

    private var statusLine: String {
        // "Rested longest" already says what the number counts.
        let rested = bag.daysRested.map { days in
            reason == nil ? BagStatus.days(days) : String(localized: "\(BagStatus.days(days)) rested")
        }
        let reasonText = reason?.text ?? (bag.daysRested != nil ? String(localized: "Rested longest") : nil)
        let parts = [reasonText, rested].compactMap(\.self)
        return parts.isEmpty ? String(localized: "From your unopened bags") : parts.joined(separator: ", ")
    }

    var body: some View {
        NavigationLink(value: bag) {
            HStack(alignment: .top, spacing: 12) {
                if showsPhotos, !typeSize.isAccessibilitySize {
                    BagPhoto(bag: bag, cornerRadius: 10, targetSize: CGSize(width: thumbnail, height: thumbnail))
                        .frame(width: thumbnail, height: thumbnail)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    BagHeadline(bag: bag)
                    Text(statusLine)
                        .brandFont(.footnote, weight: reason?.urgency == nil ? nil : .semibold)
                        .foregroundStyle(reasonColor)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                        .padding(.top, 2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 2)
        }
        .accessibilityIdentifier("up-next")
    }

    private var reasonColor: AnyShapeStyle {
        switch reason?.urgency {
        case .fading: AnyShapeStyle(Color.danger)
        case .peak: AnyShapeStyle(.tint)
        case nil: AnyShapeStyle(Color.inkMuted)
        }
    }
}

/// A bag in a list, like the website's bag card: roaster, name, origin and process, tasting notes, and days rested on the right.
struct BagRow: View {
    @AppStorage(BagPhoto.showsInListsKey) private var showsPhotos = true
    let bag: Bag
    /// Draws the chevron beside the days, as Mail does beside its dates, in place of the row's centered one.
    var hasOwnChevron = false
    @Environment(\.accent) private var accent
    @ScaledMetric(relativeTo: .headline) private var thumbnail = 52.0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At accessibility sizes the photo goes above the text so names don't break mid-word.
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        layout {
            if showsPhotos {
                BagPhoto(bag: bag, cornerRadius: 10, targetSize: CGSize(width: thumbnail, height: thumbnail))
                    .frame(width: thumbnail, height: thumbnail)
                    .accessibilityHidden(true)
            }

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .top, spacing: 12) {
                    BagHeadline(bag: bag)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if !typeSize.isAccessibilitySize { RestDays(bag: bag) }
                        if hasOwnChevron {
                            Image(systemName: "chevron.forward")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.tertiary)
                                .accessibilityHidden(true)
                        }
                    }
                }
                if !bag.tastingNotes.isEmpty {
                    NoteLine(tags: bag.tastingNotes)
                        .padding(.top, 2)
                }
                if let status = BagStatus.listLine(for: bag) {
                    Text(status)
                        .brandFont(.footnote, weight: urgency == nil ? nil : .semibold)
                        .foregroundStyle(statusColor)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                }
                // At accessibility sizes the numeral would squeeze the name, so it joins the text.
                if typeSize.isAccessibilitySize { RestDays(bag: bag, isInline: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityValue(bag.state.title)
        .alignmentGuide(.listRowSeparatorLeading) { [offset = typeSize.isAccessibilitySize ? 0 : thumbnail + 12] in
            $0[.leading] + offset
        }
    }

    private var statusColor: Color {
        switch urgency {
        case .fading: .danger
        case .peak: accent.tint
        case nil: .inkMuted
        }
    }

    private var urgency: UpNextReason.Urgency? {
        bag.state == .open || bag.state == .sealed ? RestQueue.upNextReason(for: bag)?.urgency : nil
    }
}

/// Roaster, name, then origin and process, each cut to one line except at accessibility sizes.
private struct BagHeadline: View {
    @Environment(BagStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    let bag: Bag

    var body: some View {
        let lines = typeSize.isAccessibilitySize ? nil : 1
        let coffeeName = store.coffeeNameEnabled
        let showsRoaster = bag.usesExplicitName(coffeeName: coffeeName) || !bag.composeTitle().usedRoaster
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if showsRoaster, let roaster = bag.roaster?.name {
                    Text(roaster)
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                if bag.dosesFrozen {
                    DosesChip()
                }
                if bag.caffeine != .regular {
                    Text(bag.caffeine.title)
                        .brandFont(.caption2, weight: .semibold)
                        .padding(.horizontal, 5)
                        .background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 4))
                        .fixedSize()
                }
            }
            Text(bag.title(coffeeName: coffeeName))
                .brandFont(.headline)
                .accessibilityIdentifier("bag-title")
            let place = BagStatus.place(for: bag, coffeeName: coffeeName)
            if !place.isEmpty {
                Text(place)
                    .brandFont(.subheadline)
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .lineLimit(lines)
    }
}

/// As many tasting notes as fit on one line, then "+N" for the rest, as the website's bag card does.
private struct NoteLine: View {
    let tags: [Tag]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            ForEach((1...tags.count).reversed(), id: \.self) { line(showing: $0).fixedSize() }
            // Not even one fits whole, so the first is cut short.
            line(showing: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tags.map(\.name).formatted(.list(type: .and)))
    }

    private func line(showing count: Int) -> some View {
        HStack(spacing: 5) {
            ForEach(tags.prefix(count)) { NoteChip(tag: $0, isCompact: true).lineLimit(1) }
            if count < tags.count {
                Text(verbatim: "+\(tags.count - count)")
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
                    .fixedSize()
            }
        }
    }
}

/// The days-rested numeral and its "days" label (DESIGN.md's Rest Days counter). Nothing when the roast date is unknown.
struct RestDays: View {
    let bag: Bag
    /// One line ("32 days rested") for accessibility text sizes.
    var isInline = false

    var body: some View {
        if let days = bag.daysRested, bag.state != .empty {
            if isInline {
                Text(days == 1 ? "1 day rested" : "\(days) days rested")
                    .brandFont(.subheadline, weight: .semibold)
            } else {
                numeral(days)
            }
        }
    }

    private func numeral(_ days: Int) -> some View {
        Group {
            VStack(alignment: .trailing, spacing: 0) {
                Text(days, format: .number)
                    .brandFont(.title3, weight: .bold, monospacedDigits: true)
                Text(days == 1 ? "day" : "days")
                    .brandFont(.caption)
                    .foregroundStyle(Color.inkMuted)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(days == 1 ? "1 day rested" : "\(days) days rested")
        }
    }
}

extension View {
    /// Leading swipe: the bag's next step. Trailing swipe: Delete, and Freeze where it applies.
    /// Everything else, doses included, is on the long press.
    func bagActions(for bag: Bag) -> some View {
        let actions = BagAction.available(for: bag)
        return swipeActions(edge: .leading) {
            if let next = actions.first {
                BagActionButton(action: next, bag: bag, isSwipe: true).tint(next.swipeTint)
            }
        }
        .swipeActions(edge: .trailing) {
            ForEach(BagAction.trailingSwipes(actions)) { action in
                BagActionButton(action: action, bag: bag, isSwipe: true).tint(action.swipeTint)
            }
        }
        .contextMenu {
            ForEach(actions) { BagActionButton(action: $0, bag: bag).menuItemTint(destructive: $0.isDestructive) }
        }
    }
}
