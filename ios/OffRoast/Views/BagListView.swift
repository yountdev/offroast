import SwiftUI

struct BagListView: View {
    @Environment(SessionStore.self) private var session
    @State private var bags: [Bag] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var adding = false

    private let order: [BagState] = [.open, .sealed, .frozen]

    var body: some View {
        NavigationStack {
            List {
                ForEach(order, id: \.self) { state in
                    let group = bags.filter { $0.state == state }
                    if !group.isEmpty {
                        Section(state.title) {
                            ForEach(group) { bag in
                                NavigationLink(value: bag) { BagRow(bag: bag) }
                            }
                        }
                    }
                }
            }
            .overlay {
                if let error, bags.isEmpty {
                    ContentUnavailableView("Couldn't load bags", systemImage: "wifi.exclamationmark", description: Text(error))
                } else if loaded && bags.allSatisfy({ $0.state == .empty }) {
                    ContentUnavailableView("No bags yet", systemImage: "cup.and.saucer", description: Text("Add the coffee you have on hand."))
                }
            }
            .navigationTitle("Bags")
            .navigationDestination(for: Bag.self) { BagDetailView(bag: $0) }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add bag", systemImage: "plus") { adding = true }
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                }
            }
            .sheet(isPresented: $adding) {
                AddBagView { bag in bags.insert(bag, at: 0) }
            }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func load() async {
        do {
            bags = try await session.client.bags()
            error = nil
        } catch {
            self.error = error.localizedDescription
            session.handle(error)
        }
        loaded = true
    }
}

struct BagRow: View {
    let bag: Bag

    var body: some View {
        HStack(spacing: 12) {
            Circle()
                .fill(Theme.color(for: bag.state))
                .frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(bag.title).font(.headline)
                Text(subtitle).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
            if let days = dayCount {
                Text(days).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        [bag.roaster?.name, bag.origin?.name, bag.caffeine == .regular ? nil : bag.caffeine.title]
            .compactMap { $0 }
            .joined(separator: ", ")
    }

    private var dayCount: String? {
        switch bag.state {
        case .open: bag.daysOpen.map { "Open \($0)d" }
        case .sealed: bag.daysRested.map { "\($0)d off roast" }
        case .frozen: bag.daysFrozen.map { "Frozen \($0)d" }
        case .empty: nil
        }
    }
}
