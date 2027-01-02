import Foundation
import OSLog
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

    var bag: Bag? {
        let bagID = id
        do {
            return try APIClient.decoder.decode(Bag.self, from: payload)
        } catch {
            Log.app.error("Decoding cached bag \(bagID, privacy: .public) failed: \(error)")
            return nil
        }
    }
}
