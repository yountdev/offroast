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

    var body: some View {
        if !entries.isEmpty {
            Section {
                ForEach(entries) { entry in
                    Button {
                        editing = entry
                    } label: {
                        row(entry)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Edit")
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
            VStack(alignment: .trailing, spacing: 2) {
                switch entry {
                case .roasted:
                    Text(day(bag.roastDate) ?? "")
                case .opened:
                    Text(day(bag.openedOn) ?? String(localized: "Add Date"))
                    if let rest = bag.restAtOpen { detail(String(localized: "\(BagStatus.days(rest)) rested")) }
                case .freeze(let freeze):
                    let end = day(freeze.endedOn) ?? String(localized: "now")
                    Text("\(day(freeze.startedOn) ?? freeze.startedOn) to \(end)")
                    if let count = length(freeze) { detail(BagStatus.days(count)) }
                case .finished:
                    Text(day(bag.emptiedOn) ?? String(localized: "Add Date"))
                    if let open = bag.daysOpen { detail(String(localized: "Open \(BagStatus.days(open))")) }
                }
            }
        } label: {
            Text(entry.title(for: bag))
                .brandFont(.subheadline, weight: .semibold)
                .foregroundStyle(entry.tone.foreground)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(entry.tone.background, in: .rect(cornerRadius: 4))
                // One column for the chips, centered in it as on the website.
                .frame(minWidth: chipColumn)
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
                    Button("Cancel") { dismiss() }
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
