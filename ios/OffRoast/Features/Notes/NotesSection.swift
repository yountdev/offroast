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
                NoteRow(note: note, edit: { editing = .edit(note) }, delete: { pendingDelete = note })
                    .swipeActions {
                        // No destructive role: it would remove the row before Delete is confirmed (see BagActionButton).
                        Button("Delete", systemImage: "trash") { pendingDelete = note }
                            .tint(.red)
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
            if let error {
                SectionNote(error: error)
            } else if notes.count >= BagNote.maxPerBag {
                SectionNote("A bag holds up to \(BagNote.maxPerBag) notes.")
            }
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
                    Button("Edit", systemImage: "pencil", action: edit)
                    Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = note.body }
                    Divider()
                    Button("Delete", systemImage: "trash", role: .destructive, action: delete)
                } label: {
                    Label("Note Actions", systemImage: "ellipsis")
                        .labelStyle(.iconOnly)
                        .frame(width: 44, height: 28, alignment: .trailing)
                        .contentShape(.rect)
                }
                .accessibilityIdentifier("note-actions")
            }
            FoldingText {
                NoteText(body: note.body)
            }
        }
        .padding(.vertical, 2)
    }
}

/// Cuts a tall note off, fading it out above a button that says there's more.
private struct FoldingText<Content: View>: View {
    @ViewBuilder let content: Content
    @ScaledMetric(relativeTo: .body) private var limit = 168.0
    @State private var height = 0.0
    @State private var isOpen = false

    /// A note only a little over the limit shows whole, so the button never hides just a line or two.
    private var folds: Bool { height > limit * 1.3 }
    private var isFolded: Bool { folds && !isOpen }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            content
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: Double.self) { $0.size.height } action: { height = $0 }
                .frame(maxHeight: isFolded ? limit : nil, alignment: .top)
                .clipped()
                .mask {
                    LinearGradient(
                        stops: [.init(color: .black, location: 0.65), .init(color: isFolded ? .clear : .black, location: 1)],
                        startPoint: .top, endPoint: .bottom
                    )
                }
                // Clipping leaves the hidden part tappable.
                .contentShape(.rect)
            if folds {
                Button {
                    withAnimation { isOpen.toggle() }
                } label: {
                    Label(isOpen ? "Show Less" : "Show More", systemImage: isOpen ? "chevron.up" : "chevron.down")
                        .brandFont(.subheadline, weight: .semibold)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .accessibilityIdentifier("note-show-more")
            }
        }
    }
}

private struct NoteText: View {
    private let lines: [NoteFormat.Line]

    init(body: String) {
        lines = NoteFormat.lines(body)
    }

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
