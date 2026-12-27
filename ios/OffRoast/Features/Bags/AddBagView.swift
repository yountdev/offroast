import SwiftUI

struct AddBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var edit: BagEdit
    /// The form as it started (or as Add Another reset it), to tell whether anything was typed.
    @State private var blank: BagEdit
    @State private var state = AddBagState.sealed
    @State private var saved = SavedNames.empty
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var error: String?
    /// How many bags this sheet has added, for the Add Another confirmation.
    @State private var added: [String] = []

    /// The roast date on the most recently added bag, for the Last Bag shortcut.
    private var lastRoastDate: Date? {
        store.bags.max { $0.id < $1.id }?.roastDate.flatMap(LocalDate.parse)
    }

    init() {
        let blank = BagEdit()
        _edit = State(initialValue: blank)
        _blank = State(initialValue: blank)
    }

    private var hasEdits: Bool { edit != blank || (added.isEmpty && state != .sealed) }
    private var isComplete: Bool { edit.isIdentifiable && edit.problem == nil }
    private var canSave: Bool { isComplete && !isSaving }
    /// Stays up while saving, so the bar doesn't drop out from under the tap.
    private var showsAddAnother: Bool { isComplete && !typeSize.isAccessibilitySize }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        Picker("State", selection: $state) {
                            ForEach(AddBagState.allCases) { Text($0.title) }
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("add-state")
                    } footer: {
                        if let last = added.last {
                            Text("Added \(last). Add the next one.")
                                .foregroundStyle(Color.inkMuted)
                        }
                    }

                    BagFormSections(edit: $edit, saved: saved, mode: .add(lastRoastDate: lastRoastDate), showsRequirement: hasEdits)

                    // At accessibility sizes a pinned bar would cover half the form, so the button ends it instead.
                    if typeSize.isAccessibilitySize {
                        Section {
                            Button("Save and Add Another") { save(addAnother: true) }
                                .disabled(!canSave)
                                .accessibilityIdentifier("add-another")
                        }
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
            // In reach above the keyboard once the bag can be saved, for adding a whole order at once.
            .safeAreaBar(edge: .bottom) {
                if showsAddAnother {
                    Button {
                        save(addAnother: true)
                    } label: {
                        Text("Save and Add Another")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.glass)
                    .controlSize(.large)
                    .disabled(isSaving)
                    .padding(.horizontal)
                    .padding(.bottom, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("add-another")
                }
            }
            .animation(.default, value: showsAddAnother)
            .navigationTitle("Add Bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .confirmationDialog("Discard this bag?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm) { save(addAnother: false) }
                        .buttonStyle(.glassProminent)
                        .accentFillTint()
                        .disabled(!canSave)
                        .accessibilityIdentifier("add-save")
                }
            }
            .interactiveDismissDisabled(isSaving || hasEdits)
            .sensoryFeedback(.success, trigger: added.count)
            .task { await loadNames() }
        }
    }

    private func loadNames() async {
        do throws(APIError) {
            saved = try await session.client.savedNames()
        } catch {
            session.handle(error)
        }
    }

    private func save(addAnother: Bool) {
        isSaving = true
        error = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                let bag = try await session.client.create(edit.newBag(state: state))
                store.insert(bag)
                guard addAnother else { return dismiss() }
                // The next bag is often from the same order: keep the roaster, roast date, weight and state.
                var next = BagEdit()
                next.roaster = edit.roaster
                next.roastDate = edit.roastDate
                next.amountG = edit.amountG
                edit = next
                blank = next
                added.append(bag.title)
                await loadNames()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
