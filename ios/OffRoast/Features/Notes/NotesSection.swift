import SwiftUI

/// A bag's free-form notes, newest first. Tap one to edit it, swipe to delete, or add a new one.
struct NotesSection: View {
    @Environment(SessionStore.self) private var session
    let bag: Bag
    @Binding var notes: [BagNote]

    @State private var editing: NoteEditor.Target?
    @State private var pendingDelete: BagNote?
    @State private var error: String?

    var body: some View {
        Section {
            ForEach(notes) { note in
                Button { editing = .edit(note) } label: {
                    NoteRow(note: note)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Edits the note")
                .swipeActions {
                    // No destructive role: it would remove the row before Delete is confirmed (see BagActionButton).
                    Button("Delete", systemImage: "trash") { pendingDelete = note }
                        .tint(.red)
                }
                .contextMenu {
                    Button("Edit", systemImage: "pencil") { editing = .edit(note) }
                    Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = note.body }
                    Divider()
                    Button("Delete", systemImage: "trash", role: .destructive) { pendingDelete = note }
                }
            }
            if notes.count < BagNote.maxPerBag {
                Button("Add Note", systemImage: "square.and.pencil") { editing = .new }
                    .accessibilityIdentifier("add-note")
            }
        } header: {
            SectionTitle(title: "Notes")
                // On the header, not the Section: a Section hands its modifiers to every row.
                .sheet(item: $editing) { target in
                    NoteEditor(target: target) { body in await save(body, for: target) }
                }
                .alert(
                    "Delete this note?",
                    isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                    presenting: pendingDelete
                ) { note in
                    Button("Cancel", role: .cancel) {}
                    Button("Delete", role: .destructive) { delete(note) }
                } message: { _ in
                    Text("This can't be undone.")
                }
        } footer: {
            if let error {
                SectionNote(error: error)
            } else if notes.count >= BagNote.maxPerBag {
                SectionNote("A bag holds up to \(BagNote.maxPerBag) notes.")
            }
        }
    }

    /// Saves a new or edited note. Returns whether it worked, so the editor knows whether to close.
    private func save(_ body: String, for target: NoteEditor.Target) async -> Bool {
        error = nil
        do throws(APIError) {
            switch target {
            case .new:
                let note = try await session.client.addNote(body, to: bag.id)
                notes.insert(note, at: 0)
            case .edit(let original):
                let note = try await session.client.updateNote(original.id, body: body)
                if let index = notes.firstIndex(where: { $0.id == note.id }) { notes[index] = note }
            }
            return true
        } catch {
            session.handle(error)
            return false
        }
    }

    private func delete(_ note: BagNote) {
        let before = notes
        notes.removeAll { $0.id == note.id }
        error = nil
        Task {
            do throws(APIError) {
                try await session.client.deleteNote(note.id)
            } catch {
                notes = before
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}

private struct NoteRow: View {
    let note: BagNote

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(note.formatted)
                .lineLimit(6)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let created = note.created {
                Text(created, format: .relative(presentation: .named))
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .padding(.vertical, 2)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}
