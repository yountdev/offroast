import SwiftUI

struct BagDetailView: View {
    @Environment(SessionStore.self) private var session
    @State var bag: Bag
    @State private var notes: [BagNote] = []

    var body: some View {
        List {
            Section {
                LabeledContent("State") {
                    Label(bag.state.title, systemImage: "circle.fill")
                        .labelStyle(StateLabelStyle(color: Theme.color(for: bag.state)))
                }
                if let roaster = bag.roaster { LabeledContent("Roaster", value: roaster.name) }
                if let roastDate = bag.roastDate { LabeledContent("Roasted", value: roastDate) }
                if let days = bag.daysRested { LabeledContent("Off roast", value: "\(days) days") }
                LabeledContent("Amount", value: "\(bag.amountG) g")
                if bag.caffeine != .regular {
                    LabeledContent("Caffeine", value: [bag.caffeine.title, bag.decafMethod].compactMap { $0 }.joined(separator: ", "))
                }
            }

            let place = [bag.origin?.name, bag.region, bag.producer, bag.farm].compactMap { $0 }
            if !place.isEmpty || !bag.processing.isEmpty || !bag.varietals.isEmpty {
                Section("Coffee") {
                    if !place.isEmpty { LabeledContent("Origin", value: place.joined(separator: ", ")) }
                    if !bag.processing.isEmpty { LabeledContent("Process", value: bag.processing.map(\.name).joined(separator: ", ")) }
                    if !bag.varietals.isEmpty { LabeledContent("Variety", value: bag.varietals.map(\.name).joined(separator: ", ")) }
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
                                .background(Theme.color(forFamily: note.family).opacity(0.18), in: Capsule())
                        }
                    }
                    .padding(.vertical, 4)
                }
            }

            if !notes.isEmpty {
                Section("Notes") {
                    ForEach(notes) { note in Text(note.body) }
                }
            }
        }
        .navigationTitle(bag.title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do {
                async let fresh = session.client.bag(bag.id)
                async let loadedNotes = session.client.notes(bag.id)
                (bag, notes) = try await (fresh, loadedNotes)
            } catch {
                session.handle(error)
            }
        }
    }
}

private struct StateLabelStyle: LabelStyle {
    let color: Color
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon.foregroundStyle(color).imageScale(.small)
            configuration.title
        }
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? rows.width, height: rows.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let rows = arrange(width: bounds.width, subviews: subviews)
        for (index, point) in rows.points.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: .unspecified)
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (points: [CGPoint], width: CGFloat, height: CGFloat) {
        var points: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0, maxX: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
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
