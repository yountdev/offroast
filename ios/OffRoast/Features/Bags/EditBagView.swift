import SwiftUI

struct EditBagState: Equatable {
    let bagID: Bag.ID
    var edit: BagEdit
    var order: OrderDraft
    var original: BagEdit
    var originalOrder: OrderDraft

    init(bag: Bag, currency: String = Money.currency) {
        bagID = bag.id
        let initialEdit = BagEdit(bag)
        edit = initialEdit
        original = initialEdit
        let initialOrder = OrderDraft(orderID: bag.orderId, itemCents: bag.itemCents, currency: currency)
        order = initialOrder
        originalOrder = initialOrder
    }

    var hasEdits: Bool { !edit.patch(from: original).isEmpty || order != originalOrder }

    func canSave(currency: String, isSaving: Bool) -> Bool {
        hasEdits && edit.isIdentifiable && edit.problem == nil
            && (order == originalOrder || order.problem(currency: currency) == nil) && !isSaving
    }

    mutating func save(
        using client: APIClient,
        currency: String,
        onBagUpdated: (Bag) -> Void
    ) async throws(APIError) {
        let pendingEdit = edit
        let patch = pendingEdit.patch(from: original)
        if !patch.isEmpty {
            let updated = try await client.update(bagID, patch)
            onBagUpdated(updated)
            original = pendingEdit
        }
        let pendingOrder = order
        if pendingOrder != originalOrder {
            let updated = try await client.setOrder(
                pendingOrder.choice(currency: currency), itemCents: pendingOrder.itemCents(currency: currency),
                bag: bagID)
            onBagUpdated(updated)
            originalOrder = pendingOrder
        }
    }
}

/// Edits everything about a bag except its state, photo and notes, which have their own controls.
struct EditBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let bag: Bag
    @State private var state: EditBagState
    @State private var saved = SavedNames.empty
    @State private var isSaving = false
    @State private var error: String?

    init(bag: Bag) {
        self.bag = bag
        _state = State(initialValue: EditBagState(bag: bag))
    }

    private var hasEdits: Bool { state.hasEdits }
    private var canSave: Bool { state.canSave(currency: store.currency, isSaving: isSaving) }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    BagFormSections(
                        edit: $state.edit, saved: saved, mode: .edit(state: bag.state), namePrompt: namePrompt)
                    if store.tracksPrices {
                        BagOrderSection(draft: $state.order, current: bag.orderId)
                    }
                    if let message = error ?? state.edit.problem {
                        Section {
                            Text(message).foregroundStyle(Color.danger)
                        }
                    }
                }
                .warmRows()
                // A save writes the state back, which would drop anything typed during it.
                .disabled(isSaving)
            }
            .warmBackground()
            .inlineTitleSpacing()
            .navigationTitle("Edit Bag")
            .editorToolbar(
                hasEdits: hasEdits,
                canSave: canSave,
                isSaving: isSaving,
                saveAccessibilityID: "edit-save",
                onSave: save
            )
            .task { await loadNames() }
        }
    }

    /// Shows what the bag is called when it has no name of its own.
    private var namePrompt: String? {
        let fallback = bag.composedTitle
        return fallback == String(localized: "Untitled bag") ? nil : fallback
    }

    private func loadNames() async {
        do throws(APIError) {
            saved = try await session.client.savedNames()
        } catch {
            // Offline, the pickers still take typed names.
            session.handle(error)
        }
    }

    private func save() {
        isSaving = true
        error = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                var draft = state
                defer { state = draft }
                try await draft.save(using: session.client, currency: store.currency) { store.replace($0) }
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}

/// A date that can be left unset: a row showing the date, which opens a calendar under it.
struct OptionalDateRow: View {
    let title: LocalizedStringResource
    @Binding var date: Date?
    let range: PartialRangeThrough<Date>?
    let closed: ClosedRange<Date>?
    @State private var isOpen = false

    init(title: LocalizedStringResource, date: Binding<Date?>, range: PartialRangeThrough<Date>) {
        self.title = title
        _date = date
        self.range = range
        closed = nil
    }

    init(title: LocalizedStringResource, date: Binding<Date?>, range: ClosedRange<Date>) {
        self.title = title
        _date = date
        self.range = nil
        closed = range
    }

    var body: some View {
        Button {
            withAnimation {
                if date == nil { date = closed?.upperBound ?? .now }
                isOpen.toggle()
            }
        } label: {
            LabeledContent {
                if let date {
                    Text(date, format: .dateTime.month().day().year())
                        .foregroundStyle(isOpen ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkMuted))
                } else {
                    Text("Add Date").foregroundStyle(.tint)
                }
            } label: {
                Text(title).foregroundStyle(Color.primary)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)

        if isOpen, let value = date {
            let binding = Binding(get: { value }, set: { date = $0 })
            Group {
                if let closed {
                    DatePicker(selection: binding, in: closed, displayedComponents: .date) { Text(title) }
                } else if let range {
                    DatePicker(selection: binding, in: range, displayedComponents: .date) { Text(title) }
                }
            }
            .datePickerStyle(.graphical)
            .labelsHidden()
            Button("Clear Date", role: .destructive) {
                withAnimation {
                    date = nil
                    isOpen = false
                }
            }
            .foregroundStyle(Color.danger)
        }
    }
}
