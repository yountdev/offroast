import SwiftUI

extension View {
    /// Adds the Rewind button when the website would offer Rewind.
    func offersRewind() -> some View {
        modifier(RewindOffering())
    }
}

private struct RewindOffering: ViewModifier {
    @Environment(BagStore.self) private var store
    @State private var shown: Shown?

    private struct Shown: Identifiable {
        let id: Int
    }

    private var offer: Rewind.Offer? {
        Rewind.offer(bags: store.bags, enabled: store.stats?.settings.rewindEnabled ?? true, today: LocalDate.today)
    }

    func body(content: Content) -> some View {
        content
            .toolbar {
                if let offer {
                    ToolbarItem(placement: .primaryAction) {
                        Button(offer.title) { shown = Shown(id: offer.year) }
                            .accessibilityIdentifier("rewind")
                    }
                }
            }
            .fullScreenCover(item: $shown) { shown in
                NavigationStack {
                    RewindView(year: shown.id)
                }
                .handlesBagActions()
            }
    }
}
