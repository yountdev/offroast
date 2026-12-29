import SwiftUI

/// When a bag was roasted, opened, frozen, thawed and finished, like the website's History. Tap an entry to correct it.
struct BagHistorySection: View {
    let bag: Bag
    @ScaledMetric(relativeTo: .subheadline) private var chipColumn = 80
    @State private var editing: HistoryEntry?

    private var entries: [HistoryEntry] {
        let frozenFromOpen = bag.state == .frozen && bag.freezes?.first { $0.endedOn == nil }?.stateBefore == .open
        var entries = (bag.freezes ?? []).map(HistoryEntry.freeze)
        if bag.openedOn != nil || bag.state == .open || bag.state == .empty || frozenFromOpen { entries.append(.opened) }
        if bag.state == .empty { entries.append(.finished) }
        entries.sort { sortKey($0) < sortKey($1) }
        // A roast date alone isn't a history: the top of the page already shows it.
        if bag.roastDate != nil, !entries.isEmpty { entries.insert(.roasted, at: 0) }
        return entries
    }

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if !entries.isEmpty {
            Section {
                let gaps = HistoryEntry.gaps(entries, in: bag)
                ForEach(entries) { entry in
                    Button {
                        editing = entry
                    } label: {
                        VStack(alignment: .leading, spacing: 8) {
                            // The website writes the days between two events on the line that divides them.
                            if let gap = gaps[entry.id] { detail(gap.text) }
                            row(entry)
                        }
                    }
                    .buttonStyle(.plain)
                    // Otherwise the divider under a row without a gap starts at the chip's text.
                    .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                    .accessibilityHint("Edit")
                }
                if bag.state != .empty, let open = bag.daysOpen, open > 0 {
                    detail(String(localized: "\(BagStatus.days(open)) open"))
                }
            } header: {
                SectionTitle(title: "History")
                    // On the header, not the Section: a Section hands its modifiers to every row.
                    .sheet(item: $editing) { entry in
                        if entry == .roasted {
                            EditBagView(bag: bag)
                        } else {
                            HistoryEditor(bag: bag, entry: entry)
                        }
                    }
            }
        }
    }

    private func row(_ entry: HistoryEntry) -> some View {
        LabeledContent {
            VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
                switch entry {
                case .roasted:
                    Text(day(bag.roastDate) ?? "")
                case .opened:
                    Text(day(bag.openedOn) ?? String(localized: "Add Date"))
                case .freeze(let freeze):
                    let end = day(freeze.endedOn) ?? String(localized: "now")
                    Text("\(day(freeze.startedOn) ?? freeze.startedOn) to \(end)")
                    if let count = length(freeze) { detail(BagStatus.days(count)) }
                case .finished:
                    Text(day(bag.emptiedOn) ?? String(localized: "Add Date"))
                }
            }
        } label: {
            Text(entry.title(for: bag))
                .brandFont(.subheadline, weight: .semibold)
                .foregroundStyle(entry.tone.foreground)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(entry.tone.background, in: .rect(cornerRadius: 4))
                // One column for the chips, centered in it as on the website. At large text the rows
                // stack, so the chip lines up with the dates instead.
                .frame(minWidth: typeSize.isAccessibilitySize ? nil : chipColumn)
        }
        .contentShape(.rect)
    }

    private func detail(_ text: String) -> some View {
        Text(text).brandFont(.footnote).foregroundStyle(Color.inkMuted)
    }

    private func day(_ value: String?) -> String? {
        value.flatMap(LocalDate.parse)?.formatted(.dateTime.month().day().year())
    }

    private func length(_ freeze: Freeze) -> Int? {
        guard let start = LocalDate.parse(freeze.startedOn) else { return nil }
        let end = freeze.endedOn.flatMap(LocalDate.parse) ?? Calendar.current.startOfDay(for: .now)
        return Calendar.current.dateComponents([.day], from: start, to: end).day
    }

    private func sortKey(_ entry: HistoryEntry) -> String {
        switch entry {
        case .roasted: bag.roastDate ?? ""
        case .opened: "\(bag.openedOn ?? "")0"
        case .freeze(let freeze): "\(freeze.startedOn)1"
        case .finished: "\(bag.emptiedOn ?? "9999-12-31")2"
        }
    }
}

nonisolated enum HistoryEntry: Identifiable, Hashable, Sendable {
    case roasted
    case opened
    case freeze(Freeze)
    case finished

    var id: String {
        switch self {
        case .roasted: "roasted"
        case .opened: "opened"
        case .freeze(let freeze): "freeze-\(freeze.id)"
        case .finished: "finished"
        }
    }

    /// Days from the end of one event to the start of the next, keyed by the later one. Before the bag is
    /// opened they count as rest, after it as time open. Time frozen is the freeze's own.
    static func gaps(_ entries: [HistoryEntry], in bag: Bag) -> [String: Gap] {
        var found: [String: Gap] = [:]
        var since: Date?
        var isOpen = false
        for entry in entries {
            let (start, end) = entry.span(in: bag)
            let startDate = start.flatMap(LocalDate.parse)
            if let since, let startDate, let days = Calendar.current.dateComponents([.day], from: since, to: startDate).day, days > 0 {
                found[entry.id] = Gap(days: days, isOpen: isOpen)
            }
            if entry == .opened, start != nil { isOpen = true }
            since = end.flatMap(LocalDate.parse)
        }
        return found
    }

    private func span(in bag: Bag) -> (String?, String?) {
        switch self {
        case .roasted: (bag.roastDate, bag.roastDate)
        case .opened: (bag.openedOn, bag.openedOn)
        case .freeze(let freeze): (freeze.startedOn, freeze.endedOn)
        case .finished: (bag.emptiedOn, bag.emptiedOn)
        }
    }

    struct Gap: Equatable {
        let days: Int
        let isOpen: Bool

        var text: String {
            isOpen ? String(localized: "\(BagStatus.days(days)) open") : String(localized: "\(BagStatus.days(days)) rested")
        }
    }

    func title(for bag: Bag) -> String {
        switch self {
        case .roasted: String(localized: "Roasted")
        case .opened: String(localized: "Opened")
        case .freeze(let freeze): freeze.mode == "doses" ? String(localized: "Frozen Doses") : String(localized: "Frozen")
        case .finished: String(localized: "Finished")
        }
    }

    @MainActor var tone: Tone {
        switch self {
        case .roasted: .roasted
        case .opened: BagState.open.tone
        case .freeze: BagState.frozen.tone
        case .finished: BagState.empty.tone
        }
    }
}

private struct HistoryEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let bag: Bag
    let entry: HistoryEntry

    @State private var start: Date
    @State private var end: Date
    @State private var isSaving = false
    @State private var isConfirmingRemove = false
    @State private var error: String?

    init(bag: Bag, entry: HistoryEntry) {
        self.bag = bag
        self.entry = entry
        let (from, to): (String?, String?) = switch entry {
        case .roasted: (bag.roastDate, nil)
        case .opened: (bag.openedOn, nil)
        case .freeze(let freeze): (freeze.startedOn, freeze.endedOn)
        case .finished: (bag.emptiedOn, nil)
        }
        _start = State(initialValue: from.flatMap(LocalDate.parse) ?? .now)
        _end = State(initialValue: to.flatMap(LocalDate.parse) ?? .now)
    }

    private var roasted: Date { bag.roastDate.flatMap(LocalDate.parse) ?? .distantPast }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        switch entry {
                        case .roasted:
                            EmptyView()
                        case .opened:
                            picker("Opened", $start, from: roasted, to: bag.emptiedOn.flatMap(LocalDate.parse) ?? .now)
                        case .freeze(let freeze):
                            picker("Froze", $start, from: roasted, to: freeze.endedOn == nil ? .now : end)
                            if freeze.endedOn != nil { picker("Thawed", $end, from: start, to: .now) }
                        case .finished:
                            picker("Finished", $start, from: bag.openedOn.flatMap(LocalDate.parse) ?? roasted, to: .now)
                        }
                    } footer: {
                        if let error { SectionNote(error: error) }
                    }

                    switch entry {
                    case .opened where bag.openedOn != nil:
                        Button("Clear Date", role: .destructive) { patch(.openedOn, .null) }
                    case .finished where bag.emptiedOn != nil:
                        Button("Clear Date", role: .destructive) { patch(.emptiedOn, .null) }
                    case .freeze(let freeze) where freeze.endedOn != nil:
                        Button("Remove Freeze", role: .destructive) { isConfirmingRemove = true }
                            .confirmationDialog("Remove this freeze?", isPresented: $isConfirmingRemove, titleVisibility: .visible) {
                                Button("Remove Freeze", role: .destructive) {
                                    run { () async throws(APIError) in try await session.client.deleteFreeze(freeze.id) }
                                }
                            }
                    default:
                        EmptyView()
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle(entry.title(for: bag))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(isSaving)
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func picker(_ title: LocalizedStringKey, _ date: Binding<Date>, from: Date, to: Date) -> some View {
        // A range with its ends the wrong way round traps, and old data can have that.
        DatePicker(title, selection: date, in: min(from, to)...max(from, to), displayedComponents: .date)
    }

    private func save() {
        switch entry {
        case .roasted: break
        case .opened: patch(.openedOn, .string(LocalDate.string(from: start)))
        case .finished: patch(.emptiedOn, .string(LocalDate.string(from: start)))
        case .freeze(let freeze):
            let from = LocalDate.string(from: start)
            let to = freeze.endedOn == nil ? nil : LocalDate.string(from: end)
            run { () async throws(APIError) in try await session.client.editFreeze(freeze.id, startedOn: from, endedOn: to) }
        }
    }

    private func patch(_ key: BagPatch.Key, _ value: BagPatch.Value) {
        var patch = BagPatch()
        patch.values[key] = value
        run { () async throws(APIError) in try await session.client.update(bag.id, patch) }
    }

    private func run(_ request: @escaping () async throws(APIError) -> Bag) {
        isSaving = true
        error = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                store.replace(try await request())
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
