import SwiftUI

/// Suggests Rewind when the website would offer it, or shows the 30-day unlock progress before then.
/// Closing it hides it on Stats; Settings, App Preferences still opens it.
struct RewindPrompt: View {
    var isDismissable = true

    @Environment(BagStore.self) private var store
    @AppStorage("rewindDismissed") private var dismissedYear = 0
    @AppStorage("rewindLockedDismissed") private var dismissedLocked = false
    @State private var shown: Shown?

    private struct Shown: Identifiable {
        let id: Int
    }

    private var prompt: RewindPromptKind? {
        RewindPromptKind.resolve(
            bags: store.bags,
            enabled: store.stats?.settings.showsRewind ?? true,
            today: LocalDate.today,
            isDismissable: isDismissable,
            dismissedYear: dismissedYear,
            dismissedLocked: dismissedLocked
        )
    }

    var body: some View {
        if let prompt {
            Section {
                HStack(spacing: 12) {
                    Button {
                        switch prompt {
                        case .offer(let offer):
                            shown = Shown(id: offer.year)
                        case .locked:
                            shown = Shown(id: Rewind.year(for: LocalDate.today))
                        }
                    } label: {
                        Label {
                            switch prompt {
                            case .offer(let offer):
                                Text(offer.title).brandFont(.body, weight: .semibold)
                                Text("Your year in coffee").foregroundStyle(Color.inkMuted)
                            case .locked(let lock):
                                Text("Yearly Rewind").brandFont(.body, weight: .semibold)
                                if let remaining = lock.daysRemaining {
                                    Text("Unlocks in \(Rewind.plural(remaining, "day"))").foregroundStyle(
                                        Color.inkMuted)
                                } else {
                                    Text("Add a bag with a roast date to start the clock").foregroundStyle(
                                        Color.inkMuted)
                                }
                            }
                        } icon: {
                            Image(systemName: prompt.icon)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(.rect)
                    }
                    .accessibilityIdentifier("rewind")
                    if isDismissable {
                        Button {
                            withAnimation {
                                switch prompt {
                                case .offer(let offer):
                                    dismissedYear = offer.year
                                case .locked:
                                    dismissedLocked = true
                                }
                            }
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

nonisolated enum RewindPromptKind: Equatable, Sendable {
    case offer(Rewind.Offer)
    case locked(RewindLock)

    var icon: String {
        switch self {
        case .offer: "sparkles"
        case .locked: "lock"
        }
    }

    static func resolve(
        bags: [Bag],
        enabled: Bool,
        today: String,
        isDismissable: Bool = true,
        dismissedYear: Int = 0,
        dismissedLocked: Bool = false
    ) -> Self? {
        guard enabled else { return nil }
        if let offer = Rewind.offer(bags: bags, enabled: true, today: today) {
            guard !isDismissable || dismissedYear != offer.year else { return nil }
            return .offer(offer)
        }
        if let lock = RewindLock(bags: bags, today: LocalDate.parse(today) ?? .now), lock.isLocked {
            guard !isDismissable || !dismissedLocked else { return nil }
            return .locked(lock)
        }
        return nil
    }
}
