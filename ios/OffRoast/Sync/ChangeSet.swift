import Foundation

/// One `/changes` response. Only the tables the app mirrors are decoded; the rest are counted so a change to them is noticed.
nonisolated struct ChangeSet: Decodable, Sendable {
    let cursor: String
    let full: Bool
    let notes: [NoteRow]
    /// Row counts for every table, including ones the app doesn't know.
    let counts: [String: Int]
    let deleted: [Deleted]

    nonisolated struct NoteRow: Decodable, Sendable, Equatable {
        let id: Int
        let bagId: Int
        let body: String
        let createdAt: String

        var note: BagNote { BagNote(id: id, body: body, createdAt: createdAt) }
    }

    nonisolated struct Deleted: Decodable, Sendable, Equatable {
        let table: String
        let key: String
    }

    /// Tables whose rows feed what `/bags` returns.
    static let bagTables: Set<String> = ["bags", "freezes", "bag_tags", "tags", "roasters", "origins", "settings"]

    /// Whether the cached `/bags` response is out of date.
    var touchesBags: Bool {
        full || Self.bagTables.contains { counts[$0, default: 0] > 0 }
            || deleted.contains { Self.bagTables.contains($0.table) }
    }

    var deletedNoteIDs: [Int] {
        deleted.filter { $0.table == "bag_notes" }.compactMap { Int($0.key) }
    }

    private enum CodingKeys: String, CodingKey { case cursor, full, changes, deleted }

    private struct TableKey: CodingKey {
        let stringValue: String
        init(stringValue: String) { self.stringValue = stringValue }
        var intValue: Int? { nil }
        init?(intValue: Int) { nil }
    }

    private struct Skipped: Decodable { init(from decoder: Decoder) throws {} }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        cursor = try container.decode(String.self, forKey: .cursor)
        full = try container.decodeIfPresent(Bool.self, forKey: .full) ?? false
        deleted = try container.decodeIfPresent([Deleted].self, forKey: .deleted) ?? []
        let tables = try container.nestedContainer(keyedBy: TableKey.self, forKey: .changes)
        var counts: [String: Int] = [:]
        var notes: [NoteRow] = []
        for key in tables.allKeys {
            // The snake-case decoder converts keys, so match tables on their converted names.
            if key.stringValue == "bagNotes" || key.stringValue == "bag_notes" {
                notes = try tables.decode([NoteRow].self, forKey: key)
                counts["bag_notes"] = notes.count
            } else {
                counts[Self.snakeCase(key.stringValue)] = try tables.decode([Skipped].self, forKey: key).count
            }
        }
        self.notes = notes
        self.counts = counts
    }

    private static func snakeCase(_ key: String) -> String {
        key.reduce(into: "") { result, character in
            if character.isUppercase { result += "_" + character.lowercased() } else { result.append(character) }
        }
    }
}
