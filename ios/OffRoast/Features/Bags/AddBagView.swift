import SwiftUI

struct AddBagView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A prepared JPEG, uploaded once the bag exists.
    @State private var photo: Data?
    @State private var photoProblem: String?
    @State private var edit: BagEdit
    /// The form as it started (or as Add Another reset it), to tell whether anything was typed.
    @State private var blank: BagEdit
    @State private var state = AddBagState.sealed
    @State private var saved = SavedNames.empty
    @State private var order: OrderDraft
    @State private var blankOrder: OrderDraft
    private let orderID: Int?
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var error: String?
    /// How many bags this sheet has added, for the Add Another confirmation.
    @State private var added: [String] = []

    /// The roast date on the most recently added bag, for the Last Bag shortcut.
    private var lastRoastDate: Date? {
        store.bags.max { $0.id < $1.id }?.roastDate.flatMap(LocalDate.parse)
    }

    init(orderID: Int? = nil) {
        self.orderID = orderID
        _order = State(initialValue: OrderDraft(orderID: orderID))
        _blankOrder = State(initialValue: OrderDraft(orderID: orderID))
        let blank = BagEdit()
        _edit = State(initialValue: blank)
        _blank = State(initialValue: blank)
    }

    private var hasEdits: Bool {
        edit != blank || order != blankOrder || (added.isEmpty && state != .sealed) || photo != nil
    }
    private var isComplete: Bool {
        edit.isIdentifiable && edit.problem == nil && (!store.tracksPrices || order.problem == nil)
    }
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
                            SectionNote("Added \(last). Add the next one.")
                        }
                    }

                    BagFormSections(
                        edit: $edit, saved: saved, mode: .add(lastRoastDate: lastRoastDate), showsRequirement: hasEdits)

                    StagedPhotoSection(photo: $photo)

                    if store.tracksPrices {
                        BagOrderSection(draft: $order, current: orderID, reload: added.count)
                    }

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
            .inlineTitleSpacing()
            .navigationTitle("Add Bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .tint(.primary)
                    .confirmationDialog(
                        "Discard this bag?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                    ) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm) { save(addAnother: false) }
                        .confirmButtonStyle()
                        .disabled(!canSave)
                        .accessibilityIdentifier("add-save")
                }
            }
            .interactiveDismissDisabled(isSaving || hasEdits)
            .sensoryFeedback(.success, trigger: added.count)
            .task { await loadNames() }
            .alert(
                "Bag Added", isPresented: Binding(get: { photoProblem != nil }, set: { if !$0 { photoProblem = nil } })
            ) {
                Button("OK") { dismiss() }
            } message: {
                Text(photoProblem ?? "")
            }
            .onAppear {
                if added.isEmpty, edit == blank, let grams = BagEdit.usualWeight(in: store.bags) {
                    edit.amountG = grams
                    blank = edit
                }
                // A bag from the same order was usually roasted with the others.
                guard let orderID, edit == blank,
                    let last = store.bags.filter({ $0.orderId == orderID }).max(by: { $0.id < $1.id })
                else { return }
                edit.roastDate = last.roastDate.flatMap(LocalDate.parse)
                blank = edit
            }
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
                var new = edit.newBag(state: state)
                if store.tracksPrices, order.selection != .none {
                    new.order = order.choice
                    new.itemCents = order.itemCents
                }
                if photo != nil { new.skipImageScrape = true }
                let generation = store.generation
                let bag = try await session.client.create(new)
                guard generation == store.generation else { return }
                store.insert(bag)
                var photoProblem: String?
                if let jpeg = photo {
                    do throws(APIError) {
                        try await store.setPhoto(jpeg, for: bag.id, using: session.client)
                    } catch {
                        photoProblem = String(
                            localized:
                                "Added \(bag.fullTitle), but the photo couldn't be uploaded. Add it from the bag's page."
                        )
                        session.handle(error)
                    }
                    photo = nil
                }
                // Stays open to say the photo failed; the bag itself is saved.
                if let photoProblem, !addAnother {
                    self.photoProblem = photoProblem
                    return
                }
                guard addAnother else { return dismiss() }
                // The next bag is often from the same order: keep the roaster, roast date, weight and state.
                var next = BagEdit()
                next.roaster = edit.roaster
                next.roastDate = edit.roastDate
                next.amountG = edit.amountG
                edit = next
                blank = next
                error = photoProblem
                // Later bags join the order this one started or joined.
                order = OrderDraft(orderID: bag.orderId)
                blankOrder = order
                added.append(bag.fullTitle)
                await loadNames()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
