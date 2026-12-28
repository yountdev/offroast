import OSLog
import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.bagAction) private var bagAction
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var photoError: String?
    let initial: Bag
    @State private var notes: [BagNote] = []
    @State private var isEditing = false

    /// The store's copy, so actions taken here or in the list show up right away.
    private var bag: Bag { store.bags.first { $0.id == initial.id } ?? initial }
    private var isDeleted: Bool { store.lastChange?.action == .delete && store.lastChange?.before.id == initial.id }
    private var actions: [BagAction] { BagAction.available(for: bag.state) }

    var body: some View {
        List {
            Group {
                // What the bag is, then its next step, so both are on screen without scrolling.
                Section {
                    header
                        .listRowSeparator(.hidden)
                    RestSummary(bag: bag, showLevel: store.stats?.settings.showRoastLevel ?? true)
                        .listRowSeparator(.hidden)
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
                } footer: {
                    if let photoError {
                        SectionNote(error: photoError)
                    }
                }

                TastingNotesSection(bag: bag)

                details

                NotesSection(bag: bag, notes: $notes)
            }
            .warmRows()
        }
        .listSectionSpacing(.compact)
        .inlineTitleSpacing()
        .warmBackground()
        .animation(.default, value: bag)
        .navigationTitle(bag.title)
        .navigationBarTitleDisplayMode(.inline)
        // The page starts with the name, so the bar doesn't repeat it.
        .toolbar(removing: .title)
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

    private var header: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        return layout {
            PhotoButton(bag: bag, error: $photoError)
            VStack(alignment: .leading, spacing: 4) {
                Text(bag.title)
                    .brandFont(.title2, weight: .bold)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let roaster = bag.roaster {
                    Text(roaster.name)
                        .brandFont(.body)
                        .foregroundStyle(Color.inkMuted)
                }
                HStack(spacing: 8) {
                    StateChip(state: bag.state)
                    // Sealed bags say the same thing as the days rested, so only the other states get a line.
                    if bag.state != .sealed, let summary = BagStatus.summary(for: bag) {
                        Text(summary)
                            .brandFont(.subheadline)
                            .foregroundStyle(Color.inkMuted)
                    }
                }
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
    }

    /// One list of facts, a row each, as the website's Details panel has them.
    private var details: some View {
        Section(titled: "Details") {
            row("Origin", bag.origin?.name)
            row("Region", bag.region)
            row("Producer", bag.producer)
            row("Farm or Station", bag.farm)
            row("Process", names(bag.processing))
            row("Variety", names(bag.varietals))
            if store.stats?.settings.showRoastLevel ?? true {
                row("Roast Level", bag.roastLevel.flatMap(RoastLevel.init(rawValue:)).map(\.title))
            }
            row("Roasted", date(bag.roastDate))
            row("Opened", date(bag.openedOn))
            row("Finished", date(bag.emptiedOn))
            row("Weight", Measurement(value: Double(bag.amountG), unit: UnitMass.grams).formatted(.measurement(width: .abbreviated, usage: .asProvided)))
            if bag.caffeine != .regular {
                row("Caffeine", [bag.caffeine.title, bag.decafMethod].compactMap(\.self).joined(separator: ", "))
            }
            if let link = bag.productUrl.flatMap(URL.init(string:)), let host = link.host() {
                Link(destination: link) {
                    LabeledContent {
                        HStack(spacing: 4) {
                            Text(host.replacingOccurrences(of: "www.", with: ""))
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                            Image(systemName: "arrow.up.forward")
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(.tint)
                    } label: {
                        Text("Product Page").foregroundStyle(Color.primary)
                    }
                }
            }
        }
    }

    @ViewBuilder private func row(_ title: LocalizedStringKey, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            LabeledContent(title, value: value)
        }
    }

    private func names(_ tags: [Tag]) -> String {
        tags.map(\.name).joined(separator: ", ")
    }

    private func date(_ value: String?) -> String? {
        value.flatMap(Self.parseDate)?.formatted(.dateTime.month().day().year())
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
    @State private var isExplaining = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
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

    @ViewBuilder private var summary: some View {
        if let days = bag.daysRested {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(days, format: .number)
                    .brandFont(.largeTitle, weight: .bold)
                    .monospacedDigit()
                Text(days == 1 ? "day rested" : "days rested")
                    .brandFont(.subheadline)
                    .foregroundStyle(Color.inkMuted)
            }
            .accessibilityElement(children: .combine)
        }
    }
}


