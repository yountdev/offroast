import SwiftUI

/// Writes a new note or edits one. The caller saves it and says whether that worked.
struct NoteEditor: View {
    enum Target: Identifiable, Hashable {
        case new
        case edit(BagNote)

        var id: String {
            switch self {
            case .new: "new"
            case .edit(let note): "note-\(note.id)"
            }
        }
    }

    @Environment(\.dismiss) private var dismiss
    let target: Target
    let onSave: (String) async -> Bool

    @State private var text: String
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var didFail = false
    @FocusState private var isFocused: Bool

    init(target: Target, onSave: @escaping (String) async -> Bool) {
        self.target = target
        self.onSave = onSave
        if case .edit(let note) = target {
            _text = State(initialValue: note.body)
        } else {
            _text = State(initialValue: "")
        }
    }

    private var original: String {
        if case .edit(let note) = target { note.body } else { "" }
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var hasEdits: Bool { text != original }
    private var isTooLong: Bool { text.count > BagNote.maxLength }
    private var canSave: Bool { !trimmed.isEmpty && hasEdits && !isTooLong && !isSaving }

    var body: some View {
        NavigationStack {
            TextEditor(text: $text)
                .focused($isFocused)
                .padding(.horizontal)
                .scrollContentBackground(.hidden)
                .accessibilityLabel("Note")
                .accessibilityIdentifier("note-text")
                .overlay(alignment: .topLeading) {
                    // TextEditor has no placeholder of its own.
                    if text.isEmpty {
                        Text("How it brewed, how it tasted, what to try next")
                            .foregroundStyle(.tertiary)
                            .padding(.horizontal, 21)
                            .padding(.top, 8)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                .safeAreaBar(edge: .bottom) {
                    footer
                }
                .navigationTitle(target == .new ? "New Note" : "Edit Note")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(role: .close) {
                            if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                        }
                        .confirmationDialog("Discard this note?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                            Button("Discard Changes", role: .destructive) { dismiss() }
                            Button("Keep Editing", role: .cancel) {}
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save", role: .confirm) { save() }
                            .disabled(!canSave)
                            // System-drawn white text: the dark-mode accent is too light behind it (2.7:1), AccentFill is 5.2:1.
                            .buttonStyle(.glassProminent)
                            .tint(.accentFill)
                    }
                }
                .interactiveDismissDisabled(hasEdits || isSaving)
                .onAppear { isFocused = true }
                .presentationBackground(Color.surface)
        }
    }

    @ViewBuilder private var footer: some View {
        let remaining = BagNote.maxLength - text.count
        if didFail || remaining < 500 {
            HStack {
                if didFail {
                    Label("Couldn't save the note.", systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(Color.danger)
                }
                Spacer()
                if remaining < 500 {
                    Text(remaining >= 0 ? "\(remaining) left" : "\(-remaining) over")
                        .monospacedDigit()
                        .foregroundStyle(remaining < 0 ? Color.danger : Color.inkMuted)
                }
            }
            .brandFont(.footnote)
            .padding(.horizontal)
            .padding(.vertical, 8)
        }
    }

    private func save() {
        isSaving = true
        didFail = false
        Task {
            if await onSave(trimmed) {
                dismiss()
            } else {
                didFail = true
                AccessibilityNotification.Announcement(String(localized: "Couldn't save the note.")).post()
            }
            isSaving = false
        }
    }
}
