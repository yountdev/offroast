import SwiftUI

/// When a bag was roasted, opened, frozen, thawed and finished, like the website's History. Tap an entry to correct it.
struct BagHistorySection: View {
    let bag: Bag
    @State private var editing: HistoryEntry?

    private var entries: [HistoryEntry] {
        let frozenFromOpen = bag.state == .frozen && bag.freezes?.first { $0.endedOn == nil }?.stateBefore == .open
        var entries = (bag.freezes ?? []).map(HistoryEntry.freeze)
        if bag.openedOn != nil || bag.state == .open || bag.state == .empty || frozenFromOpen {
            entries.append(.opened)
        }
        if bag.state == .empty { entries.append(.finished) }
        entries.sort { sortKey($0) < sortKey($1) }
        // A roast date alone isn't a history: the top of the page already shows it.
        if bag.roastDate != nil, !entries.isEmpty { entries.insert(.roasted, at: 0) }
        return entries
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .footnote) private var chipWidth: CGFloat = 92

    var body: some View {
        if !entries.isEmpty {
            Section {
                let details = HistoryEntry.details(entries, in: bag, today: Calendar.current.startOfDay(for: .now))
                // One row, so the lines between events are the website's.
                VStack(spacing: 0) {
                    ForEach(entries) { entry in
                        if entry.id != entries.first?.id { Rectangle().fill(Color(.separator)).frame(height: 0.5) }
                        Button {
                            editing = entry
                        } label: {
                            row(entry, detail: details[entry.id])
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("history-\(entry.id)")
                    }
                }
                .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 2, trailing: 16))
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

    private func row(_ entry: HistoryEntry, detail: String?) -> some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return layout {
            Text(entry.title(for: bag))
                .brandFont(.footnote, weight: .semibold)
                .foregroundStyle(entry.tone.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: typeSize.isAccessibilitySize ? nil : chipWidth)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(entry.tone.background, in: .rect(cornerRadius: 4))
            VStack(alignment: .leading, spacing: 2) {
                if let date = date(entry) {
                    Text(date).brandFont(.subheadline, monospacedDigits: true)
                } else {
                    Text("Not recorded").brandFont(.subheadline).foregroundStyle(Color.inkMuted)
                }
                if let detail { Text(detail).brandFont(.footnote).foregroundStyle(Color.inkMuted) }
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
            Text(date(entry) == nil ? "Add Date" : "Edit")
                .brandFont(.subheadline)
                .foregroundStyle(.tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 12)
        .contentShape(.rect)
    }

    private func date(_ entry: HistoryEntry) -> String? {
        switch entry {
        case .roasted: day(bag.roastDate)
        case .opened: day(bag.openedOn)
        case .finished: day(bag.emptiedOn)
        case .freeze(let freeze):
            HistoryEntry.range(freeze.startedOn, freeze.endedOn)
        }
    }

    private func day(_ value: String?) -> String? {
        value.flatMap(LocalDate.parse)?.formatted(.dateTime.month().day().year())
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

    /// What each entry's dates add up to, written under them, as on the website.
    static func details(_ entries: [HistoryEntry], in bag: Bag, today: Date) -> [String: String] {
        func days(from: Date, to: Date) -> Int { Calendar.current.dateComponents([.day], from: from, to: to).day ?? 0 }
        // Days from roast to a date, leaving out the days frozen before it.
        func rested(at value: String?) -> Int? {
            guard let roasted = bag.roastDate.flatMap(LocalDate.parse), let date = value.flatMap(LocalDate.parse) else {
                return nil
            }
            let frozen = (bag.freezes ?? []).reduce(0) { total, freeze in
                guard let start = LocalDate.parse(freeze.startedOn) else { return total }
                let end = freeze.endedOn.flatMap(LocalDate.parse) ?? today
                return total + max(0, days(from: max(start, roasted), to: min(end, date)))
            }
            return days(from: roasted, to: date) - frozen
        }
        func restedText(_ count: Int) -> String { String(localized: "\(BagStatus.days(count)) rested") }

        var found: [String: String] = [:]
        for entry in entries {
            switch entry {
            case .roasted:
                break
            case .freeze(let freeze):
                guard let start = LocalDate.parse(freeze.startedOn) else { continue }
                var length = BagStatus.days(days(from: start, to: freeze.endedOn.flatMap(LocalDate.parse) ?? today))
                if freeze.endedOn == nil { length = String(localized: "\(length) so far") }
                if freeze.mode != "doses", let count = rested(at: freeze.startedOn) {
                    length = String(localized: "\(length)\nStarted at \(restedText(count))")
                }
                found[entry.id] = length
            case .opened:
                guard bag.openedOn != nil else { continue }
                var parts = rested(at: bag.openedOn).map { [restedText($0)] } ?? []
                if let open = bag.daysOpen, open > 0 {
                    parts.append(String(localized: "Open for \(BagStatus.days(open))"))
                }
                if !parts.isEmpty { found[entry.id] = parts.joined(separator: "\n") }
            case .finished:
                found[entry.id] = rested(at: bag.emptiedOn).map(restedText)
            }
        }
        return found
    }

    /// The website's "Dec 13 to 27, 2026": month and year are only repeated when they differ.
    static func range(_ from: String, _ to: String?) -> String {
        let full = Date.FormatStyle.dateTime.month().day().year()
        guard let start = LocalDate.parse(from) else { return from }
        guard let to, let end = LocalDate.parse(to) else { return String(localized: "\(start.formatted(full)) to now") }
        let calendar = Calendar.current
        let first =
            calendar.isDate(start, equalTo: end, toGranularity: .year)
            ? start.formatted(.dateTime.month().day()) : start.formatted(full)
        let last =
            calendar.isDate(start, equalTo: end, toGranularity: .month)
            ? "\(end.formatted(.dateTime.day())), \(end.formatted(.dateTime.year()))" : end.formatted(full)
        return String(localized: "\(first) to \(last)")
    }

    func title(for bag: Bag) -> String {
        switch self {
        case .roasted: String(localized: "Roasted")
        case .opened: String(localized: "Opened")
        case .freeze(let freeze):
            freeze.mode == "doses" ? String(localized: "Frozen Doses") : String(localized: "Frozen")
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

struct HistoryEditState: Equatable {
    let entry: HistoryEntry
    let hasExistingDate: Bool
    let initialStartDay: String
    let initialEndDay: String?

    var start: Date
    var end: Date

    init(bag: Bag, entry: HistoryEntry, now: Date = .now) {
        self.entry = entry
        let (from, to): (String?, String?) =
            switch entry {
            case .roasted: (bag.roastDate, nil)
            case .opened: (bag.openedOn, nil)
            case .freeze(let freeze): (freeze.startedOn, freeze.endedOn)
            case .finished: (bag.emptiedOn, nil)
            }
        let initialStart = from.flatMap(LocalDate.parse) ?? now
        let initialEnd = to.flatMap(LocalDate.parse) ?? now
        hasExistingDate = from != nil
        initialStartDay = LocalDate.string(from: initialStart)
        initialEndDay = to != nil ? LocalDate.string(from: initialEnd) : nil
        start = initialStart
        end = initialEnd
    }

    var hasEdits: Bool {
        if LocalDate.string(from: start) != initialStartDay { return true }
        if let initialEndDay, LocalDate.string(from: end) != initialEndDay { return true }
        return false
    }

    func canSave(isSaving: Bool) -> Bool {
        !isSaving && (hasEdits || !hasExistingDate)
    }
}

private struct HistoryEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let bag: Bag
    let entry: HistoryEntry

    @State private var editState: HistoryEditState
    @State private var runner = ActionRunner()
    @State private var isConfirmingRemove = false
    @State private var error: String?

    init(bag: Bag, entry: HistoryEntry) {
        self.bag = bag
        self.entry = entry
        _editState = State(initialValue: HistoryEditState(bag: bag, entry: entry))
    }

    private var isSaving: Bool { runner.isBusy }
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
                            picker(
                                "Opened", $editState.start, from: roasted,
                                to: bag.emptiedOn.flatMap(LocalDate.parse) ?? .now)
                        case .freeze(let freeze):
                            picker(
                                "Froze", $editState.start, from: roasted,
                                to: freeze.endedOn == nil ? .now : editState.end)
                            if freeze.endedOn != nil {
                                picker("Thawed", $editState.end, from: editState.start, to: .now)
                            }
                        case .finished:
                            picker(
                                "Finished", $editState.start,
                                from: bag.openedOn.flatMap(LocalDate.parse) ?? roasted, to: .now)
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
                            .confirmationDialog(
                                "Remove this freeze?", isPresented: $isConfirmingRemove, titleVisibility: .visible
                            ) {
                                Button("Remove Freeze", role: .destructive) {
                                    run { () async throws(APIError) in try await session.client.deleteFreeze(freeze.id)
                                    }
                                }
                            }
                    default:
                        EmptyView()
                    }
                }
                .warmRows()
                .disabled(isSaving)
            }
            .warmBackground()
            .navigationTitle(entry.title(for: bag))
            .editorToolbar(
                hasEdits: editState.hasEdits,
                canSave: editState.canSave(isSaving: isSaving),
                isSaving: isSaving,
                onSave: save
            )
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
        case .opened: patch(.openedOn, .string(LocalDate.string(from: editState.start)))
        case .finished: patch(.emptiedOn, .string(LocalDate.string(from: editState.start)))
        case .freeze(let freeze):
            let from = LocalDate.string(from: editState.start)
            let to = freeze.endedOn == nil ? nil : LocalDate.string(from: editState.end)
            run { () async throws(APIError) in
                try await session.client.editFreeze(freeze.id, startedOn: from, endedOn: to)
            }
        }
    }

    private func patch(_ key: BagPatch.Key, _ value: BagPatch.Value) {
        var patch = BagPatch()
        patch.values[key] = value
        run { () async throws(APIError) in try await session.client.update(bag.id, patch) }
    }

    private func run(_ request: @escaping () async throws(APIError) -> Bag) {
        guard !isSaving else { return }
        error = nil
        runner.start {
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
