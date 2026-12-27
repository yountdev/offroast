import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @State var bag: Bag
    @State private var notes: [BagNote] = []

    var body: some View {
        List {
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
                LabeledContent("Amount", value: Measurement(value: Double(bag.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated))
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
        .navigationTitle(bag.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: bag.id) { await load() }
    }

    private func load() async {
        // `async let` doesn't carry typed throws, so this catch is untyped.
        do {
            async let fresh = session.client.bag(bag.id)
            async let loadedNotes = session.client.notes(for: bag.id)
            bag = try await fresh
            notes = try await loadedNotes
            store.replace(bag)
        } catch let error as APIError {
            session.handle(error)
        } catch {}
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
