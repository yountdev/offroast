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

    private enum SaveAction {
        case save
        case addAnother
    }

    private let orderID: Int?
    @State private var savingAction: SaveAction?
    @State private var error: String?
    /// How many bags this sheet has added, for the Add Another confirmation.
    @State private var added: [String] = []

    private var isSaving: Bool { savingAction != nil }
    private var isSavingAnother: Bool { savingAction == .addAnother }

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
        edit.isIdentifiable && edit.problem == nil
            && (!store.tracksPrices || order.problem(currency: store.currency) == nil)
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
                            Button {
                                save(addAnother: true)
                            } label: {
                                HStack {
                                    Text("Save and Add Another")
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    if isSavingAnother {
                                        ProgressView().accessibilityLabel("Saving")
                                    }
                                }
                            }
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
                        ZStack {
                            Text("Save and Add Another")
                                .opacity(isSavingAnother ? 0 : 1)
                                .accessibilityHidden(isSavingAnother)
                            if isSavingAnother {
                                ProgressView().accessibilityLabel("Saving")
                            }
                        }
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
            .editorToolbar(
                hasEdits: hasEdits,
                canSave: canSave,
                isSaving: isSaving,
                discardTitle: "Discard this bag?",
                saveAccessibilityID: "add-save"
            ) {
                save(addAnother: false)
            }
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
        savingAction = addAnother ? .addAnother : .save
        error = nil
        Task {
            defer { savingAction = nil }
            do throws(APIError) {
                var new = edit.newBag(state: state)
                if store.tracksPrices, order.selection != .none {
                    let currency = store.currency
                    new.order = order.choice(currency: currency)
                    new.itemCents = order.itemCents(currency: currency)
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
                                "Added \(bag.fullTitle(coffeeName: store.coffeeNameEnabled)), but the photo couldn't be uploaded. Add it from the bag's page."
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
                added.append(bag.fullTitle(coffeeName: store.coffeeNameEnabled))
                await loadNames()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
