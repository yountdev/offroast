import Foundation
import SwiftData

/// A bag note mirrored from `/changes`, so notes open without a connection.
@Model
nonisolated final class CachedNote {
    @Attribute(.unique) var id: Int
    var bagID: Int
    var body: String
    var createdAt: String

    init(_ note: BagNote, bagID: Int) {
        id = note.id
        self.bagID = bagID
        body = note.body
        createdAt = note.createdAt
    }

    var note: BagNote { BagNote(id: id, body: body, createdAt: createdAt) }
}
