import OSLog
import SwiftUI

/// Tracks non-cancelled load error text for inline retry controls.
nonisolated struct InlineLoadError: Equatable, Sendable {
    private(set) var message: String?

    mutating func clear() {
        message = nil
    }

    @discardableResult
    mutating func record(_ error: APIError) -> Bool {
        guard !error.isCancelled else { return false }
        message = error.localizedDescription
        return true
    }
}

/// Tracks non-cancelled load error text and in-flight loading state for inline retry controls.
nonisolated struct InlineLoadState: Equatable, Sendable {
    private(set) var isLoading = false
    private(set) var error = InlineLoadError()
    private(set) var generation = 0

    var message: String? { error.message }

    @discardableResult
    mutating func beginLoad() -> Int {
        generation += 1
        isLoading = true
        error.clear()
        return generation
    }

    mutating func recordSuccess(token: Int) {
        guard token == generation else { return }
        isLoading = false
        error.clear()
    }

    @discardableResult
    mutating func recordFailure(_ error: APIError, token: Int, isTaskCancelled: Bool = false) -> Bool {
        guard token == generation else { return false }
        isLoading = false
        guard !isTaskCancelled else { return false }
        return self.error.record(error)
    }
}

/// A bag's order and its share of the cost, on the bag page. Empty unless prices are tracked.
struct BagPriceSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    let bag: Bag
    @State private var order: OrderDetail?
    @State private var loadState = InlineLoadState()

    var body: some View {
        if store.tracksPrices, let id = bag.orderId {
            let order = order?.id == id ? order : nil
            Section(titled: "Order") {
                NavigationLink {
                    OrderView(id: id)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(order?.label ?? String(localized: "View Order"))
                        if let order {
                            Text(order.summary(currency: store.currency))
                                .brandFont(.footnote)
                                .foregroundStyle(Color.inkMuted)
                        }
                    }
                }
                .task(id: bag) { await load(id) }
                if let cost = order?.bags.first(where: { $0.id == bag.id }) {
                    LabeledContent("Bag Cost") {
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(Money.format(cost.costCents, currency: store.currency))
                            if let per100 = cost.costPer100GCents, cost.amountG != 100 {
                                Text("\(Money.format(per100, currency: store.currency)) per 100g").brandFont(.footnote)
                            }
                        }
                    }
                }
                if order == nil {
                    if loadState.isLoading {
                        ProgressView().frame(maxWidth: .infinity)
                    } else if let message = loadState.message {
                        Label(message, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(Color.inkMuted)
                        Button("Try Again") { Task { await load(id) } }
                    }
                }
            }
        }
    }

    private func load(_ id: Int) async {
        let token = loadState.beginLoad()
        do throws(APIError) {
            order = try await session.client.order(id)
            loadState.recordSuccess(token: token)
        } catch {
            guard loadState.recordFailure(error, token: token, isTaskCancelled: Task.isCancelled) else { return }
            Log.app.error("Loading order \(id) failed: \(error)")
            session.handle(error)
        }
    }
}

/// The bag form's Order section, shown when prices are tracked.
struct BagOrderSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Binding var draft: OrderDraft
    /// The order the bag is already in, which stays offered however old it is.
    var current: Int?
    /// Changes when orders may have changed, to load the choices again.
    var reload = 0
    @State private var choices: OrderChoices?
    @State private var error: String?

    var body: some View {
        Section {
            if let choices {
                picker(choices)
                if draft.startsOrder { newOrderFields(choices) }
                if draft.selection != .none {
                    MoneyRow(title: "Item Price", text: $draft.itemPrice, prompt: "Optional", currency: store.currency)
                }
            } else if let error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(Color.inkMuted)
                Button("Try Again") { Task { await load() } }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        } header: {
            SectionTitle(title: "Order and Price")
                .task(id: reload) { await load() }
        } footer: {
            if let problem = draft.problem(currency: store.currency) {
                SectionNote("\(problem)")
            } else if draft.selection == .none {
                SectionNote("A bag's cost is its share of what the order charged.")
            } else {
                SectionNote(
                    "Item price is this bag's line on the receipt. When every bag has one, the total splits by these.")
            }
        }
    }

    private func picker(_ choices: OrderChoices) -> some View {
        let currency = store.currency
        return Picker(
            "Order",
            selection: Binding(
                get: { draft.selection }, set: { draft.select($0, from: choices.subscriptions, currency: currency) })
        ) {
            Text("None").tag(OrderDraft.Selection.none)
            Text("New Order").tag(OrderDraft.Selection.new)
            if !choices.orders.isEmpty {
                Section("Open Boxes and Recent Orders") {
                    ForEach(choices.orders) { order in
                        Text("\(order.label): \(order.summary)").tag(OrderDraft.Selection.existing(order.id))
                    }
                }
            }
            if !choices.subscriptions.isEmpty {
                Section("New Box From a Subscription") {
                    ForEach(choices.subscriptions) { sub in
                        Text("\(sub.boxTitle), \(Money.format(sub.boxCents, whole: true, currency: currency))").tag(
                            OrderDraft.Selection.subscription(sub.id))
                    }
                }
            }
        }
        .pickerStyle(.navigationLink)
    }

    @ViewBuilder private func newOrderFields(_ choices: OrderChoices) -> some View {
        if draft.selection == .new {
            NamePickerRow(title: "Seller", options: choices.sellers, selection: $draft.seller)
        }
        DatePicker(
            draft.selection == .new ? "Order Date" : "Box Date", selection: $draft.date, in: ...Date.now,
            displayedComponents: .date)
        MoneyRow(title: "Total Charged", text: $draft.total, currency: store.currency)
        MoneyRow(title: "Shipping", text: $draft.shipping, prompt: "Optional", currency: store.currency)
        MoneyRow(title: "Tax", text: $draft.tax, prompt: "Optional", currency: store.currency)
        MoneyRow(title: "Discount", text: $draft.discount, prompt: "Optional", currency: store.currency)
    }

    private func load() async {
        do throws(APIError) {
            choices = try await Self.fetchChoices(current: current, using: session.client)
            error = nil
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
    }
}

extension BagOrderSection {
    static func fetchChoices(current: Int?, using client: APIClient) async throws(APIError) -> OrderChoices {
        // `async let` doesn't carry typed throws, so bridge back to `APIError`.
        do {
            async let orders = client.orders()
            async let subscriptions = client.subscriptions()
            let (loadedOrders, loadedSubscriptions) = try await (orders, subscriptions)
            return OrderChoices(orders: loadedOrders, subscriptions: loadedSubscriptions, current: current)
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw .cancelled
        } catch {
            throw .transport(error.localizedDescription)
        }
    }
}
