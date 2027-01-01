import SwiftUI

/// A bag's free-form notes, newest first. Tap one to edit it, swipe to delete, or add a new one.
struct NotesSection: View {
    @Environment(SessionStore.self) private var session
    let bag: Bag
    @Binding var notes: [BagNote]

    @State private var editing: NoteEditor.Target?
    @State private var pendingDelete: BagNote?
    @State private var error: String?

    private var canAdd: Bool { notes.count < BagNote.maxPerBag }

    // A card for each note, under one heading.
    var body: some View {
        Section {
            if let newest = notes.first {
                row(newest)
            } else {
                Button("Add Note", systemImage: "square.and.pencil") { editing = .new }
                    .accessibilityIdentifier("add-note")
            }
        } header: {
            HStack {
                SectionTitle(title: "Notes")
                Spacer()
                if !notes.isEmpty, canAdd {
                    Button {
                        editing = .new
                    } label: {
                        // A 44 point target without making the heading taller.
                        Text("Add Note").padding(.vertical, 12).contentShape(.rect)
                    }
                    .padding(.vertical, -12)
                    .brandFont(.subheadline)
                    .textCase(nil)
                    .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                    .contentShape(.rect)
                    .accessibilityIdentifier("add-note")
                }
            }
            // On the header, not the Section: a Section hands its modifiers to every row.
            .sheet(item: $editing) { target in
                NoteEditor(target: target) { body in try await save(body, for: target) }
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
            if notes.count < 2 { footer }
        }

        ForEach(notes.dropFirst()) { note in
            Section {
                row(note)
            } footer: {
                if note.id == notes.last?.id { footer }
            }
        }
    }

    private func row(_ note: BagNote) -> some View {
        NoteRow(note: note, edit: { editing = .edit(note) }, delete: { pendingDelete = note })
            .swipeActions {
                // No destructive role: it would remove the row before Delete is confirmed (see BagActionButton).
                Button("Delete", systemImage: "trash") { pendingDelete = note }
                    .tint(.red)
            }
    }

    @ViewBuilder private var footer: some View {
        if let error {
            SectionNote(error: error)
        } else if !canAdd {
            SectionNote("A bag holds up to \(BagNote.maxPerBag) notes.")
        }
    }

    private func save(_ body: String, for target: NoteEditor.Target) async throws(APIError) {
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
        } catch {
            session.handle(error)
            throw error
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

/// A note under its date, as on the website, folded when it's long. Its menu edits, copies or deletes it, so links in the text stay tappable.
private struct NoteRow: View {
    let note: BagNote
    let edit: () -> Void
    let delete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                if let created = note.created {
                    Text(created, format: .dateTime.month().day().year().hour().minute())
                        .brandFont(.footnote)
                        .foregroundStyle(Color.inkMuted)
                }
                Spacer()
                Menu {
                    Button("Edit", systemImage: "pencil", action: edit).menuItemTint()
                    Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = note.body }.menuItemTint()
                    Divider()
                    Button("Delete", systemImage: "trash", role: .destructive, action: delete).menuItemTint(
                        destructive: true)
                } label: {
                    Label("Note Actions", systemImage: "ellipsis")
                        .labelStyle(.iconOnly)
                        .foregroundStyle(Color.inkMuted)
                        .frame(width: 44, height: 28, alignment: .trailing)
                        .contentShape(.rect)
                }
                .accessibilityIdentifier("note-actions")
            }
            FoldingText(body: note.body)
        }
        .padding(.vertical, 2)
    }
}

/// A long note shows its first lines and a button for the rest.
private struct FoldingText: View {
    private let lines: [NoteFormat.Line]
    private let fold: (lines: [NoteFormat.Line], rows: Int?)?
    @State private var isOpen = false

    init(body: String) {
        lines = NoteFormat.lines(body)
        fold = NoteFormat.fold(lines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let fold, !isOpen {
                NoteText(lines: fold.lines)
                    .lineLimit(fold.rows)
                    .contentShape(.rect)
                    .onTapGesture { isOpen = true }
            } else {
                NoteText(lines: lines)
            }
            if fold != nil {
                // No animation: the row would slide its date and menu back in as it resized.
                Button(isOpen ? "Show Less" : "Show More") { isOpen.toggle() }
                    .brandFont(.subheadline, weight: .semibold)
                    .buttonStyle(.borderless)
                    .frame(minHeight: 32, alignment: .leading)
                    .accessibilityIdentifier("note-show-more")
            }
        }
        .transaction(value: isOpen) { $0.disablesAnimations = true }
    }
}

private struct NoteText: View {
    let lines: [NoteFormat.Line]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(lines) { line in
                switch line.kind {
                case .text:
                    // A space holds the height of a blank line.
                    Text(line.text.characters.isEmpty ? AttributedString(" ") : line.text)
                        .padding(.leading, CGFloat(line.depth) * 18)
                case .heading:
                    Text(line.text)
                        .brandFont(.headline)
                        .accessibilityAddTraits(.isHeader)
                case .item(let marker):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(marker)
                            .foregroundStyle(Color.inkMuted)
                            .frame(minWidth: 10, alignment: .leading)
                        Text(line.text)
                    }
                    .padding(.leading, CGFloat(line.depth) * 18)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
