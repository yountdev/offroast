import SwiftUI

/// Bags deleted in the last 30 days, like Photos' Recently Deleted.
struct RecentlyDeletedView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State private var bags: [DeletedBag] = []
    @State private var hasLoaded = false
    @State private var restoring: Set<DeletedBag.ID> = []
    @State private var error: String?

    var body: some View {
        List {
            Group {
                if !bags.isEmpty {
                    Section {
                        ForEach(bags) { bag in
                            row(bag)
                        }
                    } footer: {
                        SectionNote("Deleted bags are kept for \(DeletedBag.keptDays) days, then removed for good.")
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if !hasLoaded, error == nil {
                ProgressView()
            } else if let error, bags.isEmpty {
                ContentUnavailableView {
                    EmptyTitle("Couldn't Load Deleted Bags", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error).foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                } actions: {
                    Button("Try Again") { Task { await load() } }
                }
            } else if bags.isEmpty {
                ContentUnavailableView {
                    EmptyTitle("No Recently Deleted Bags", systemImage: "trash")
                } description: {
                    Text("Bags you delete stay here for \(DeletedBag.keptDays) days.").foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                }
            }
        }
        .animation(.default, value: bags)
        .inlineTitleSpacing()
        .navigationTitle("Recently Deleted")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .alert("Couldn't Restore Bag", isPresented: Binding(get: { error != nil && !bags.isEmpty }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func row(_ bag: DeletedBag) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(bag.title)
                    .brandFont(.headline)
                if !bag.details.isEmpty {
                    Text(bag.details)
                        .brandFont(.subheadline)
                        .foregroundStyle(Color.inkMuted)
                }
                if let days = bag.daysLeft() {
                    Text(days == 1 ? "1 day left" : "\(days) days left")
                        .brandFont(.footnote)
                        .foregroundStyle(days <= 3 ? AnyShapeStyle(Color.danger) : AnyShapeStyle(Color.inkMuted))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                restore(bag)
            } label: {
                if restoring.contains(bag.id) {
                    ProgressView()
                } else {
                    Text("Restore")
                        .brandFont(.subheadline, weight: .semibold)
                }
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .disabled(restoring.contains(bag.id))
            .accessibilityLabel("Restore \(bag.fullTitle)")
        }
        .accessibilityElement(children: .contain)
        .swipeActions(edge: .trailing) {
            Button("Restore", systemImage: "arrow.uturn.backward") { restore(bag) }
                .tint(.accentColor)
        }
    }

    private func load() async {
        do throws(APIError) {
            bags = try await session.client.deletedBags()
            error = nil
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
        hasLoaded = true
    }

    private func restore(_ bag: DeletedBag) {
        restoring.insert(bag.id)
        Task {
            defer { restoring.remove(bag.id) }
            do throws(APIError) {
                try await session.client.restoreBag(bag.id)
                bags.removeAll { $0.id == bag.id }
                AccessibilityNotification.Announcement(String(localized: "Restored \(bag.fullTitle)")).post()
                try? await store.sync(using: session.client)
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
