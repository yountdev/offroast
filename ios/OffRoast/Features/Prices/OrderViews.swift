import SwiftUI

/// Precomputed menu item for an unlinked bag that can be attached to an order.
nonisolated struct AttachableBag: Identifiable, Equatable, Sendable {
    let id: Int
    let title: String
    let subtitle: String

    /// Unlinked bags sorted by proximity to `orderedOn`, with pre-formatted subtitles.
    static func sorted(
        from bags: [Bag], orderedOn: String, coffeeName: Bool = true,
        parseDate: (String) -> Date? = LocalDate.parse
    ) -> [AttachableBag] {
        let unlinked = bags.filter { $0.orderId == nil }
        guard let day = parseDate(orderedOn) else {
            return unlinked.map { bag in
                let formattedDate = bag.roastDate.flatMap(parseDate).map { Money.date($0) } ?? bag.roastDate
                return makeItem(for: bag, coffeeName: coffeeName, formattedDate: formattedDate)
            }
        }
        let entries = unlinked.map { bag -> (item: AttachableBag, distance: TimeInterval) in
            let parsedRoastDate = bag.roastDate.flatMap(parseDate)
            let distance = parsedRoastDate.map { abs($0.timeIntervalSince(day)) } ?? .infinity
            let formattedDate = parsedRoastDate.map { Money.date($0) } ?? bag.roastDate
            return (makeItem(for: bag, coffeeName: coffeeName, formattedDate: formattedDate), distance)
        }
        return entries.sorted { ($0.distance, -$0.item.id) < ($1.distance, -$1.item.id) }.map(\.item)
    }

    private static func makeItem(for bag: Bag, coffeeName: Bool, formattedDate: String?) -> AttachableBag {
        let subtitle = [bag.roaster?.name, Money.grams(bag.amountG), formattedDate]
            .compactMap(\.self).joined(separator: ", ")
        return AttachableBag(id: bag.id, title: bag.title(coffeeName: coffeeName), subtitle: subtitle)
    }
}

/// One order: its bags with their share of what was charged, and the charges.
struct OrderView: View {
    private nonisolated enum Action: Equatable, Sendable {
        case updateBag
        case delete
    }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let id: Int
    @State private var order: OrderDetail?
    @State private var sellers: [String] = []
    @State private var attachableBags: [AttachableBag] = []
    @State private var error = InlineLoadError()
    @State private var isEditing = false
    @State private var isAddingBag = false
    @State private var isConfirmingDelete = false
    @State private var runner = ExclusiveActionRunner<Action>()

    private var isBusy: Bool { runner.isBusy }
    private var isDeleting: Bool { runner.activeAction == .delete }

    var body: some View {
        List {
            Group {
                if let order { sections(order) }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if order == nil {
                if let message = error.message {
                    LoadErrorView("Couldn't Load Order", message: message) {
                        await load()
                    }
                } else {
                    ProgressView()
                }
            }
        }
        .inlineTitleSpacing()
        .navigationTitle(order?.title ?? String(localized: "Order"))
        .toolbarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
        .toolbar {
            if order != nil {
                Button("Edit") { isEditing = true }
                    .disabled(isBusy)
            }
        }
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $isEditing, onDismiss: reloadOnDismiss) {
            if let order { OrderEditor(order: order, sellers: sellers, currency: store.currency) }
        }
        .sheet(isPresented: $isAddingBag, onDismiss: reloadOnDismiss) {
            AddBagView(orderID: id)
        }
    }

    private func reloadOnDismiss() {
        Task { await load() }
    }

    @ViewBuilder private func sections(_ order: OrderDetail) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(order.title)
                    .brandFont(.title2, weight: .bold)
                    .accessibilityAddTraits(.isHeader)
                Text(
                    "\(order.box ? String(localized: "Subscription box") : String(localized: "One-off order")), \(Money.date(order.orderedOn))"
                )
                .brandFont(.body)
                .foregroundStyle(Color.inkMuted)
            }
        }

        Section {
            ForEach(order.bags) { bag in
                bagLink(bag)
                    .swipeActions {
                        Button("Unlink") { setOrder(.none, bag: bag.id) }
                            .tint(.gray)
                    }
                    .contextMenu {
                        Button("Unlink", systemImage: "minus.circle") { setOrder(.none, bag: bag.id) }
                    }
            }
            if order.missing > 0 {
                LabeledContent {
                    Text(Money.format(order.missingCents, currency: store.currency))
                } label: {
                    Text(order.missing == 1 ? "1 bag not added yet" : "\(order.missing) bags not added yet")
                    Text("Held back so the bags already added don't look expensive.")
                }
                .foregroundStyle(Color.inkMuted)
            }
            if order.bags.isEmpty {
                Text("No bags in this order. It still counts as spending, so delete it if it shouldn't.")
                    .foregroundStyle(Color.inkMuted)
            }
            if order.missing > 0 || !order.box {
                Button("Add a Bag to This Order", systemImage: "plus") { isAddingBag = true }
                if !attachableBags.isEmpty {
                    Menu("Attach Existing Bag", systemImage: "link") {
                        ForEach(attachableBags) { bag in
                            Button {
                                setOrder(.existing(id), bag: bag.id)
                            } label: {
                                Text(bag.title)
                                Text(bag.subtitle)
                            }
                        }
                    }
                }
            }
            if error.message != nil {
                Button("Try Again") { Task { await load() } }
            }
        } header: {
            SectionTitle(Text("Bags"), count: order.bags.count)
        } footer: {
            if let message = error.message {
                SectionNote(error: message)
            } else if !order.bags.isEmpty {
                SectionNote(order.split == "item price" ? "Split by item price." : "Split by weight.")
            }
        }
        .disabled(isBusy)

        Section(titled: "Charges") {
            ForEach(order.lines, id: \.label) { line in
                LabeledContent(line.label) {
                    Text(
                        line.cents < 0
                            ? "−" + Money.format(-line.cents, currency: store.currency)
                            : Money.format(line.cents, currency: store.currency))
                }
                .foregroundStyle(line.muted == true ? Color.inkMuted : Color.primary)
            }
            LabeledContent("Total Charged") {
                Text(Money.format(order.totalCents, currency: store.currency))
            }
            .bold()
            if let note = order.note, !note.isEmpty {
                Text(note).foregroundStyle(Color.inkMuted)
            }
        }

        Section {
            Button(role: .destructive) {
                isConfirmingDelete = true
            } label: {
                if isDeleting {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .accessibilityLabel("Deleting Order")
                } else {
                    Text("Delete Order")
                        .frame(maxWidth: .infinity)
                }
            }
            .foregroundStyle(Color.danger)
            .confirmationDialog("Delete this order?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
                Button("Delete Order", role: .destructive, action: delete)
            } message: {
                Text("Its bags will no longer have a price.")
            }
        }
        .disabled(isBusy)
    }

    @ViewBuilder private func bagLink(_ bag: OrderDetail.PricedBag) -> some View {
        let row = VStack(alignment: .leading, spacing: 2) {
            Text(bag.name).brandFont(.body, weight: .semibold)
            if let roaster = bag.roaster, roaster != bag.name {
                Text(roaster)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
            Text(cost(bag))
                .brandFont(.footnote, monospacedDigits: true)
                .foregroundStyle(Color.inkMuted)
        }
        if let stored = store.bags.first(where: { $0.id == bag.id }) {
            NavigationLink {
                BagDetailView(initial: stored).handlesBagActions()
            } label: {
                row
            }
        } else {
            row
        }
    }

    private func cost(_ bag: OrderDetail.PricedBag) -> String {
        let currency = store.currency
        var parts = [Money.grams(bag.amountG), Money.format(bag.costCents, currency: currency)]
        if order?.split == "item price", let item = bag.itemCents {
            parts.insert(String(localized: "listed at \(Money.format(item, currency: currency))"), at: 1)
        }
        if let per100 = bag.costPer100GCents, bag.amountG != 100 {
            parts.append(String(localized: "\(Money.format(per100, currency: currency)) per 100g"))
        }
        return parts.joined(separator: ", ")
    }

    private func load() async {
        do throws(APIError) {
            let loaded = try await Self.fetchData(id: id, using: session.client)
            order = loaded.order
            attachableBags = AttachableBag.sorted(
                from: loaded.unlinked, orderedOn: loaded.order.orderedOn, coffeeName: store.coffeeNameEnabled)
            sellers = loaded.sellers
            error.clear()
        } catch {
            guard self.error.record(error) else { return }
            session.handle(error)
        }
    }

    private func setOrder(_ choice: OrderChoice, bag: Bag.ID) {
        runner.start(.updateBag) {
            error.clear()
            do throws(APIError) {
                store.replace(try await session.client.setOrder(choice, itemCents: nil, bag: bag))
                await load()
            } catch {
                guard self.error.record(error) else { return }
                session.handle(error)
            }
        }
    }

    private func delete() {
        runner.start(.delete) {
            error.clear()
            do throws(APIError) {
                try await session.client.deleteOrder(id)
            } catch {
                guard self.error.record(error) else { return }
                session.handle(error)
                return
            }
            await store.refreshAfterMutation(with: session)
            dismiss()
        }
    }
}

extension OrderView {
    nonisolated struct LoadedData: Sendable {
        let order: OrderDetail
        let unlinked: [Bag]
        let sellers: [String]
    }

    static func fetchData(id: Int, using client: APIClient) async throws(APIError) -> LoadedData {
        // `async let` doesn't carry typed throws, so bridge back to `APIError`.
        do {
            async let order = client.order(id)
            // Fresh, since a cached bag may not say which order it's in.
            async let bags = client.bags()
            async let orders = client.orders()
            let (loadedOrder, loadedBags, loadedOrders) = try await (order, bags, orders)
            return LoadedData(
                order: loadedOrder,
                unlinked: loadedBags.filter { $0.orderId == nil },
                sellers: OrderChoices(orders: loadedOrders, subscriptions: [], current: nil).sellers
            )
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw .cancelled
        } catch {
            throw .transport(error.localizedDescription)
        }
    }
}

struct OrderEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let order: OrderDetail?
    let sellers: [String]
    var onCreate: (Int) -> Void = { _ in }
    private let initial: Draft
    @State private var draft: Draft
    @State private var isSaving = false
    @State private var error: String?

    private struct Draft: Equatable {
        var seller = ""
        var date = Date.now
        var total = ""
        var items = ""
        var shipping = ""
        var tax = ""
        var discount = ""
        var note = ""
    }

    init(
        order: OrderDetail?, sellers: [String], currency: String = Money.currency,
        onCreate: @escaping (Int) -> Void = { _ in }
    ) {
        self.order = order
        self.sellers = sellers
        self.onCreate = onCreate
        func optional(_ cents: Int) -> String { Money.input(cents > 0 ? cents : nil, currency: currency) }
        let draft =
            order.map {
                Draft(
                    seller: $0.seller ?? "", date: LocalDate.parse($0.orderedOn) ?? .now,
                    total: Money.input($0.totalCents, currency: currency),
                    items: Money.input($0.itemsCents, currency: currency), shipping: optional($0.shippingCents),
                    tax: optional($0.taxCents),
                    discount: optional($0.discountCents), note: $0.note ?? "")
            } ?? Draft()
        initial = draft
        _draft = State(initialValue: draft)
    }

    private var problem: String? {
        let currency = store.currency
        if Money.parse(draft.total, currency: currency) == .empty {
            return String(localized: "Enter what the order cost in total.")
        }
        let entries = [draft.total, draft.shipping, draft.tax, draft.discount, draft.items].map {
            Money.parse($0, currency: currency)
        }
        if entries.contains(.invalid) { return Money.amountProblem(example: 6, currency: currency) }
        if draft.note.count > 500 { return String(localized: "The note can be at most 500 characters.") }
        return Money.partsProblem(
            total: entries[0].value ?? 0, shipping: entries[1].value ?? 0, tax: entries[2].value ?? 0,
            discount: entries[3].value ?? 0
        )
    }

    private var isBox: Bool { order?.box == true }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        if !isBox {
                            NamePickerRow(title: "Seller", options: sellers, selection: $draft.seller)
                        }
                        DatePicker(
                            isBox ? "Box Month" : "Order Date", selection: $draft.date, in: ...Date.now,
                            displayedComponents: .date)
                    }
                    Section {
                        MoneyRow(title: "Total", text: $draft.total, currency: store.currency)
                        if order != nil {
                            MoneyRow(title: "Items", text: $draft.items, prompt: "Optional", currency: store.currency)
                        }
                        MoneyRow(title: "Shipping", text: $draft.shipping, prompt: "Optional", currency: store.currency)
                        MoneyRow(title: "Tax", text: $draft.tax, prompt: "Optional", currency: store.currency)
                        MoneyRow(title: "Discount", text: $draft.discount, prompt: "Optional", currency: store.currency)
                    } footer: {
                        SectionNote("The total is what your card was charged. Any gap shows as other fees.")
                    }
                    Section(titled: "Note") {
                        TextField("Note", text: $draft.note, prompt: Text("Optional"), axis: .vertical)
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
            .navigationTitle(order == nil ? "New Order" : "Edit Order")
            .editorToolbar(
                hasEdits: draft != initial,
                canSave: !((order != nil && draft == initial) || problem != nil || isSaving),
                isSaving: isSaving,
                onSave: save
            )
        }
    }

    private func save() {
        isSaving = true
        error = nil
        let currency = store.currency
        let body = OrderBody(
            seller: draft.seller.trimmed.isEmpty ? nil : draft.seller.trimmed,
            keepsSeller: isBox,
            orderedOn: LocalDate.string(from: draft.date),
            totalCents: Money.parse(draft.total, currency: currency).value ?? 0,
            itemsCents: Money.parse(draft.items, currency: currency).value,
            shippingCents: Money.parse(draft.shipping, currency: currency).value ?? 0,
            taxCents: Money.parse(draft.tax, currency: currency).value ?? 0,
            discountCents: Money.parse(draft.discount, currency: currency).value ?? 0,
            note: draft.note.trimmed
        )
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                if let order {
                    try await session.client.updateOrder(order.id, body)
                    dismiss()
                } else {
                    let id = try await session.client.createOrder(body)
                    dismiss()
                    onCreate(id)
                }
            } catch {
                self.error = error.localizedDescription
                session.handle(error)
            }
        }
    }
}
