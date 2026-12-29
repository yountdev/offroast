import SwiftUI

/// Suggests Rewind when the website would offer it. Closing it hides it until next year's;
/// Settings, App Preferences still opens it.
struct RewindPrompt: View {
    var isDismissable = true

    @Environment(BagStore.self) private var store
    @AppStorage("rewindDismissed") private var dismissedYear = 0
    @State private var shown: Shown?

    private struct Shown: Identifiable {
        let id: Int
    }

    private var offer: Rewind.Offer? {
        Rewind.offer(bags: store.bags, enabled: store.stats?.settings.rewindEnabled ?? true, today: LocalDate.today)
    }

    var body: some View {
        if let offer, !isDismissable || dismissedYear != offer.year {
            Section {
                HStack(spacing: 12) {
                    Button {
                        shown = Shown(id: offer.year)
                    } label: {
                        Label {
                            Text(offer.title).brandFont(.body, weight: .semibold)
                            Text("Your year in coffee").foregroundStyle(Color.inkMuted)
                        } icon: {
                            Image(systemName: "sparkles")
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(.rect)
                    }
                    .accessibilityIdentifier("rewind")
                    if isDismissable {
                        Button {
                            withAnimation { dismissedYear = offer.year }
                        } label: {
                            Image(systemName: "xmark")
                                .foregroundStyle(Color.inkMuted)
                                .frame(minWidth: 44, minHeight: 44)
                                .contentShape(.rect)
                        }
                        .accessibilityLabel("Dismiss")
                    }
                }
                .buttonStyle(.borderless)
                .tint(.primary)
                // On the row, not the Section: a Section hands its modifiers to every row.
                .fullScreenCover(item: $shown) { shown in
                    NavigationStack {
                        RewindView(year: shown.id)
                    }
                    .handlesBagActions()
                }
            }
        }
    }
}
