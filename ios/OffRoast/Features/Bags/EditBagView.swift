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
    private let original: BagEdit

    init(bag: Bag) {
        self.bag = bag
        let edit = BagEdit(bag)
        original = edit
        _edit = State(initialValue: edit)
    }

    private var hasEdits: Bool { !edit.patch(from: original).isEmpty }
    private var canSave: Bool { hasEdits && edit.isIdentifiable && edit.problem == nil && !isSaving }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        TextField("Name", text: $edit.name, prompt: Text(namePrompt))
                            .textInputAutocapitalization(.words)
                            .accessibilityIdentifier("edit-name")
                        NamePickerRow(title: "Roaster", options: SavedNames.names(saved.roasters), selection: $edit.roaster)
                    } footer: {
                        if !edit.isIdentifiable {
                            Text("Add a name, roaster, origin, process or variety.")
                        }
                    }

                    Section("Roast") {
                        OptionalDateRow(title: "Roasted", date: $edit.roastDate, range: ...Date.now)
                        Picker("Roast Level", selection: $edit.roastLevel) {
                            Text("Not Set").tag(RoastLevel?.none)
                            ForEach(RoastLevel.allCases) { Text($0.title).tag(Optional($0)) }
                        }
                        Stepper(value: $edit.amountG, in: 25...5000, step: 25) {
                            LabeledContent("Weight") {
                                Text(Measurement(value: Double(edit.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated, usage: .asProvided))
                                    .monospacedDigit()
                            }
                        }
                    }

                    Section("Coffee") {
                        NamePickerRow(title: "Origin", options: SavedNames.names(saved.origins), selection: $edit.origin)
                        NamePickerRow(title: "Region", options: SavedNames.names(saved.regions), selection: $edit.region)
                        NamePickerRow(title: "Producer", options: SavedNames.names(saved.producers), selection: $edit.producer)
                        NamePickerRow(title: "Farm", options: SavedNames.names(saved.farms), selection: $edit.farm)
                        NameListRow(title: "Process", options: saved.tags("processing"), selection: $edit.processing)
                        NameListRow(title: "Variety", options: saved.tags("varietal"), selection: $edit.varietals)
                        Picker("Caffeine", selection: $edit.caffeine.animation()) {
                            ForEach(Caffeine.allCases, id: \.self) { Text($0.title) }
                        }
                        if edit.caffeine == .decaf {
                            TextField("Decaf Method", text: $edit.decafMethod, prompt: Text("Swiss Water, sugarcane…"))
                        }
                    }

                    if bag.state == .open || bag.state == .empty {
                        Section("Dates") {
                            OptionalDateRow(title: "Opened", date: $edit.openedOn, range: (edit.roastDate ?? .distantPast)...Date.now)
                            if bag.state == .empty {
                                OptionalDateRow(title: "Finished", date: $edit.emptiedOn, range: (edit.openedOn ?? edit.roastDate ?? .distantPast)...Date.now)
                            }
                        }
                    }

                    Section {
                        TextField("Product Link", text: $edit.productUrl, prompt: Text("Product Link"))
                            .keyboardType(.URL)
                            .textContentType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } footer: {
                        if let message = error ?? edit.problem {
                            Text(message).foregroundStyle(.red)
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Edit Bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .confirmationDialog("Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm, action: save)
                        .buttonStyle(.glassProminent)
                        .tint(.accentFill)
                        .disabled(!canSave)
                        .accessibilityIdentifier("edit-save")
                }
            }
            .interactiveDismissDisabled(hasEdits || isSaving)
            .task { await loadNames() }
        }
    }

    /// Shows what the bag is called when it has no name of its own.
    private var namePrompt: String {
        bag.fallbackTitle == String(localized: "Untitled bag") ? String(localized: "Name") : bag.fallbackTitle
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
                store.replace(try await session.client.update(bag.id, edit.patch(from: original)))
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}

/// A date that can be left unset: a toggle, then a compact picker once it's on.
struct OptionalDateRow: View {
    let title: LocalizedStringResource
    @Binding var date: Date?
    let range: PartialRangeThrough<Date>?
    let closed: ClosedRange<Date>?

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
        Toggle(isOn: Binding(get: { date != nil }, set: { date = $0 ? (date ?? .now) : nil }).animation()) {
            Text(title)
        }
        if let value = date {
            let binding = Binding(get: { value }, set: { date = $0 })
            Group {
                if let closed {
                    DatePicker(selection: binding, in: closed, displayedComponents: .date) { Text("Date") }
                } else if let range {
                    DatePicker(selection: binding, in: range, displayedComponents: .date) { Text("Date") }
                }
            }
            .datePickerStyle(.compact)
            .accessibilityLabel(Text(title))
        }
    }
}
