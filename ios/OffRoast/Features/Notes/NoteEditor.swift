import SwiftUI

/// Writes a new note or edits one. The caller saves it.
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
    let onSave: (String) async throws -> Void

    @State private var text: String
    @State private var isSaving = false
    @State private var isConfirmingDiscard = false
    @State private var saveError: String?
    @FocusState private var isFocused: Bool

    init(target: Target, onSave: @escaping (String) async throws -> Void) {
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
                            .foregroundStyle(Color.inkMuted)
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
                        .tint(.primary)
                        .confirmationDialog("Discard this note?", isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                            Button("Discard Changes", role: .destructive) { dismiss() }
                            Button("Keep Editing", role: .cancel) {}
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save", role: .confirm) { save() }
                            .confirmButtonStyle()
                            .disabled(!canSave)
                    }
                }
                .interactiveDismissDisabled(hasEdits || isSaving)
                .onAppear { isFocused = true }
                .presentationBackground(Color.surface)
        }
    }

    @ViewBuilder private var footer: some View {
        let remaining = BagNote.maxLength - text.count
        if saveError != nil || remaining < 500 {
            HStack {
                if let saveError {
                    Label(saveError, systemImage: "exclamationmark.triangle.fill")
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
        saveError = nil
        Task {
            do {
                try await onSave(trimmed)
                dismiss()
            } catch {
                let message = String(localized: "Couldn't save the note. \(error.localizedDescription)")
                saveError = message
                AccessibilityNotification.Announcement(message).post()
            }
            isSaving = false
        }
    }
}
