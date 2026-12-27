import SwiftUI

/// The Queue tab: bags on hand, Up next at the top, then open, sealed and frozen bags in queue order.
struct QueueView: View {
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
        isSearching ? store.bags.filter { $0.isOnHand && $0.matches(query) }.sorted(by: RestQueue.compareQueue) : visible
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
            if !isSearching, !visible.isEmpty { ListSummary(text: subtitle) }
            Group {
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
                                NavigationLink(value: bag) { BagRow(bag: bag, isUpNext: bag.id == upNext?.id) }
                                    .accessibilityIdentifier("bag-row")
                                    .bagActions(for: bag)
                            }
                        }
                    }
                }
            }
            .warmRows()
        }
        .listSectionSpacing(24)
        .warmBackground()
        .animation(.default, value: store.bags)
        .overlay { emptyState }
        .safeAreaBar(edge: .bottom) { UndoBannerSlot() }
        .navigationTitle("Queue")
        .searchable(text: $query, prompt: Text("Search Queue"))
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
        .refreshable { await sync() }
        .task { await sync() }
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
            Label("Show", systemImage: filter == .onHand ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
        }
        .accessibilityIdentifier("filter")
        .accessibilityValue(Text(filter.title))
    }

    private static func bagCount(_ count: Int) -> String {
        count == 1 ? String(localized: "1 bag") : String(localized: "\(count) bags")
    }

    @ViewBuilder private var emptyState: some View {
        if isSearching, shown.isEmpty {
            let finished = store.bags.count { $0.state == .empty && $0.matches(query) }
            if finished > 0 {
                ContentUnavailableView {
                    Label("None on Hand", systemImage: "magnifyingglass")
                } description: {
                    Text(finished == 1 ? "1 finished bag in History matches “\(query)”." : "\(finished) finished bags in History match “\(query)”.")
                        .foregroundStyle(Color.inkMuted)
                }
            } else {
                ContentUnavailableView.search(text: query)
            }
        } else if shown.isEmpty, let error = store.lastError {
            ContentUnavailableView {
                Label("Couldn't Load Bags", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error.localizedDescription).foregroundStyle(Color.inkMuted)
            } actions: {
                Button("Try Again") { Task { await sync() } }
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
                } actions: {
                    Button("Add Bag") { isAdding = true }
                        .controlSize(.large)
                        .buttonStyle(.glassProminent)
                        .accentFillTint()
                        .foregroundStyle(.onAccent)
                }
            } else {
                ContentUnavailableView {
                    Label("No \(filter.title) Bags", systemImage: "line.3.horizontal.decrease")
                } description: {
                    Text(filter.emptyHint).foregroundStyle(Color.inkMuted)
                }
            }
        }
    }

    /// Like the website's Queue header: "4 bags / 1.14 kg / about 6 weeks of coffee". Offline, how old the list is.
    private var subtitle: Text {
        if store.isOffline, !store.bags.isEmpty {
            if let synced = store.lastSynced {
                return Text("Offline, updated \(synced, format: .relative(presentation: .named))")
            }
            return Text("Offline")
        }
        guard store.hasLoaded else { return Text(verbatim: "") }
        let bags = Self.bagCount(visible.count)
        guard filter == .onHand else { return Text("\(filter.title), \(bags)") }
        let grams = visible.reduce(0) { $0 + $1.amountG }
        let weight = Measurement(value: Double(grams), unit: UnitMass.grams)
            .formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(0...2))))
        let kilograms = grams >= 1000
            ? Measurement(value: Double(grams) / 1000, unit: UnitMass.kilograms).formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(0...2))))
            : weight
        var parts = [bags, kilograms]
        if let weekly = store.stats?.settings.weeklyGrams, weekly > 0, grams > 0 {
            let weeks = max(1, Int((Double(grams) / Double(weekly)).rounded()))
            parts.append(weeks == 1 ? String(localized: "about 1 week of coffee") : String(localized: "about \(weeks) weeks of coffee"))
        }
        return Text(parts.joined(separator: " / "))
    }

    private func sync() async {
        do throws(APIError) {
            try await store.sync(using: session.client)
        } catch {
            session.handle(error)
        }
    }
}

/// The History tab: finished bags, most recently finished first.
struct HistoryView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    @State private var query = ""

    private var allFinished: [Bag] {
        store.bags.filter { $0.state == .empty }.sorted { ($0.emptiedOn ?? "") > ($1.emptiedOn ?? "") }
    }

    private var finished: [Bag] { allFinished.filter { $0.matches(query) } }

    /// Finished bags by month, newest first. Bags without a date come last.
    private var months: [(title: String, bags: [Bag])] {
        Dictionary(grouping: finished) { String(($0.emptiedOn ?? "").prefix(7)) }
            .sorted { $0.key > $1.key }
            .map { _, bags in
                let date = bags.first?.emptiedOn.flatMap(LocalDate.parse)
                return (date?.formatted(.dateTime.month(.wide).year()) ?? String(localized: "No Date"), bags)
            }
    }

    var body: some View {
        List {
            if !finished.isEmpty, query.isEmpty {
                ListSummary(text: Text(finished.count == 1 ? String(localized: "1 bag") : String(localized: "\(finished.count) bags")))
            }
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
        .listSectionSpacing(24)
        .warmBackground()
        .animation(.default, value: store.bags)
        .overlay {
            if finished.isEmpty, !allFinished.isEmpty {
                ContentUnavailableView.search(text: query)
            } else if finished.isEmpty, let error = store.lastError {
                ContentUnavailableView {
                    Label("Couldn't Load Bags", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error.localizedDescription).foregroundStyle(Color.inkMuted)
                } actions: {
                    Button("Try Again") { Task { try? await store.sync(using: session.client) } }
                }
            } else if finished.isEmpty, store.hasLoaded {
                ContentUnavailableView {
                    Label("No Finished Bags", systemImage: "clock.arrow.circlepath")
                } description: {
                    Text("Bags you finish show up here.").foregroundStyle(Color.inkMuted)
                }
            }
        }
        .safeAreaBar(edge: .bottom) { UndoBannerSlot() }
        .navigationTitle("History")
        .searchable(text: $query, prompt: Text("Search History"))
        .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
        .refreshable {
            do throws(APIError) {
                try await store.sync(using: session.client)
            } catch {
                session.handle(error)
            }
        }
    }
}

/// The website's Up next band: the one bag to open (or thaw) next, why, and the action itself.
struct UpNextRow: View {
    @Environment(\.bagAction) private var bagAction
    @Environment(\.dynamicTypeSize) private var typeSize
    let bag: Bag

    private var reason: UpNextReason? { RestQueue.upNextReason(for: bag) }
    private var isWaiting: Bool { bag.rest?.stage == .resting }
    private var action: BagAction { bag.state == .frozen ? .thaw : .open }

    private var details: String {
        [bag.roaster?.name, bag.origin?.name].compactMap(\.self).joined(separator: " / ")
    }

    @ScaledMetric(relativeTo: .headline) private var thumbnail = 44.0

    private var statusLine: String {
        let rested = bag.daysRested.map { String(localized: "\(BagStatus.days($0)) rested") }
        let reasonText = reason?.text ?? (bag.daysRested != nil ? String(localized: "Rested longest") : nil)
        let parts = [reasonText, rested].compactMap(\.self)
        return parts.isEmpty ? String(localized: "From your unopened bags") : parts.joined(separator: " / ")
    }

    private var actionTitle: LocalizedStringKey {
        action == .thaw ? "Thaw" : "Open"
    }

    var body: some View {
        // A bag row with a small capsule action, like the App Store's Get button: one tap, without a bar across the card.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            NavigationLink(value: bag) {
                HStack(alignment: .center, spacing: 12) {
                    if !typeSize.isAccessibilitySize {
                        BagPhoto(bag: bag, cornerRadius: 8)
                            .frame(width: thumbnail, height: thumbnail)
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(bag.title)
                            .brandFont(.headline)
                        if !details.isEmpty {
                            Text(details)
                                .brandFont(.subheadline)
                                .foregroundStyle(Color.inkMuted)
                        }
                        Text(statusLine)
                            .brandFont(.footnote, weight: reason?.urgency == nil ? nil : .semibold, monospacedDigits: true)
                            .foregroundStyle(reasonColor)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .accessibilityIdentifier("up-next")

            Button {
                bagAction(action, bag)
            } label: {
                Text(actionTitle)
                    .brandFont(.subheadline, weight: .semibold)
                    .padding(.horizontal, 4)
            }
            .buttonBorderShape(.capsule)
            .controlSize(.large)
            .modifier(UpNextButtonStyle(isQuiet: isWaiting))
            .accessibilityLabel(isWaiting ? (action == .thaw ? "Thaw Anyway" : "Open Anyway") : (action == .thaw ? "Thaw" : "Open Bag"))
            .accessibilityIdentifier("up-next-action")
        }
        .padding(.vertical, 2)
    }

    private var reasonColor: AnyShapeStyle {
        switch reason?.urgency {
        case .fading: AnyShapeStyle(Color.danger)
        case .peak: AnyShapeStyle(.tint)
        case nil: AnyShapeStyle(Color.inkMuted)
        }
    }
}

/// A filled terracotta button, or a quiet one while the bag is still resting, as on the website.
private struct UpNextButtonStyle: ViewModifier {
    let isQuiet: Bool

    func body(content: Content) -> some View {
        if isQuiet {
            content.buttonStyle(.bordered)
        } else {
            content.buttonStyle(.borderedProminent).accentFillTint()
        }
    }
}

/// A bag in a list, like the website's bag card: name, roaster and origin, tasting notes, and days rested on the right.
struct BagRow: View {
    let bag: Bag
    /// Marks the Up Next pick where it also appears in its state's list, as the website does.
    var isUpNext = false
    @Environment(\.accent) private var accent
    @ScaledMetric(relativeTo: .headline) private var thumbnail = 44.0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At accessibility sizes the photo goes above the text so names don't break mid-word.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        layout {
            BagPhoto(bag: bag, cornerRadius: 8)
                .frame(width: thumbnail, height: thumbnail)
                .overlay(alignment: .bottomTrailing) {
                    // Every bag in History is finished, so a mark there would say nothing.
                    if bag.state != .empty {
                        StateDot(state: bag.state)
                            .padding(2)
                            .background(Color.surface, in: .circle)
                            .offset(x: 4, y: 4)
                    }
                }
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(bag.title)
                        .brandFont(.headline)
                        .accessibilityIdentifier("bag-title")
                    if isUpNext {
                        Text("Up Next")
                            .brandFont(.caption, weight: .semibold)
                            .foregroundStyle(.tint)
                            .fixedSize()
                    }
                }
                let subtitle = BagStatus.subtitle(for: bag)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .brandFont(.subheadline)
                        .foregroundStyle(Color.inkMuted)
                }
                if !bag.tastingNotes.isEmpty {
                    // One line of chips: as many as fit, then a count of the rest, so big text doesn't stack them.
                    ViewThatFits(in: .horizontal) {
                        ForEach(Array(stride(from: min(3, bag.tastingNotes.count), through: 1, by: -1)), id: \.self) { shown in
                            HStack(spacing: 4) {
                                ForEach(bag.tastingNotes.prefix(shown)) { NoteChip(tag: $0, isCompact: true) }
                                if bag.tastingNotes.count > shown {
                                    Text("+\(bag.tastingNotes.count - shown)")
                                        .brandFont(.caption)
                                        .foregroundStyle(Color.inkMuted)
                                }
                            }
                            .fixedSize()
                        }
                    }
                    .padding(.top, 2)
                    .accessibilityElement(children: .combine)
                }
                if let status = BagStatus.listLine(for: bag) {
                    Text(status)
                        .brandFont(.footnote, weight: urgency == nil ? nil : .semibold)
                        .foregroundStyle(statusColor)
                }
                // At accessibility sizes the numeral would squeeze the name, so it joins the text.
                if typeSize.isAccessibilitySize { RestDays(bag: bag, isInline: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if !typeSize.isAccessibilitySize { RestDays(bag: bag) }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityValue(bag.state.title)
        .alignmentGuide(.listRowSeparatorLeading) { [offset = typeSize.isAccessibilitySize ? 0 : thumbnail + 12] in $0[.leading] + offset }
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
    /// The bag's main next step on a leading swipe, the rest on a trailing swipe, and all of them on a long press.
    func bagActions(for bag: Bag) -> some View {
        let actions = BagAction.available(for: bag.state)
        return swipeActions(edge: .leading) {
            if let first = actions.first, !first.isDestructive {
                BagActionButton(action: first, bag: bag).accentFillTint()
            }
        }
        .swipeActions(edge: .trailing) {
            ForEach(actions.dropFirst().reversed()) { action in
                BagActionButton(action: action, bag: bag, isSwipe: true)
                    .tint(action.isDestructive ? .red : action == .freeze ? BagState.frozen.color : .gray)
            }
        }
        .contextMenu {
            ForEach(actions) { BagActionButton(action: $0, bag: bag) }
        }
    }
}

/// A line under a large title that summarizes the list. It lines up with the title, which a navigation subtitle can't be styled to do.
private struct ListSummary: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let text: Text

    var body: some View {
        text
            .brandFont(.subheadline)
            .foregroundStyle(Color.inkMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
            // Pulls the line up to the title. Large text fills the row, so there it would be cut off.
            .padding(.top, typeSize.isAccessibilitySize ? 0 : -12)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .accessibilityIdentifier("list-summary")
    }
}
