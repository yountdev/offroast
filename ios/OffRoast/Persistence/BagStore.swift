import Foundation
import Observation
import SwiftData

@Observable
final class BagStore {
    private(set) var bags: [Bag] = []
    private(set) var lastError: APIError?
    private(set) var hasLoaded = false

    @ObservationIgnored private let context: ModelContext

    init(context: ModelContext) {
        self.context = context
        let cached = (try? context.fetch(FetchDescriptor<CachedBag>(sortBy: [SortDescriptor(\.position)]))) ?? []
        bags = cached.compactMap(\.bag)
        hasLoaded = !bags.isEmpty
    }

    func refresh(using client: APIClient) async throws(APIError) {
        do {
            let fresh = try await client.bags()
            bags = fresh
            lastError = nil
            hasLoaded = true
            save(fresh)
        } catch {
            lastError = error
            hasLoaded = true
            throw error
        }
    }

    func insert(_ bag: Bag) {
        bags.insert(bag, at: 0)
        save(bags)
    }

    func replace(_ bag: Bag) {
        guard let index = bags.firstIndex(where: { $0.id == bag.id }) else { return }
        bags[index] = bag
        save(bags)
    }

    func clear() {
        bags = []
        try? context.delete(model: CachedBag.self)
        try? context.save()
    }

    private func save(_ bags: [Bag]) {
        try? context.delete(model: CachedBag.self)
        for (position, bag) in bags.enumerated() {
            guard let payload = try? APIClient.encoder.encode(bag) else { continue }
            context.insert(CachedBag(id: bag.id, position: position, payload: payload))
        }
        try? context.save()
    }
}
