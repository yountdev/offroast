import OSLog
import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    let initial: Bag
    @State private var notes: [BagNote] = []
    @State private var isEditing = false

    /// The store's copy, so actions taken here or in the list show up right away.
    private var bag: Bag { store.bags.first { $0.id == initial.id } ?? initial }
    private var isDeleted: Bool { store.lastChange?.action == .delete && store.lastChange?.before.id == initial.id }
    /// The navigation bar cuts off long names, so those also start the page.
    private var showsFullTitle: Bool { bag.title.count > (typeSize.isAccessibilitySize ? 12 : 24) }
    private var actions: [BagAction] { BagAction.available(for: bag.state) }

    var body: some View {
        List {
            Group {
                // The bag's state and its next step come first, so they're on screen without scrolling.
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        if showsFullTitle {
                            Text(bag.title)
                                .brandFont(.title2, weight: .bold)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityAddTraits(.isHeader)
                        }
                        RestSummary(bag: bag, showLevel: store.stats?.settings.showRoastLevel ?? true)
                    }
                    .listRowSeparator(.hidden, edges: .bottom)
                    if let primary = actions.first, !primary.isDestructive {
                        Button {
                            bagAction(primary, bag)
                        } label: {
                            Label(primary.title, systemImage: primary.systemImage)
                                .brandFont(.body, weight: .semibold)
                                .frame(maxWidth: .infinity)
                                .foregroundStyle(.onAccent)
                        }
                        .buttonStyle(.borderedProminent)
                        .buttonBorderShape(.capsule)
                        .controlSize(.large)
                        .accentFillTint()
                        .listRowSeparator(.hidden, edges: .top)
                        .accessibilityIdentifier("primary-action")
                    }
                }

                if bag.imageKey != nil {
                    PhotoSection(bag: bag)
                }

                Section(titled: "Details") {
                    if let roaster = bag.roaster {
                        LabeledContent("Roaster", value: roaster.name)
                    }
                    if let roastDate = bag.roastDate.flatMap(Self.parseDate) {
                        LabeledContent("Roasted", value: roastDate, format: .dateTime.month().day().year())
                    }
                    if store.stats?.settings.showRoastLevel ?? true, let level = bag.roastLevel.flatMap(RoastLevel.init(rawValue:)) {
                        LabeledContent("Roast Level", value: level.title)
                    }
                    if let openedOn = bag.openedOn.flatMap(Self.parseDate) {
                        LabeledContent("Opened", value: openedOn, format: .dateTime.month().day().year())
                    }
                    if let emptiedOn = bag.emptiedOn.flatMap(Self.parseDate) {
                        LabeledContent("Finished", value: emptiedOn, format: .dateTime.month().day().year())
                    }
                    LabeledContent("Weight", value: Measurement(value: Double(bag.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated, usage: .asProvided))
                    if bag.caffeine != .regular {
                        LabeledContent("Caffeine", value: [bag.caffeine.title, bag.decafMethod].compactMap(\.self).formatted(.list(type: .and, width: .narrow)))
                    }
                }

                let place = [bag.origin?.name, bag.region, bag.producer, bag.farm].compactMap(\.self)
                if !place.isEmpty || !bag.processing.isEmpty || !bag.varietals.isEmpty {
                    Section(titled: "Coffee") {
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

                if let link = bag.productUrl.flatMap(URL.init(string:)), let host = link.host() {
                    Section {
                        Link(destination: link) {
                            HStack(spacing: 8) {
                                Label {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Product Page")
                                        Text(host.replacingOccurrences(of: "www.", with: ""))
                                            .brandFont(.footnote)
                                            .foregroundStyle(Color.inkMuted)
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.7)
                                    }
                                } icon: {
                                    Image(systemName: "safari")
                                }
                                .labelStyle(RoomyLabelStyle())
                                Spacer(minLength: 0)
                                Image(systemName: "arrow.up.forward")
                                    .brandFont(.footnote, weight: .semibold)
                                    .foregroundStyle(Color.inkMuted)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                }

                TastingNotesSection(bag: bag)

                NotesSection(bag: bag, notes: $notes)

                // Without a photo, adding one is a small row at the end instead of an empty box at the top.
                if bag.imageKey == nil {
                    PhotoSection(bag: bag)
                }
            }
            .warmRows()
        }
        .listSectionSpacing(24)
        .inlineTitleSpacing()
        .warmBackground()
        .animation(.default, value: bag)
        .navigationTitle(bag.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Edit") { isEditing = true }
                    .accessibilityIdentifier("edit-bag")
            }
            ToolbarItem(placement: .primaryAction) {
                Menu("Actions", systemImage: "ellipsis") {
                    ForEach(actions.dropFirst()) { BagActionButton(action: $0, bag: bag) }
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            UndoBannerSlot()
        }
        .sheet(isPresented: $isEditing) {
            EditBagView(bag: bag)
        }
        .onChange(of: isDeleted) { _, deleted in
            if deleted { dismiss() }
        }
        .task(id: initial.id) { await load() }
        .onChange(of: notes) { _, notes in store.cacheNotes(notes, for: initial.id) }
    }

    private func load() async {
        if notes.isEmpty { notes = store.cachedNotes(for: initial.id) }
        // `async let` doesn't carry typed throws, so this catch is untyped.
        do {
            async let fresh = session.client.bag(initial.id)
            async let loadedNotes = session.client.notes(for: initial.id)
            store.replace(try await fresh)
            notes = try await loadedNotes
        } catch let error as APIError {
            // Offline, the cached bag and notes stay on screen.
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

/// The bag's state and how long it has rested, with the days as the page's one hero numeral (DESIGN.md).
private struct RestSummary: View {
    let bag: Bag
    var showLevel = true
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var isExplaining = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            summary
            if let ruler = RestRuler(bag: bag, showLevel: showLevel) {
                RestRulerView(ruler: ruler)
                    .overlay(alignment: .bottomTrailing) {
                        Button("About Rest Windows", systemImage: "info.circle") { isExplaining = true }
                            .labelStyle(.iconOnly)
                            .buttonStyle(.borderless)
                            .frame(width: RestRulerView.infoWidth, height: 44, alignment: .trailing)
                            .contentShape(.rect)
                            .accessibilityIdentifier("rest-info")
                    }
                    .sheet(isPresented: $isExplaining) { RestWindowsInfo() }
            }
        }
        .padding(.vertical, 4)
    }

    private var summary: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        return layout {
            VStack(alignment: .leading, spacing: 6) {
                StateChip(state: bag.state)
                // Sealed bags say the same thing as the numeral, so only the other states get a line.
                if bag.state != .sealed, let summary = BagStatus.summary(for: bag) {
                    Text(summary)
                        .brandFont(.subheadline)
                        .foregroundStyle(Color.inkMuted)
                }
            }
            if !dynamicTypeSize.isAccessibilitySize { Spacer(minLength: 0) }
            if let days = bag.daysRested {
                VStack(alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .trailing, spacing: 0) {
                    Text(days, format: .number)
                        .brandFont(.largeTitle, weight: .bold)
                        .monospacedDigit()
                    Text(days == 1 ? "day rested" : "days rested")
                        .brandFont(.subheadline)
                        .foregroundStyle(Color.inkMuted)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

