import SwiftUI

/// Add, remove and reorder a bag's tasting notes, suggesting ones the member has used before.
struct TastingNotesEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let bag: Bag

    @State private var names: [String]
    @State private var newName = ""
    @State private var saved: [Tag] = []
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var error: String?
    @FocusState private var isAdding: Bool

    init(bag: Bag) {
        self.bag = bag
        _names = State(initialValue: bag.tastingNotes.map(\.name))
    }

    private var hasEdits: Bool { names != bag.tastingNotes.map(\.name) }

    private var trimmed: String { newName.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Saved notes that match what's typed and aren't on the bag yet.
    private var suggestions: [Tag] {
        let taken = Set(names.map { $0.lowercased() })
        return
            saved
            .filter { !taken.contains($0.name.lowercased()) }
            .filter { trimmed.isEmpty || $0.name.localizedStandardContains(trimmed) }
            .prefix(trimmed.isEmpty ? 8 : 20)
            .map(\.self)
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        if names.isEmpty {
                            Text("No tasting notes on this bag yet")
                                .foregroundStyle(Color.inkMuted)
                        }
                        ForEach(names, id: \.self) { name in
                            Text(name)
                        }
                        .onMove { names.move(fromOffsets: $0, toOffset: $1) }
                        .onDelete { names.remove(atOffsets: $0) }
                    } header: {
                        SectionTitle(title: "On This Bag")
                    } footer: {
                        if names.count > 1 {
                            SectionNote("Drag to put the strongest note first.")
                        }
                    }

                    Section {
                        TextField("Add Tasting Note", text: $newName)
                            .textInputAutocapitalization(.words)
                            .submitLabel(.done)
                            .focused($isAdding)
                            .onSubmit { add(trimmed) }
                            .accessibilityIdentifier("new-note")
                        if !trimmed.isEmpty,
                            !names.contains(where: { $0.caseInsensitiveCompare(trimmed) == .orderedSame }),
                            !suggestions.contains(where: { $0.name.caseInsensitiveCompare(trimmed) == .orderedSame })
                        {
                            Button("Add “\(trimmed)”", systemImage: "plus") { add(trimmed) }
                        }
                    } footer: {
                        if let error {
                            SectionNote(error: error)
                        }
                    }

                    if !suggestions.isEmpty {
                        Section(titled: trimmed.isEmpty ? "Used Before" : "Matches") {
                            ForEach(suggestions) { tag in
                                Button {
                                    add(tag.name)
                                } label: {
                                    Label {
                                        Text(tag.name).foregroundStyle(Color.primary)
                                    } icon: {
                                        Image(systemName: "plus.circle.fill")
                                            .foregroundStyle(tag.tone?.foreground ?? Color.inkMuted)
                                    }
                                }
                                .accessibilityLabel("Add \(tag.name)")
                            }
                        }
                    }
                }
                .warmRows()
            }
            .warmBackground()
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Tasting Notes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .tint(.primary)
                    .confirmationDialog(
                        "Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                    ) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", role: .confirm) { save() }
                        .confirmButtonStyle()
                        .disabled(!hasEdits || isSaving)
                }
            }
            .interactiveDismissDisabled(hasEdits || isSaving)
            .animation(.default, value: names)
            .task { await loadSaved() }
        }
    }

    private func add(_ name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !names.contains(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) else { return }
        names.append(name)
        newName = ""
        isAdding = true
    }

    private func loadSaved() async {
        do throws(APIError) {
            saved = try await session.client.savedTastingNotes()
        } catch {
            session.handle(error)
        }
    }

    private func save() {
        isSaving = true
        error = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                try await store.setTastingNotes(names, for: bag.id, using: session.client)
                dismiss()
            } catch {
                self.error = error.localizedDescription
                AccessibilityNotification.Announcement(error.localizedDescription).post()
                session.handle(error)
            }
        }
    }
}
