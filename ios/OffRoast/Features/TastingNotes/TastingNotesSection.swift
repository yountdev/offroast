import SwiftUI

/// A bag's tasting notes as chips. Long-press a chip to remove it, or edit and reorder them all in a sheet.
struct TastingNotesSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    let bag: Bag

    /// Shown while a removal is saving, so the chip doesn't reappear.
    @State private var pending: [Tag]?
    @State private var isEditing = false
    @State private var error: String?

    private var tags: [Tag] { pending ?? bag.tastingNotes }

    var body: some View {
        Section {
            if tags.isEmpty {
                Button("Add Tasting Notes", systemImage: "plus") { isEditing = true }
            } else {
                FlowLayout(spacing: 8) {
                    ForEach(tags) { tag in
                        NoteChip(tag: tag)
                            .contextMenu {
                                Button("Remove", systemImage: "minus.circle", role: .destructive) {
                                    save(tags.filter { $0.id != tag.id })
                                }
                                .menuItemTint(destructive: true)
                            }
                    }
                }
                .padding(.vertical, 4)
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Tasting notes")
            }
        } header: {
            HStack {
                SectionTitle(title: "Tasting Notes")
                Spacer()
                if !tags.isEmpty {
                    Button("Edit") { isEditing = true }
                        .brandFont(.subheadline)
                        .textCase(nil)
                        .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                        .contentShape(.rect)
                        .accessibilityIdentifier("edit-notes")
                }
            }
            // On the header, not the Section: a Section hands its modifiers to every row.
            .sheet(isPresented: $isEditing) {
                TastingNotesEditor(bag: bag)
            }
        } footer: {
            if let error {
                SectionNote(error: error)
            }
        }
    }

    private func save(_ new: [Tag]) {
        guard new != tags else { return }
        pending = new
        error = nil
        Task {
            defer { pending = nil }
            do throws(APIError) {
                try await store.setTastingNotes(new.map(\.name), for: bag.id, using: session.client)
            } catch {
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}

struct NoteChip: View {
    let tag: Tag
    /// The smaller size used in list rows.
    var isCompact = false

    var body: some View {
        Text(tag.name)
            .brandFont(isCompact ? .caption : .subheadline)
            .padding(.horizontal, isCompact ? 6 : 10)
            .padding(.vertical, isCompact ? 2 : 5)
            // DESIGN.md chips are small rounded rectangles, not pills.
            .foregroundStyle(tag.tone?.foreground ?? Color.primary)
            .background(tag.tone?.background ?? Color.hairline.opacity(0.6), in: .rect(cornerRadius: 4))
            .contentShape(.rect(cornerRadius: 4))
            .accessibilityIdentifier("note-chip")
    }
}
