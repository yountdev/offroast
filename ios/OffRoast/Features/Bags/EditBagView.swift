import SwiftUI

/// Edits everything about a bag except its state, photo and notes, which have their own controls.
struct EditBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let bag: Bag
    @State private var edit: BagEdit
    @State private var saved = SavedNames.empty
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var error: String?
    @State private var order: OrderDraft
    private let original: BagEdit
    private let originalOrder: OrderDraft

    init(bag: Bag) {
        self.bag = bag
        let edit = BagEdit(bag)
        original = edit
        _edit = State(initialValue: edit)
        let order = OrderDraft(orderID: bag.orderId, itemCents: bag.itemCents)
        originalOrder = order
        _order = State(initialValue: order)
    }

    private var hasEdits: Bool { !edit.patch(from: original).isEmpty || order != originalOrder }
    private var canSave: Bool { hasEdits && edit.isIdentifiable && edit.problem == nil && (order == originalOrder || order.problem(currency: store.currency) == nil) && !isSaving }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    BagFormSections(edit: $edit, saved: saved, mode: .edit(state: bag.state), namePrompt: namePrompt)
                    if store.tracksPrices {
                        BagOrderSection(draft: $order, current: bag.orderId)
                    }
                    if let message = error ?? edit.problem {
                        Section {
                            Text(message).foregroundStyle(Color.danger)
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .inlineTitleSpacing()
            .navigationTitle("Edit Bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .tint(.primary)
                    .confirmationDialog("Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm, action: save)
                        .confirmButtonStyle()
                        .disabled(!canSave)
                        .accessibilityIdentifier("edit-save")
                }
            }
            .interactiveDismissDisabled(hasEdits || isSaving)
            .task { await loadNames() }
        }
    }

    /// Shows what the bag is called when it has no name of its own.
    private var namePrompt: String? {
        bag.fallbackTitle == String(localized: "Untitled bag") ? nil : bag.fallbackTitle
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
                let patch = edit.patch(from: original)
                if !patch.isEmpty { store.replace(try await session.client.update(bag.id, patch)) }
                if order != originalOrder {
                    let currency = store.currency
                    store.replace(try await session.client.setOrder(order.choice(currency: currency), itemCents: order.itemCents(currency: currency), bag: bag.id))
                }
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
