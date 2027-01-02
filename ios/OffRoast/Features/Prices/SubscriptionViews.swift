import OSLog
import SwiftUI

/// One subscription: what it bills, its recent boxes, and pause, end or remove.
struct SubscriptionDetailView: View {
    private nonisolated enum Action: Equatable, Sendable {
        case change
        case remove
    }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let id: Int
    @State private var sub: Subscription
    @State private var showsAllBoxes = false
    @State private var isEditing = false
    @State private var isConfirmingEnd = false
    @State private var isConfirmingRemove = false
    @State private var runner = ExclusiveActionRunner<Action>()
    @State private var error = InlineLoadError()

    private var isBusy: Bool { runner.isBusy }
    private var isRemoving: Bool { runner.activeAction == .remove }

    private static let firstBoxes = 6

    init(id: Int, initial: Subscription) {
        self.id = id
        _sub = State(initialValue: initial)
    }

    private var boxes: [OrderSummary] { sub.boxes ?? [] }

    private var sellers: [String] {
        let orders = store.priceLists?.orders ?? []
        let subscriptions = store.priceLists?.subscriptions ?? []
        return OrderChoices(orders: orders, subscriptions: subscriptions + [sub], current: nil).sellers
    }

    var body: some View {
        List {
            Group {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(sub.title)
                            .brandFont(.title2, weight: .bold)
                            .accessibilityAddTraits(.isHeader)
                        Text(sub.billing(currency: store.currency))
                            .brandFont(.body)
                            .foregroundStyle(Color.inkMuted)
                    }
                    LabeledContent(
                        "Status",
                        value: sub.ended
                            ? String(localized: "Ended")
                            : sub.active ? String(localized: "Active") : String(localized: "Paused"))
                }

                if !boxes.isEmpty {
                    let shown = showsAllBoxes ? boxes : Array(boxes.prefix(Self.firstBoxes))
                    Section(titled: "Boxes", count: boxes.count) {
                        ForEach(shown) { box in
                            NavigationLink {
                                OrderView(id: box.id)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(box.label).brandFont(.body)
                                    Text(box.summary)
                                        .brandFont(.footnote)
                                        .foregroundStyle(Color.inkMuted)
                                }
                            }
                        }
                        if boxes.count > Self.firstBoxes {
                            Button(showsAllBoxes ? "Show Fewer" : "Show All (\(boxes.count))") {
                                withAnimation { showsAllBoxes.toggle() }
                            }
                        }
                    }
                }

                Section {
                    Button(sub.active ? "Pause" : "Resume") { change(SubscriptionBody(active: !sub.active)) }
                    if !sub.ended {
                        Button("End Subscription") { isConfirmingEnd = true }
                            .confirmationDialog(
                                "End \(sub.title)?", isPresented: $isConfirmingEnd, titleVisibility: .visible
                            ) {
                                Button("End Subscription", role: .destructive) { change(SubscriptionBody(ended: true)) }
                            }
                    }
                    // A subscription with boxes is ended instead, so they keep their history.
                    if boxes.isEmpty {
                        Button(role: .destructive) {
                            isConfirmingRemove = true
                        } label: {
                            if isRemoving {
                                HStack {
                                    Text("Removing…")
                                    Spacer()
                                    ProgressView()
                                }
                            } else {
                                Text("Remove")
                            }
                        }
                        .foregroundStyle(Color.danger)
                        .confirmationDialog(
                            "Remove \(sub.title)?", isPresented: $isConfirmingRemove, titleVisibility: .visible
                        ) {
                            Button("Remove", role: .destructive, action: remove)
                        }
                    }
                    if error.message != nil {
                        Button("Try Again") { Task { await load() } }
                    }
                } footer: {
                    if let message = error.message { SectionNote(error: message) }
                }
                .disabled(isBusy)
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle(sub.title)
        .toolbarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
        .toolbar {
            Button("Edit") { isEditing = true }
                .disabled(isBusy)
        }
        .sheet(isPresented: $isEditing, onDismiss: { Task { await load() } }) {
            SubscriptionEditor(subscription: sub, sellers: sellers, currency: store.currency)
        }
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        let generation = store.generation
        do throws(APIError) {
            let subscriptions = try await session.client.subscriptions()
            if let fresh = subscriptions.first(where: { $0.id == id }) { sub = fresh }
            let orders: [OrderSummary]
            if let cached = store.priceLists?.orders {
                orders = cached
            } else {
                orders = try await session.client.orders()
            }
            if generation == store.generation { store.priceLists = (orders, subscriptions) }
            error.clear()
        } catch {
            guard self.error.record(error) else { return }
            Log.app.error("Loading subscription \(id) failed: \(error)")
            session.handle(error)
        }
    }

    private func change(_ body: SubscriptionBody) {
        runner.start(.change) {
            error.clear()
            do throws(APIError) {
                try await session.client.updateSubscription(id, body)
                await load()
            } catch {
                guard self.error.record(error) else { return }
                session.handle(error)
            }
        }
    }

    private func remove() {
        runner.start(.remove) {
            error.clear()
            do throws(APIError) {
                try await session.client.deleteSubscription(id)
                dismiss()
            } catch {
                guard self.error.record(error) else { return }
                session.handle(error)
            }
        }
    }
}

struct SubscriptionEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let subscription: Subscription?
    let sellers: [String]
    private let initial: Draft
    @State private var draft: Draft
    @State private var isSaving = false
    @State private var error: String?

    private struct Draft: Equatable {
        var seller = ""
        var name = ""
        var bags = 2
        var price = ""
        var shipping = ""
        var tax = ""
    }

    init(subscription: Subscription?, sellers: [String], currency: String = Money.currency) {
        self.subscription = subscription
        self.sellers = sellers
        let draft =
            subscription.map {
                Draft(
                    seller: $0.seller, name: $0.name ?? "", bags: $0.bagsPerBox,
                    price: Money.input($0.priceCents, currency: currency),
                    shipping: Money.input($0.shippingCents > 0 ? $0.shippingCents : nil, currency: currency),
                    tax: Money.input($0.taxCents > 0 ? $0.taxCents : nil, currency: currency))
            } ?? Draft()
        initial = draft
        _draft = State(initialValue: draft)
    }

    private var problem: String? {
        let currency = store.currency
        if draft.seller.trimmed.isEmpty { return String(localized: "Name the seller you subscribe to.") }
        if draft.name.trimmed.count > 40 { return String(localized: "The name can be at most 40 characters.") }
        if Money.parse(draft.price, currency: currency) == .empty {
            return String(localized: "Enter the price of one box.")
        }
        if [draft.price, draft.shipping, draft.tax].map({ Money.parse($0, currency: currency) }).contains(.invalid) {
            return Money.amountProblem(example: 32, currency: currency)
        }
        return nil
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        NamePickerRow(title: "Seller", options: sellers, selection: $draft.seller)
                        LabeledContent("Name") {
                            TextField("Name", text: $draft.name, prompt: Text("Optional"))
                                .multilineTextAlignment(.trailing)
                                .foregroundStyle(Color.primary)
                        }
                        Stepper(value: $draft.bags, in: 1...50) {
                            LabeledContent("Bags per Box") { Text(draft.bags, format: .number) }
                        }
                    }
                    Section {
                        MoneyRow(title: "Box Price", text: $draft.price, currency: store.currency)
                        MoneyRow(title: "Shipping", text: $draft.shipping, prompt: "Optional", currency: store.currency)
                        MoneyRow(title: "Tax", text: $draft.tax, prompt: "Optional", currency: store.currency)
                    } footer: {
                        SectionNote("Leave shipping and tax empty if the box price is all-in.")
                    }
                    if let message = error ?? (draft == initial ? nil : problem) {
                        Section {
                            Text(message).foregroundStyle(Color.danger)
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .inlineTitleSpacing()
            .navigationTitle(subscription == nil ? "Add Subscription" : "Edit Subscription")
            .editorToolbar(
                hasEdits: draft != initial,
                canSave: draft != initial && problem == nil && !isSaving,
                isSaving: isSaving,
                onSave: save
            )
        }
    }

    private func save() {
        isSaving = true
        error = nil
        let currency = store.currency
        let body = SubscriptionBody(
            seller: draft.seller.trimmed, name: draft.name.trimmed, bagsPerBox: draft.bags,
            priceCents: Money.parse(draft.price, currency: currency).value,
            shippingCents: Money.parse(draft.shipping, currency: currency).value ?? 0,
            taxCents: Money.parse(draft.tax, currency: currency).value ?? 0
        )
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                if let subscription {
                    try await session.client.updateSubscription(subscription.id, body)
                } else {
                    try await session.client.createSubscription(body)
                }
                dismiss()
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}

/// A money amount in a form row.
struct MoneyRow: View {
    let title: LocalizedStringKey
    @Binding var text: String
    var prompt: LocalizedStringKey = "Required"
    var currency: String = Money.currency

    var body: some View {
        LabeledContent(title) {
            HStack(spacing: 4) {
                Text(Money.symbol(currency))
                    .foregroundStyle(Color.inkMuted)
                TextField(title, text: $text, prompt: Text(prompt))
                    .keyboardType(Money.decimals(currency) == 0 ? .numberPad : .decimalPad)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(Color.primary)
            }
        }
    }
}
