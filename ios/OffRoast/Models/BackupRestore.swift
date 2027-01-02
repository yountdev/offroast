import CoreFoundation
import Foundation

/// A backup preview returned by `POST /api/v1/restore` with `preview: true`.
nonisolated struct RestorePreview: Decodable, Equatable, Sendable {
    let plan: RestorePlan
    let reviewed: String
}

/// What merging a backup would add, update, or leave alone.
nonisolated struct RestorePlan: Decodable, Equatable, Sendable {
    struct Bags: Decodable, Equatable, Sendable {
        let new: [RestorePlanItem]
        let changed: [RestorePlanChangedBag]
        let notes: [RestorePlanNoteItem]
        let same: Int
    }

    struct Group: Decodable, Equatable, Sendable {
        let new: [RestorePlanItem]
        let same: Int
    }

    let bags: Bags
    let orders: Group
    let subscriptions: Group
    let settings: [RestorePlanSetting]
    let lists: [RestorePlanList]
    let problems: [RestorePlanProblem]
}

nonisolated struct RestorePlanItem: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let title: String
    let detail: String
}

nonisolated struct RestorePlanDifference: Decodable, Equatable, Sendable {
    let label: String
    let yours: String
    let backup: String
}

nonisolated struct RestorePlanChangedBag: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let title: String
    let detail: String
    let differences: [RestorePlanDifference]
}

nonisolated struct RestorePlanNoteItem: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let title: String
    let detail: String
    let notes: [String]
}

nonisolated struct RestorePlanSetting: Decodable, Equatable, Identifiable, Sendable {
    let key: String
    let label: String
    let yours: String
    let backup: String
    let take: Bool

    var id: String { key }
}

nonisolated struct RestorePlanList: Decodable, Equatable, Identifiable, Sendable {
    let label: String
    let names: [String]
    /// Names that are added even when every new item is skipped.
    let standalone: [String]?

    var id: String { label }
}

nonisolated struct RestorePlanProblem: Decodable, Equatable, Sendable {
    let title: String
    let reason: String
}

/// The member's selections from the review screen, sent on merge.
nonisolated struct RestoreChoices: Encodable, Equatable, Sendable {
    struct Skip: Encodable, Equatable, Sendable {
        var bags: [Int]
        var orders: [Int]
        var subscriptions: [Int]
        var notes: [Int]
    }

    var skip: Skip
    var update: [Int]
    var settings: [String: Bool]
}

/// Counts of what `POST /api/v1/restore` added, updated, or skipped.
nonisolated struct RestoreSummary: Decodable, Equatable, Sendable {
    struct Added: Decodable, Equatable, Sendable {
        let bags: Int
        let roasters: Int
        let origins: Int
        let tags: Int
        let freezes: Int
        let notes: Int
        let orders: Int
        let subscriptions: Int
        let sellers: Int
        let settings: Int
    }

    struct Skipped: Decodable, Equatable, Sendable {
        let bags: Int
        let roasters: Int
        let origins: Int
        let tags: Int
        let freezes: Int
        let notes: Int
        let orders: Int
        let subscriptions: Int
        let sellers: Int

        var total: Int { bags + roasters + origins + tags + freezes + notes + orders + subscriptions + sellers }
    }

    let updated: Int
    let added: Added
    let skipped: Skipped
}

/// Client-side backup validation, request encoding, and summary formatting.
nonisolated enum BackupRestore {
    /// Maximum JSON backup upload size (5 MiB), matching the server limit.
    static let maxBytes = 5 * 1024 * 1024

    private static let restorableKeys = [
        "roasters",
        "origins",
        "tags",
        "bags",
        "bag_tags",
        "freezes",
        "bag_notes",
        "sellers",
        "subscriptions",
        "orders",
        "settings",
        "rest",
    ]

    private static let arrayKeys = [
        "roasters",
        "origins",
        "tags",
        "bags",
        "bag_tags",
        "freezes",
        "bag_notes",
        "sellers",
        "subscriptions",
        "orders",
    ]

    enum ValidationError: Error, LocalizedError, Equatable, Sendable {
        case tooLarge
        case invalidJSON
        case notBackup
        case unsupportedVersion(String?)
        case empty
        case invalidSection(String)

        var errorDescription: String? {
            switch self {
            case .tooLarge:
                String(localized: "This backup file is too large (maximum 5 MB).")
            case .invalidJSON:
                String(localized: "Couldn't read this file as JSON.")
            case .notBackup:
                String(localized: "This file isn't an Off Roast backup.")
            case .unsupportedVersion(let label):
                if let label {
                    String(localized: "This backup version (\(label)) isn't supported.")
                } else {
                    String(localized: "This backup version isn't supported.")
                }
            case .empty:
                String(localized: "This backup file doesn't contain any data to restore.")
            case .invalidSection(let key):
                String(localized: "Invalid \"\(key)\" section in backup file.")
            }
        }
    }

    /// Reads and validates a JSON backup file selected from the system file picker.
    static func readAndValidate(url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }

        let values = try url.resourceValues(forKeys: [.fileSizeKey])
        if let size = values.fileSize, size > maxBytes {
            throw ValidationError.tooLarge
        }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        return try validate(data)
    }

    /// Validates raw backup bytes before upload and returns trimmed UTF-8 JSON object bytes.
    static func validate(_ data: Data) throws(ValidationError) -> Data {
        guard data.count <= maxBytes else { throw .tooLarge }
        let trimmed = stripBOMAndWhitespace(data)
        let parsed: Any
        do {
            parsed = try JSONSerialization.jsonObject(with: trimmed)
        } catch {
            throw .invalidJSON
        }
        guard let object = parsed as? [String: Any] else {
            throw .notBackup
        }
        guard object["format"] as? String == "offroast" else {
            throw .notBackup
        }
        guard isSupportedVersion(object["version"]) else {
            throw .unsupportedVersion(versionLabel(object["version"]))
        }
        let hasData = restorableKeys.contains { key in
            guard let value = object[key] else { return false }
            return !(value is NSNull)
        }
        guard hasData else { throw .empty }

        for key in arrayKeys {
            guard let value = object[key], !(value is NSNull) else { continue }
            guard value is [Any] else { throw .invalidSection(key) }
        }
        for key in ["settings", "rest"] {
            guard let value = object[key], !(value is NSNull) else { continue }
            guard value is [String: Any] else { throw .invalidSection(key) }
        }
        return trimmed
    }

    /// Wraps validated JSON backup bytes in the `{ backup, preview?, reviewed?, choices? }` envelope.
    static func requestBody(
        backupData: Data,
        preview: Bool = false,
        reviewed: String? = nil,
        choices: RestoreChoices? = nil
    ) throws -> Data {
        struct Envelope: Encodable {
            let preview: Bool?
            let reviewed: String?
            let choices: RestoreChoices?
        }

        let trimmedBackup = stripBOMAndWhitespace(backupData)
        guard trimmedBackup.first == UInt8(ascii: "{"), trimmedBackup.last == UInt8(ascii: "}") else {
            throw ValidationError.invalidJSON
        }
        let header = try APIClient.encoder.encode(
            Envelope(preview: preview ? true : nil, reviewed: reviewed, choices: choices)
        )
        // Drop the closing `}` from the encoded envelope and splice the validated backup JSON object in.
        guard header.last == UInt8(ascii: "}") else {
            throw ValidationError.invalidJSON
        }
        var out = Data(capacity: header.count + trimmedBackup.count + 16)
        out.append(header.dropLast())
        if header.count > 2 {
            out.append(UInt8(ascii: ","))
        }
        out.append(contentsOf: "\"backup\":".utf8)
        out.append(trimmedBackup)
        out.append(UInt8(ascii: "}"))
        return out
    }

    /// Plain-language summary of what a completed restore merged, matching the website.
    static func formatCompletion(_ summary: RestoreSummary) -> String {
        var addedParts: [String] = []
        if summary.added.bags > 0 { addedParts.append(plural(summary.added.bags, "bag")) }
        if summary.added.roasters > 0 { addedParts.append(plural(summary.added.roasters, "roaster")) }
        if summary.added.origins > 0 { addedParts.append(plural(summary.added.origins, "origin")) }
        if summary.added.tags > 0 { addedParts.append(plural(summary.added.tags, "tag")) }
        if summary.added.freezes > 0 { addedParts.append(plural(summary.added.freezes, "freeze")) }
        if summary.added.notes > 0 { addedParts.append(plural(summary.added.notes, "note")) }
        if summary.added.orders > 0 { addedParts.append(plural(summary.added.orders, "order")) }
        if summary.added.subscriptions > 0 {
            addedParts.append(plural(summary.added.subscriptions, "subscription"))
        }
        if summary.added.sellers > 0 { addedParts.append(plural(summary.added.sellers, "seller")) }
        if summary.added.settings > 0 { addedParts.append("settings") }

        let updated = summary.updated > 0 ? "updated \(plural(summary.updated, "bag"))" : ""
        let skippedTotal = summary.skipped.total

        if addedParts.isEmpty, updated.isEmpty {
            return skippedTotal > 0
                ? "Everything in this backup is already in your account. Nothing new was added."
                : "Backup restored."
        }
        var clauses: [String] = []
        if !addedParts.isEmpty {
            clauses.append("Restored \(joinList(addedParts))")
        }
        if !updated.isEmpty {
            clauses.append(updated)
        }
        let joined = clauses.joined(separator: " and ")
        let sentence = joined.prefix(1).uppercased() + joined.dropFirst()
        let skippedNote = skippedTotal > 0 ? " Everything else was left as it was." : ""
        return "\(sentence).\(skippedNote)"
    }

    static func plural(_ count: Int, _ singular: String) -> String {
        count == 1 ? "1 \(singular)" : "\(count) \(singular)s"
    }

    static func joinList(_ parts: [String]) -> String {
        ListFormatter.localizedString(byJoining: parts)
    }

    private static func isSupportedVersion(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        guard CFGetTypeID(number) != CFBooleanGetTypeID() else { return false }
        return number.intValue == 1 && number.doubleValue == 1
    }

    private static func versionLabel(_ value: Any?) -> String? {
        if let text = value as? String { return text }
        if let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() {
            return number.stringValue
        }
        return nil
    }

    private static func stripBOMAndWhitespace(_ data: Data) -> Data {
        var slice = data[...]
        if slice.starts(with: [0xEF, 0xBB, 0xBF]) {
            slice = slice.dropFirst(3)
        }
        while let first = slice.first, isASCIIWhitespace(first) {
            slice = slice.dropFirst()
        }
        while let last = slice.last, isASCIIWhitespace(last) {
            slice = slice.dropLast()
        }
        return Data(slice)
    }

    private static func isASCIIWhitespace(_ byte: UInt8) -> Bool {
        byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D
    }
}

/// Interactive review selections for a `RestorePlan`.
nonisolated struct RestoreReviewState: Equatable, Sendable {
    enum AdditionKind: String, CaseIterable, Identifiable, Sendable {
        case bags
        case notes
        case orders
        case subscriptions

        var id: String { rawValue }

        var title: String {
            switch self {
            case .bags: "New Bags"
            case .notes: "Notes on Your Bags"
            case .orders: "New Orders"
            case .subscriptions: "New Subscriptions"
            }
        }
    }

    let plan: RestorePlan
    let reviewed: String
    var skipBags: Set<Int> = []
    var skipOrders: Set<Int> = []
    var skipSubscriptions: Set<Int> = []
    var skipNotes: Set<Int> = []
    var updateBags: Set<Int> = []
    var settings: [String: Bool]

    init(preview: RestorePreview) {
        plan = preview.plan
        reviewed = preview.reviewed
        settings = Dictionary(uniqueKeysWithValues: preview.plan.settings.map { ($0.key, $0.take) })
    }

    func chosenCount(for kind: AdditionKind) -> Int {
        switch kind {
        case .bags: plan.bags.new.count - skipBags.count
        case .notes: plan.bags.notes.count - skipNotes.count
        case .orders: plan.orders.new.count - skipOrders.count
        case .subscriptions: plan.subscriptions.new.count - skipSubscriptions.count
        }
    }

    func totalCount(for kind: AdditionKind) -> Int {
        switch kind {
        case .bags: plan.bags.new.count
        case .notes: plan.bags.notes.count
        case .orders: plan.orders.new.count
        case .subscriptions: plan.subscriptions.new.count
        }
    }

    var updatingCount: Int {
        plan.bags.changed.count { updateBags.contains($0.id) }
    }

    var settingCount: Int {
        plan.settings.count { settings[$0.key] == true }
    }

    var totalSelected: Int {
        chosenCount(for: .bags) + chosenCount(for: .notes) + chosenCount(for: .orders)
            + chosenCount(for: .subscriptions) + updatingCount + settingCount
    }

    var hasOrderOrSubscription: Bool {
        !plan.orders.new.isEmpty || !plan.subscriptions.new.isEmpty
    }

    /// Whether a list's names are only added along with the items that use them.
    func isTiedToItems(_ list: RestorePlanList) -> Bool {
        if let standalone = list.standalone { return standalone.count < list.names.count }
        return list.label == "Sellers" ? hasOrderOrSubscription : !plan.bags.new.isEmpty
    }

    var listsOnly: Bool {
        plan.lists.contains { list in
            if let standalone = list.standalone { return !standalone.isEmpty }
            return !isTiedToItems(list)
        }
    }

    var hasAdditions: Bool {
        !plan.bags.new.isEmpty || !plan.bags.notes.isEmpty || !plan.orders.new.isEmpty
            || !plan.subscriptions.new.isEmpty
    }

    var nothingNew: Bool {
        !hasAdditions && plan.bags.changed.isEmpty && plan.settings.isEmpty && plan.lists.isEmpty
    }

    var canMerge: Bool {
        !nothingNew && (totalSelected > 0 || listsOnly)
    }

    var summaryText: String {
        if nothingNew { return "Your account already has everything in this file." }
        var addParts: [String] = []
        let bagCount = chosenCount(for: .bags)
        let orderCount = chosenCount(for: .orders)
        let subCount = chosenCount(for: .subscriptions)
        let noteCount = chosenCount(for: .notes)
        if bagCount > 0 { addParts.append(BackupRestore.plural(bagCount, "bag")) }
        if orderCount > 0 { addParts.append(BackupRestore.plural(orderCount, "order")) }
        if subCount > 0 { addParts.append(BackupRestore.plural(subCount, "subscription")) }
        if noteCount > 0 { addParts.append("notes on \(BackupRestore.plural(noteCount, "bag"))") }

        var parts: [String] = []
        if !addParts.isEmpty { parts.append("add \(BackupRestore.joinList(addParts))") }
        if updatingCount > 0 { parts.append("update \(BackupRestore.plural(updatingCount, "bag"))") }
        if settingCount > 0 { parts.append("change \(BackupRestore.plural(settingCount, "setting"))") }

        if !parts.isEmpty {
            return "Merging will \(BackupRestore.joinList(parts))."
        }
        return listsOnly ? "Merging will add the new names below." : "Nothing is selected."
    }

    var settingsSummary: String {
        let total = plan.settings.count
        if settingCount == 0 {
            return "\(BackupRestore.plural(total, "setting")) \(total == 1 ? "differs" : "differ"), keeping yours"
        }
        if settingCount == total {
            return "\(BackupRestore.plural(total, "setting")) will use backup"
        }
        return "\(settingCount) of \(total) using backup"
    }

    var sameSummary: String? {
        var parts: [String] = []
        if plan.bags.same > 0 { parts.append(BackupRestore.plural(plan.bags.same, "bag")) }
        if plan.orders.same > 0 { parts.append(BackupRestore.plural(plan.orders.same, "order")) }
        if plan.subscriptions.same > 0 { parts.append(BackupRestore.plural(plan.subscriptions.same, "subscription")) }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    var choices: RestoreChoices {
        RestoreChoices(
            skip: RestoreChoices.Skip(
                bags: skipBags.sorted(),
                orders: skipOrders.sorted(),
                subscriptions: skipSubscriptions.sorted(),
                notes: skipNotes.sorted()
            ),
            update: updateBags.sorted(),
            settings: settings
        )
    }

    mutating func setAll(_ kind: AdditionKind, included: Bool) {
        switch kind {
        case .bags:
            skipBags = included ? [] : Set(plan.bags.new.map(\.id))
        case .notes:
            skipNotes = included ? [] : Set(plan.bags.notes.map(\.id))
        case .orders:
            skipOrders = included ? [] : Set(plan.orders.new.map(\.id))
        case .subscriptions:
            skipSubscriptions = included ? [] : Set(plan.subscriptions.new.map(\.id))
        }
    }

    mutating func setAllChangedBags(useBackup: Bool) {
        updateBags = useBackup ? Set(plan.bags.changed.map(\.id)) : []
    }

    mutating func setAllSettings(useBackup: Bool) {
        for setting in plan.settings {
            settings[setting.key] = useBackup
        }
    }
}
