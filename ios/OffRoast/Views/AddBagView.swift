import SwiftUI

struct AddBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    let onAdd: (Bag) -> Void

    @State private var name = ""
    @State private var roaster = ""
    @State private var origin = ""
    @State private var amount = 250
    @State private var hasRoastDate = true
    @State private var roastDate = Date.now
    @State private var state = BagState.sealed
    @State private var caffeine = Caffeine.regular
    @State private var notes = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                    TextField("Roaster", text: $roaster)
                    TextField("Origin", text: $origin)
                }
                Section {
                    Stepper("\(amount) g", value: $amount, in: 25...5000, step: 25)
                    Toggle("Roast date", isOn: $hasRoastDate)
                    if hasRoastDate {
                        DatePicker("Roasted on", selection: $roastDate, in: ...Date.now, displayedComponents: .date)
                    }
                    Picker("State", selection: $state) {
                        ForEach([BagState.sealed, .open], id: \.self) { Text($0.title) }
                    }
                    Picker("Caffeine", selection: $caffeine) {
                        ForEach(Caffeine.allCases, id: \.self) { Text($0.title) }
                    }
                }
                Section {
                    TextField("Tasting notes, separated by commas", text: $notes, axis: .vertical)
                } footer: {
                    if let error { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Add bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }.disabled(saving || !canSave)
                }
            }
        }
    }

    private var canSave: Bool {
        ![name, roaster, origin].allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    private func save() {
        var bag = NewBag()
        bag.name = name
        bag.roaster = roaster.isEmpty ? nil : roaster
        bag.origin = origin.isEmpty ? nil : origin
        bag.amountG = amount
        bag.roastDate = hasRoastDate ? roastDate.formatted(.iso8601.year().month().day()) : nil
        bag.state = state.rawValue
        bag.caffeine = caffeine.rawValue
        bag.tastingNotes = notes.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        saving = true
        Task {
            defer { saving = false }
            do {
                onAdd(try await session.client.create(bag))
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
