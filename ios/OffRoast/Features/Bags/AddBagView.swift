import SwiftUI

struct AddBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var draft = NewBag()
    @State private var roaster = ""
    @State private var origin = ""
    @State private var hasRoastDate = true
    @State private var roastDate = Date.now
    @State private var notes = ""
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        TextField("Name", text: $draft.name)
                            .textInputAutocapitalization(.words)
                        TextField("Roaster", text: $roaster)
                            .textInputAutocapitalization(.words)
                        TextField("Origin", text: $origin)
                            .textInputAutocapitalization(.words)
                    }
                    Section {
                        Stepper(value: $draft.amountG, in: 25...5000, step: 25) {
                            Text(Measurement(value: Double(draft.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated, usage: .asProvided))
                        }
                        Toggle("Roast Date", isOn: $hasRoastDate.animation())
                        if hasRoastDate {
                            DatePicker("Roasted On", selection: $roastDate, in: ...Date.now, displayedComponents: .date)
                        }
                        Picker("State", selection: $draft.state) {
                            ForEach([BagState.sealed, .open], id: \.self) { Text($0.title) }
                        }
                        Picker("Caffeine", selection: $draft.caffeine) {
                            ForEach(Caffeine.allCases, id: \.self) { Text($0.title) }
                        }
                    }
                    Section {
                        TextField("Tasting notes, separated by commas", text: $notes, axis: .vertical)
                    } footer: {
                        if let error {
                            Text(error).foregroundStyle(.red)
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Add Bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits {
                            isConfirmingDiscard = true
                        } else {
                            dismiss()
                        }
                    }
                    .confirmationDialog("Discard this bag?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm, action: save)
                        .buttonStyle(.glassProminent)
                        .tint(.accentFill)
                        .disabled(isSaving || !bag.isIdentifiable)
                }
            }
            .interactiveDismissDisabled(isSaving || hasEdits)
        }
    }

    private var hasEdits: Bool {
        !draft.name.isEmpty
            || !roaster.isEmpty
            || !origin.isEmpty
            || !notes.isEmpty
            || draft.amountG != NewBag().amountG
            || draft.state != NewBag().state
            || draft.caffeine != NewBag().caffeine
            || !hasRoastDate
    }

    private var bag: NewBag {
        var bag = draft
        bag.roaster = roaster.trimmingCharacters(in: .whitespaces).nilIfEmpty
        bag.origin = origin.trimmingCharacters(in: .whitespaces).nilIfEmpty
        bag.roastDate = hasRoastDate ? LocalDate.string(from: roastDate) : nil
        bag.tastingNotes = notes.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return bag
    }

    private func save() {
        isSaving = true
        error = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                store.insert(try await session.client.create(bag))
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
