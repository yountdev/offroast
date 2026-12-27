import OSLog
import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    @Environment(\.dismiss) private var dismiss
    let initial: Bag
    @State private var notes: [BagNote] = []

    /// The store's copy, so actions taken here or in the list show up right away.
    private var bag: Bag { store.bags.first { $0.id == initial.id } ?? initial }
    private var isDeleted: Bool { store.lastChange?.action == .delete && store.lastChange?.before.id == initial.id }
    private var actions: [BagAction] { BagAction.available(for: bag.state) }

    var body: some View {
        List {
            PhotoSection(bag: bag)

            Section {
                LabeledContent("State") {
                    HStack(spacing: 6) {
                        StateDot(state: bag.state)
                        Text(bag.state.title)
                    }
                }
                if let summary = BagStatus.summary(for: bag) {
                    LabeledContent("Status", value: summary)
                }
                if let roaster = bag.roaster {
                    LabeledContent("Roaster", value: roaster.name)
                }
                if let roastDate = bag.roastDate.flatMap(Self.parseDate) {
                    LabeledContent("Roasted", value: roastDate, format: .dateTime.month().day().year())
                }
                if let openedOn = bag.openedOn.flatMap(Self.parseDate) {
                    LabeledContent("Opened", value: openedOn, format: .dateTime.month().day().year())
                }
                if let emptiedOn = bag.emptiedOn.flatMap(Self.parseDate) {
                    LabeledContent("Finished", value: emptiedOn, format: .dateTime.month().day().year())
                }
                LabeledContent("Amount", value: Measurement(value: Double(bag.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated, usage: .asProvided))
                if bag.caffeine != .regular {
                    LabeledContent("Caffeine", value: [bag.caffeine.title, bag.decafMethod].compactMap(\.self).formatted(.list(type: .and, width: .narrow)))
                }
            }

            let place = [bag.origin?.name, bag.region, bag.producer, bag.farm].compactMap(\.self)
            if !place.isEmpty || !bag.processing.isEmpty || !bag.varietals.isEmpty {
                Section("Coffee") {
                    if !place.isEmpty {
                        LabeledContent("Origin", value: place.formatted(.list(type: .and, width: .narrow)))
                    }
                    if !bag.processing.isEmpty {
                        LabeledContent("Process", value: bag.processing.map(\.name).formatted(.list(type: .and, width: .narrow)))
                    }
                    if !bag.varietals.isEmpty {
                        LabeledContent("Variety", value: bag.varietals.map(\.name).formatted(.list(type: .and, width: .narrow)))
                    }
                }
            }

            if !bag.tastingNotes.isEmpty {
                Section("Tasting notes") {
                    FlowLayout(spacing: 8) {
                        ForEach(bag.tastingNotes) { note in
                            Text(note.name)
                                .font(.subheadline)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(note.familyColor.opacity(0.18), in: .capsule)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }

            if !notes.isEmpty {
                Section("Notes") {
                    ForEach(notes) { Text($0.body) }
                }
            }
        }
        .animation(.default, value: bag)
        .navigationTitle(bag.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Actions", systemImage: "ellipsis") {
                    ForEach(actions.dropFirst()) { BagActionButton(action: $0, bag: bag) }
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            VStack(spacing: 8) {
                UndoBannerSlot()
                if let primary = actions.first, !primary.isDestructive {
                    Button {
                        bagAction(primary, bag)
                    } label: {
                        Label(primary.title, systemImage: primary.systemImage)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.glassProminent)
                    .controlSize(.large)
                    .padding(.horizontal)
                }
            }
        }
        .onChange(of: isDeleted) { _, deleted in
            if deleted { dismiss() }
        }
        .task(id: initial.id) { await load() }
    }

    private func load() async {
        // `async let` doesn't carry typed throws, so this catch is untyped.
        do {
            async let fresh = session.client.bag(initial.id)
            async let loadedNotes = session.client.notes(for: initial.id)
            store.replace(try await fresh)
            notes = try await loadedNotes
        } catch let error as APIError {
            session.handle(error)
        } catch {
            Log.app.error("Loading bag \(initial.id) failed: \(error)")
        }
    }

    private static func parseDate(_ value: String) -> Date? {
        try? Date(value, strategy: Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let result = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? result.width, height: result.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(width: bounds.width, subviews: subviews)
        for (subview, point) in zip(subviews, result.points) {
            subview.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: .unspecified)
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (points: [CGPoint], width: CGFloat, height: CGFloat) {
        var points: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0, maxX: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            points.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            maxX = max(maxX, x - spacing)
            rowHeight = max(rowHeight, size.height)
        }
        return (points, maxX, y + rowHeight)
    }
}
