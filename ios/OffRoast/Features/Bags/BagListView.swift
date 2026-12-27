import SwiftUI

struct BagListView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store

    enum Filter: Hashable, CaseIterable {
        case onHand, open, sealed, frozen, finished

        var title: LocalizedStringResource {
            switch self {
            case .onHand: "On hand"
            case .open: "Open"
            case .sealed: "Sealed"
            case .frozen: "Frozen"
            case .finished: "Finished"
            }
        }

        var emptyHint: LocalizedStringResource {
            switch self {
            case .onHand: "Add the coffee you have on hand."
            case .open: "Bags you open show up here."
            case .sealed: "Bags waiting to be opened show up here."
            case .frozen: "Bags you freeze show up here."
            case .finished: "Bags you finish show up here."
            }
        }

        func includes(_ bag: Bag) -> Bool {
            switch self {
            case .onHand: bag.isOnHand
            case .open: bag.state == .open
            case .sealed: bag.state == .sealed
            case .frozen: bag.state == .frozen
            case .finished: bag.state == .empty
            }
        }
    }

    @State private var filter = Filter.onHand
    @State private var isAdding = false
    @State private var isConfirmingSignOut = false

    private static let sectionOrder: [BagState] = [.open, .sealed, .frozen, .empty]

    var body: some View {
        NavigationStack {
            List {
                Group {
                    ForEach(Self.sectionOrder, id: \.self) { state in
                        let group = store.bags.filter { $0.state == state && filter.includes($0) }
                        if !group.isEmpty {
                            Section(state.title) {
                                ForEach(group) { bag in
                                    NavigationLink(value: bag) { BagRow(bag: bag) }
                                        .accessibilityIdentifier("bag-row")
                                        .bagActions(for: bag)
                                }
                            }
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .animation(.default, value: store.bags)
            .overlay { emptyState }
            .safeAreaBar(edge: .top) {
                Picker("Show", selection: $filter) {
                    ForEach(Filter.allCases, id: \.self) { Text($0.title) }
                }
                .pickerStyle(.tabs)
                .padding(.horizontal)
            }
            .safeAreaBar(edge: .bottom) { UndoBannerSlot() }
            .navigationTitle("Bags")
            .navigationDestination(for: Bag.self) { BagDetailView(initial: $0) }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add Bag", systemImage: "plus") { isAdding = true }
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button("Sign Out", systemImage: "rectangle.portrait.and.arrow.right") {
                        isConfirmingSignOut = true
                    }
                    .confirmationDialog("Sign out of Off Roast?", isPresented: $isConfirmingSignOut, titleVisibility: .visible) {
                        Button("Sign Out", role: .destructive) { Task { await session.signOut() } }
                    }
                }
            }
            .sheet(isPresented: $isAdding) {
                AddBagView()
            }
            .navigationSubtitle(subtitle)
            .refreshable { await refresh() }
            .task { await refresh() }
        }
        .handlesBagActions()
    }

    @ViewBuilder private var emptyState: some View {
        let visible = store.bags.filter(filter.includes)
        if visible.isEmpty, let error = store.lastError {
            ContentUnavailableView {
                Label("Couldn't Load Bags", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error.localizedDescription)
            } actions: {
                Button("Try Again") { Task { await refresh() } }
            }
        } else if visible.isEmpty, store.hasLoaded {
            if filter == .onHand {
                ContentUnavailableView {
                    Label("No Bags Yet", systemImage: "cup.and.saucer")
                } description: {
                    Text("Add the coffee you have on hand.")
                } actions: {
                    Button("Add Bag") { isAdding = true }
                        .buttonStyle(.glassProminent)
                        .foregroundStyle(Color.onAccent)
                }
            } else {
                ContentUnavailableView {
                    Label("No \(filter.title) Bags", systemImage: "line.3.horizontal.decrease")
                } description: {
                    Text(filter.emptyHint)
                }
            }
        }
    }

    /// Says when the list is from the cache, and how old it is.
    private var subtitle: Text {
        guard store.isOffline, !store.bags.isEmpty else { return Text(verbatim: "") }
        if let synced = store.lastSynced {
            return Text("Offline, updated \(synced, format: .relative(presentation: .named))")
        }
        return Text("Offline")
    }

    private func refresh() async {
        do throws(APIError) {
            try await store.sync(using: session.client)
        } catch {
            session.handle(error)
        }
    }
}

struct BagRow: View {
    let bag: Bag
    @ScaledMetric(relativeTo: .headline) private var thumbnail = 44.0

    var body: some View {
        HStack(spacing: 12) {
            BagPhoto(bag: bag, cornerRadius: 8)
                .frame(width: thumbnail, height: thumbnail)
                .overlay(alignment: .bottomTrailing) {
                    StateDot(state: bag.state)
                        .padding(2)
                        .background(Color.surface, in: .circle)
                        .offset(x: 4, y: 4)
                }
                .accessibilityHidden(true)
            // Status sits on the trailing edge when it fits, and below the name when it doesn't.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    details(withSummary: false)
                    Spacer(minLength: 0)
                    summary
                }
                details(withSummary: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(bag.state.title)
        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + thumbnail + 12 }
    }

    private func details(withSummary: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(bag.title)
                .font(.headline)
                .accessibilityIdentifier("bag-title")
            let subtitle = BagStatus.subtitle(for: bag)
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if withSummary { summary }
        }
        .fixedSize(horizontal: !withSummary, vertical: false)
    }

    @ViewBuilder private var summary: some View {
        if let summary = BagStatus.summary(for: bag) {
            Text(summary)
                .font(.subheadline.monospacedDigit())
                .foregroundStyle(.secondary)
                .fixedSize()
        }
    }
}

private extension View {
    /// The bag's main next step on a leading swipe, the rest on a trailing swipe, and all of them on a long press.
    func bagActions(for bag: Bag) -> some View {
        let actions = BagAction.available(for: bag.state)
        return swipeActions(edge: .leading) {
            if let first = actions.first, !first.isDestructive {
                BagActionButton(action: first, bag: bag).tint(.accentFill)
            }
        }
        .swipeActions(edge: .trailing) {
            ForEach(actions.dropFirst().reversed()) { action in
                BagActionButton(action: action, bag: bag)
                    .tint(action.isDestructive ? .red : action == .freeze ? BagState.frozen.color : .gray)
            }
        }
        .contextMenu {
            ForEach(actions) { BagActionButton(action: $0, bag: bag) }
        }
    }
}
