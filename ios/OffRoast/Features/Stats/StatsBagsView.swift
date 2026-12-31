import SwiftUI

/// A place the Stats tab can lead.
enum StatsRoute: Hashable {
    case bags(BagFilter, title: String)
    case noteSettings
}

/// The bags behind one figure, grouped by state.
struct StatsBagsView: View {
    @Environment(BagStore.self) private var store
    let filter: BagFilter
    let title: String

    private var bags: [Bag] { store.bags.filter(filter.matches) }

    var body: some View {
        let bags = bags
        List {
            ForEach([BagState.open, .sealed, .frozen, .empty], id: \.self) { state in
                let group =
                    state == .empty
                    ? bags.filter { $0.state == state }.sorted { ($0.emptiedOn ?? "") > ($1.emptiedOn ?? "") }
                    : bags.filter { $0.state == state }.sorted(by: RestQueue.compareQueue)
                if !group.isEmpty {
                    Section(titled: Text(state.title), count: group.count) {
                        ForEach(group) { bag in
                            NavigationLink(value: bag) { BagRow(bag: bag) }
                                .accessibilityIdentifier("bag-row")
                                .bagActions(for: bag)
                        }
                    }
                }
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .warmBackground()
        .animation(.default, value: store.bags)
        .overlay {
            if bags.isEmpty {
                ContentUnavailableView { EmptyTitle("No Bags", systemImage: "square.stack") }
            }
        }
        .overlay(alignment: .bottom) { UndoBannerSlot() }
        .navigationTitle(title)
        .toolbarTitleDisplayMode(.inline)
    }
}
