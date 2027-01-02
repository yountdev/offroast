import SwiftUI

/// Settings, Prices: the price tracking switch, then subscriptions and orders when it's on.
struct PricesView: View {
    private nonisolated enum SettingField: Hashable, Sendable {
        case priceTracking
        case currency
    }

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    /// Serializes optimistic tracking and currency edits separately from confirmed server state.
    @State private var coordinator = OptimisticMutationCoordinator<AccountSettings, SettingField>()
    @State private var pendingCurrency: String?
    @State private var error: String?
    @State private var query = ""
    @State private var seller = ""
    @State private var showsAllOrders = false
    @State private var showsEnded = false
    @State private var isAddingSubscription = false
    @State private var isAddingOrder = false
    @State private var newOrder: Int?

    private static let firstOrders = 12

    private var tracking: Bool? { coordinator.value?.priceTracking ?? store.stats?.settings.priceTracking }
    private var currency: String { coordinator.value?.currency ?? store.currency }
    private var orders: [OrderSummary] { store.priceLists?.orders ?? [] }
    private var subscriptions: [Subscription] { store.priceLists?.subscriptions ?? [] }
    private var hasPricingData: Bool {
        !orders.isEmpty || !subscriptions.isEmpty || store.bags.contains { $0.itemCents != nil }
    }

    var body: some View {
        List {
            Group {
                toggleSection
                if tracking == true {
                    subscriptionSection
                    orderSection
                }
            }
            .warmRows()
        }
        .warmBackground()
        .inlineTitleSpacing()
        .navigationTitle("Prices")
        .toolbarTitleDisplayMode(.inline)
        .modifier(OrderSearch(isOn: tracking == true, query: $query))
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $isAddingSubscription, onDismiss: reload) {
            SubscriptionEditor(subscription: nil, sellers: sellers, currency: store.currency)
        }
        .sheet(isPresented: $isAddingOrder, onDismiss: reload) {
            OrderEditor(order: nil, sellers: sellers, currency: store.currency) { newOrder = $0 }
        }
        .confirmationDialog(
            pendingCurrency.map { "Switch currency to \($0)?" } ?? "",
            isPresented: Binding(get: { pendingCurrency != nil }, set: { if !$0 { pendingCurrency = nil } }),
            titleVisibility: .visible
        ) {
            if let code = pendingCurrency {
                Button("Switch to \(code)") { commitCurrency(code) }
                Button("Cancel", role: .cancel) { pendingCurrency = nil }
            }
        } message: {
            if let code = pendingCurrency {
                if Money.decimals(code) == 0 {
                    Text("Existing prices will keep their face value, and fractional cents will round to whole units.")
                } else {
                    Text("Existing prices will keep their face value as whole amounts in \(code).")
                }
            }
        }
        .navigationDestination(item: $newOrder) { OrderView(id: $0) }
    }

    private var sellers: [String] {
        OrderChoices(orders: orders, subscriptions: subscriptions, current: nil).sellers
    }

    private var toggleSection: some View {
        Section {
            if let tracking {
                Toggle("Track Prices", isOn: Binding(get: { tracking }, set: setTracking))
                if tracking {
                    Picker("Currency", selection: Binding(get: { currency }, set: setCurrency)) {
                        ForEach(Money.currencies, id: \.code) { Text("\($0.name) (\($0.code))").tag($0.code) }
                    }
                    .pickerStyle(.navigationLink)
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity)
            } else {
                Button("Try Again") { reload() }
            }
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if tracking == false {
                SectionNote(
                    "Price tracking is optional and off by default. Turn it on for cost per 100g on each bag and spending in Stats. Turning it off hides them but keeps every price and order you entered."
                )
            } else {
                SectionNote(
                    "Cost per 100g on each bag, plus spending in Stats. Shared with the website. Changing currency keeps face values; switching to a zero-decimal currency rounds cents to whole units."
                )
            }
        }
    }

    private var subscriptionSection: some View {
        Section {
            ForEach(subscriptions.filter { showsEnded || !$0.ended }) { sub in
                NavigationLink {
                    SubscriptionDetailView(id: sub.id, initial: sub)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(sub.title).brandFont(.body, weight: .semibold)
                        Text(sub.billing(currency: store.currency))
                            .brandFont(.footnote)
                            .foregroundStyle(Color.inkMuted)
                        if !sub.active {
                            Text(sub.ended ? "Ended" : "Paused")
                                .brandFont(.footnote)
                                .foregroundStyle(Color.inkMuted)
                        }
                    }
                }
            }
            Button("Add Subscription", systemImage: "plus") { isAddingSubscription = true }
            let ended = subscriptions.count(where: \.ended)
            if ended > 0 {
                Button(showsEnded ? "Hide Ended" : "Show Ended (\(ended))") { withAnimation { showsEnded.toggle() } }
            }
        } header: {
            SectionTitle(title: "Subscriptions")
        } footer: {
            SectionNote("Fills in a box's price when you add a bag from it. Price changes only affect future boxes.")
        }
    }

    private var filtered: [OrderSummary] {
        let query = query.trimmed
        return orders.filter { order in
            (seller.isEmpty || order.seller == seller)
                && (query.isEmpty
                    || [order.label, order.summary, order.orderedOn, order.seller ?? ""].contains {
                        $0.localizedStandardContains(query)
                    })
        }
    }

    private var orderSection: some View {
        let isFiltered = !query.trimmed.isEmpty || !seller.isEmpty
        let matches = filtered
        let shown = isFiltered || showsAllOrders ? matches : Array(matches.prefix(Self.firstOrders))
        return Section {
            let names = Set(orders.compactMap(\.seller)).sorted()
            if !names.isEmpty {
                Picker("Seller", selection: $seller) {
                    Text("All Sellers").tag("")
                    ForEach(names, id: \.self) { Text(verbatim: $0).tag($0) }
                }
            }
            Button("New Order", systemImage: "plus") { isAddingOrder = true }
            ForEach(shown) { order in
                NavigationLink {
                    OrderView(id: order.id)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(order.label).brandFont(.body, weight: .semibold)
                        Text(
                            order.bags == 0
                                ? String(localized: "\(order.summary), still counts as spending")
                                : order.open ? String(localized: "\(order.summary), open") : order.summary
                        )
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                    }
                }
            }
            if shown.isEmpty, store.priceLists != nil {
                Text(orders.isEmpty ? "No orders yet." : "No orders match.")
                    .foregroundStyle(Color.inkMuted)
            }
            if !isFiltered, matches.count > Self.firstOrders {
                Button(showsAllOrders ? "Show Fewer" : "Show All (\(matches.count))") {
                    withAnimation { showsAllOrders.toggle() }
                }
            }
        } header: {
            SectionTitle(title: "Orders")
        } footer: {
            SectionNote("Create one-off orders here or link them when adding a bag.")
        }
    }

    private func reload() {
        Task { await load() }
    }

    private func load() async {
        let generation = store.generation
        let baseline = coordinator.currentSequence
        do throws(APIError) {
            let settings = try await session.client.settings()
            if coordinator.receiveServerState(settings, since: baseline) {
                store.settingsChanged(settings)
            }
            if coordinator.value?.priceTracking ?? (settings.priceTracking == true) {
                try await loadPriceLists(generation: generation)
            }
            error = nil
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
    }

    private func loadPriceLists(generation: Int) async throws(APIError) {
        let lists = try await Self.fetchPriceLists(using: session.client)
        if generation == store.generation { store.priceLists = lists }
    }

    private func refreshPriceListsIfEnabled(_ saved: AccountSettings) async {
        guard saved.priceTracking == true else { return }
        let generation = store.generation
        do throws(APIError) {
            try await loadPriceLists(generation: generation)
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
    }

    private func seedSettingsIfNeeded() {
        if let cached = store.stats?.settings {
            coordinator.seedIfNeeded(cached)
        }
    }

    private func setCurrency(_ code: String) {
        guard code != currency else { return }
        if Money.crossesDecimalBoundary(from: currency, to: code), hasPricingData {
            pendingCurrency = code
            return
        }
        commitCurrency(code)
    }

    private func commitCurrency(_ code: String) {
        seedSettingsIfNeeded()
        pendingCurrency = nil
        error = nil
        var change = AccountSettingsChange()
        change.currency = code
        let patch = change
        // Read when saved, since a queued choice can replace another before either is sent.
        var previous = store.currency
        coordinator.enqueue(
            field: .currency,
            applyOptimistic: { $0.currency = code },
            perform: { () async throws(APIError) in try await session.client.updateSettings(patch) },
            onConfirmed: {
                previous = store.currency
                store.settingsChanged($0)
            },
            onError: { error in
                self.error = error.localizedDescription
                session.handle(error)
            },
            postCommit: { saved in
                await refreshPriceListsIfEnabled(saved)
                if Money.crossesDecimalBoundary(from: previous, to: saved.currency ?? "USD") {
                    await store.sync(in: session)
                }
            }
        )
    }

    private func setTracking(_ on: Bool) {
        seedSettingsIfNeeded()
        error = nil
        var change = AccountSettingsChange()
        change.priceTracking = on
        let patch = change
        coordinator.enqueue(
            field: .priceTracking,
            applyOptimistic: { $0.priceTracking = on },
            perform: { () async throws(APIError) in try await session.client.updateSettings(patch) },
            onConfirmed: { store.settingsChanged($0) },
            onError: { error in
                self.error = error.localizedDescription
                session.handle(error)
            },
            postCommit: { saved in
                await refreshPriceListsIfEnabled(saved)
            }
        )
    }
}

/// Search appears only once there are orders to search.
private struct OrderSearch: ViewModifier {
    let isOn: Bool
    @Binding var query: String

    func body(content: Content) -> some View {
        if isOn {
            content.searchable(text: $query, prompt: "Search Orders")
        } else {
            content
        }
    }
}

extension PricesView {
    static func fetchPriceLists(using client: APIClient) async throws(APIError) -> (
        orders: [OrderSummary], subscriptions: [Subscription]
    ) {
        // `async let` doesn't carry typed throws, so bridge back to `APIError`.
        do {
            async let orders = client.orders()
            async let subscriptions = client.subscriptions()
            return try await (orders, subscriptions)
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw .cancelled
        } catch {
            throw .transport(error.localizedDescription)
        }
    }
}
