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

    private static let sectionOrder: [BagState] = [.open, .sealed, .frozen, .empty]

    var body: some View {
        NavigationStack {
            List {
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
                    Button("Add bag", systemImage: "plus") { isAdding = true }
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                        Task { await session.signOut() }
                    }
                }
            }
            .sheet(isPresented: $isAdding) {
                AddBagView()
            }
            .refreshable { await refresh() }
            .task { await refresh() }
        }
        .handlesBagActions()
    }

    @ViewBuilder private var emptyState: some View {
        let visible = store.bags.filter(filter.includes)
        if visible.isEmpty, let error = store.lastError {
            ContentUnavailableView {
                Label("Couldn't load bags", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error.localizedDescription)
            } actions: {
                Button("Try again") { Task { await refresh() } }
            }
        } else if visible.isEmpty, store.hasLoaded {
            if filter == .onHand {
                ContentUnavailableView("No bags yet", systemImage: "cup.and.saucer", description: Text("Add the coffee you have on hand."))
            } else {
                ContentUnavailableView("No \(filter.title) bags", systemImage: "line.3.horizontal.decrease")
            }
        }
    }

    private func refresh() async {
        do throws(APIError) {
            try await store.refresh(using: session.client)
        } catch {
            session.handle(error)
        }
    }
}

struct BagRow: View {
    let bag: Bag

    var body: some View {
        HStack(spacing: 12) {
            StateDot(state: bag.state)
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
            }
            Spacer(minLength: 8)
            if let summary = BagStatus.summary(for: bag) {
                Text(summary)
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(bag.state.title)
    }
}

private extension View {
    /// The bag's main next step on a leading swipe, the rest on a trailing swipe, and all of them on a long press.
    func bagActions(for bag: Bag) -> some View {
        let actions = BagAction.available(for: bag.state)
        return swipeActions(edge: .leading) {
            if let first = actions.first, !first.isDestructive {
                BagActionButton(action: first, bag: bag).tint(.accentColor)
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
