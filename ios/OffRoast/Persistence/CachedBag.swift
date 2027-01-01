import Foundation
import SwiftData

/// The last `/bags` response, so the list shows at launch and offline.
@Model
nonisolated final class CachedBag {
    @Attribute(.unique) var id: Int
    var position: Int
    var payload: Data

    init(id: Int, position: Int, payload: Data) {
        self.id = id
        self.position = position
        self.payload = payload
    }

    var bag: Bag? { try? APIClient.decoder.decode(Bag.self, from: payload) }
}
