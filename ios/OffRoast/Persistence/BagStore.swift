import OSLog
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

    /// The last action, so the list can say what happened and offer an undo.
    struct Change: Identifiable, Equatable {
        let id = UUID()
        let action: BagAction
        let before: Bag
        var message: String { action.confirmation(for: before) }
    }

    private(set) var lastChange: Change?

    func perform(_ action: BagAction, on bag: Bag, using client: APIClient) async throws(APIError) {
        if let changed = try await client.perform(action, on: bag.id) {
            replace(changed)
        } else {
            remove(bag.id)
        }
        lastChange = Change(action: action, before: bag)
    }

    func undo(_ change: Change, using client: APIClient) async throws(APIError) {
        guard change.action.canUndo else { return }
        dismiss(change)
        if change.action == .freeze {
            let previous = Set(change.before.freezes?.map(\.id) ?? [])
            guard let thawed = try await client.perform(.thaw, on: change.before.id) else { return }
            replace(thawed)
            if let added = thawed.freezes?.first(where: { !previous.contains($0.id) }) {
                replace(try await client.deleteFreeze(added.id))
            }
        } else {
            replace(try await client.update(change.before.id, StatePatch(restoring: change.before)))
        }
    }

    func dismiss(_ change: Change) {
        if lastChange == change { lastChange = nil }
    }

    func reload(_ id: Bag.ID, using client: APIClient) async throws(APIError) {
        replace(try await client.bag(id))
    }

    /// Uploads a prepared JPEG. The bytes go straight into the image cache, so the new photo shows without a download.
    func setPhoto(_ jpeg: Data, for id: Bag.ID, using client: APIClient) async throws(APIError) {
        if let key = try await client.uploadImage(jpeg, for: id) {
            await BagImageLoader.shared.store(jpeg, for: key, bagID: id)
        }
        try await reload(id, using: client)
    }

    func setPhoto(from url: URL, for id: Bag.ID, using client: APIClient) async throws(APIError) {
        try await client.setImage(from: url, for: id)
        try await reload(id, using: client)
    }

    func setTastingNotes(_ names: [String], for id: Bag.ID, using client: APIClient) async throws(APIError) {
        replace(try await client.setTastingNotes(names, for: id))
    }

    func removePhoto(for id: Bag.ID, using client: APIClient) async throws(APIError) {
        try await client.removeImage(for: id)
        await BagImageLoader.shared.remove(bagID: id)
        try await reload(id, using: client)
    }

    func remove(_ id: Bag.ID) {
        bags.removeAll { $0.id == id }
        save(bags)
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
        do {
            try context.delete(model: CachedBag.self)
            try context.save()
        } catch {
            Log.app.error("Clearing the bag cache failed: \(error)")
        }
    }

    private func save(_ bags: [Bag]) {
        do {
            try context.delete(model: CachedBag.self)
            for (position, bag) in bags.enumerated() {
                context.insert(CachedBag(id: bag.id, position: position, payload: try APIClient.encoder.encode(bag)))
            }
            try context.save()
        } catch {
            Log.app.error("Saving the bag cache failed: \(error)")
        }
    }
}
