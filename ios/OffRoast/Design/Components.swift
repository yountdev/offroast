import SwiftUI

/// A list section's heading in ink, so it reads as a heading and not as another muted label.
extension View {
    /// Menu icons match their text, as in the system's menus, instead of taking the accent color.
    func menuItemTint(destructive: Bool = false) -> some View {
        tint(destructive ? Color.red : Color.primary)
    }
}

struct SectionTitle: View {
    let title: Text
    var count: Int?

    init(_ title: Text, count: Int? = nil) {
        self.title = title
        self.count = count
    }

    init(title: LocalizedStringResource) { self.init(Text(title)) }

    var body: some View {
        HStack(alignment: .lastTextBaseline, spacing: 6) {
            title
                .foregroundStyle(Color.primary)
            if let count {
                Text(count, format: .number)
                    .fontWeight(.regular)
                    .foregroundStyle(Color.inkMuted)
            }
        }
        .brandFont(.headline)
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

extension Section where Parent == SectionTitle, Content: View, Footer == EmptyView {
    init(titled title: LocalizedStringResource, count: Int? = nil, @ViewBuilder content: () -> Content) {
        self.init(titled: Text(title), count: count, content: content)
    }

    init(titled title: Text, count: Int? = nil, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { SectionTitle(title, count: count) })
    }
}

/// The small print under a section, in warm gray.
struct SectionNote: View {
    let text: Text
    var isError = false

    init(_ text: LocalizedStringResource) { self.text = Text(text) }

    init(error: String) {
        text = Text(verbatim: error)
        isError = true
    }

    var body: some View {
        text
            .brandFont(.footnote)
            .foregroundStyle(isError ? Color.danger : Color.inkMuted)
    }
}

/// Values in warm gray instead of the system's cooler, lighter one.
struct WarmValueStyle: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        LabeledContent {
            configuration.content.foregroundStyle(Color.inkMuted)
        } label: {
            configuration.label
        }
        .labeledContentStyle(.automatic)
    }
}

/// A label that drops its icon at accessibility text sizes, where it would squeeze the words into breaking.
struct RoomyLabelStyle: LabelStyle {
    @Environment(\.dynamicTypeSize) private var typeSize

    func makeBody(configuration: Configuration) -> some View {
        if typeSize.isAccessibilitySize {
            configuration.title
        } else {
            Label {
                configuration.title
            } icon: {
                configuration.icon
            }
            .labelStyle(.automatic)
        }
    }
}

/// A sheet's main button: filled once it can be used, plain glass until then.
private struct ConfirmButton: ViewModifier {
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        if isEnabled {
            content.buttonStyle(.glassProminent).accentFillTint()
        } else {
            content.buttonStyle(.glass)
        }
    }
}

/// Standard modal editor toolbar: inline title, close with discard confirmation, and Save.
private struct EditorToolbar: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    @State private var isConfirmingDiscard = false

    let hasEdits: Bool
    let canSave: Bool
    let isSaving: Bool
    let discardTitle: LocalizedStringResource
    let saveAccessibilityID: String?
    let onSave: () -> Void

    func body(content: Content) -> some View {
        content
            .disabled(isSaving)
            .toolbarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) {
                        if hasEdits { isConfirmingDiscard = true } else { dismiss() }
                    }
                    .tint(.primary)
                    .disabled(isSaving)
                    .confirmationDialog(discardTitle, isPresented: $isConfirmingDiscard, titleVisibility: .visible) {
                        Button("Discard Changes", role: .destructive) { dismiss() }
                        Button("Keep Editing", role: .cancel) {}
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView().accessibilityLabel("Saving")
                    } else {
                        saveButton
                    }
                }
            }
            .interactiveDismissDisabled(hasEdits || isSaving)
    }

    @ViewBuilder
    private var saveButton: some View {
        let button = Button("Save", role: .confirm, action: onSave)
            .confirmButtonStyle()
            .disabled(!canSave || isSaving)
        if let saveAccessibilityID {
            button.accessibilityIdentifier(saveAccessibilityID)
        } else {
            button
        }
    }
}

/// Guards Back navigation in a pushed editor while there are unsaved edits or an active save.
private struct NavigationBackGuard: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    @State private var isConfirmingDiscard = false

    let hasEdits: Bool
    let isSaving: Bool
    let discardTitle: LocalizedStringResource
    let onBeforeBack: (() -> Void)?

    private var shouldGuard: Bool { hasEdits || isSaving }

    func body(content: Content) -> some View {
        content
            .navigationBarBackButtonHidden(shouldGuard)
            .toolbar {
                if shouldGuard {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            onBeforeBack?()
                            if hasEdits {
                                isConfirmingDiscard = true
                            } else {
                                dismiss()
                            }
                        } label: {
                            Label("Back", systemImage: "chevron.backward")
                        }
                        .disabled(isSaving)
                        .confirmationDialog(
                            discardTitle, isPresented: $isConfirmingDiscard, titleVisibility: .visible
                        ) {
                            Button("Discard Changes", role: .destructive) { dismiss() }
                            Button("Keep Editing", role: .cancel) {}
                        }
                    }
                }
            }
    }
}

extension View {
    /// Brings a List or Form closer to an inline navigation title.
    func inlineTitleSpacing() -> some View { contentMargins(.top, 8, for: .scrollContent) }

    /// Apply before `.disabled`, which it reads.
    func confirmButtonStyle() -> some View { modifier(ConfirmButton()) }

    /// Inline navigation title, close button with discard confirmation, Save button, and dismiss guard.
    func editorToolbar(
        hasEdits: Bool,
        canSave: Bool,
        isSaving: Bool,
        discardTitle: LocalizedStringResource = "Discard your changes?",
        saveAccessibilityID: String? = nil,
        onSave: @escaping () -> Void
    ) -> some View {
        modifier(
            EditorToolbar(
                hasEdits: hasEdits,
                canSave: canSave,
                isSaving: isSaving,
                discardTitle: discardTitle,
                saveAccessibilityID: saveAccessibilityID,
                onSave: onSave
            ))
    }

    /// Hides the system Back button while editing or saving, replacing it with a guarded Back action.
    func navigationBackGuard(
        hasEdits: Bool,
        isSaving: Bool,
        discardTitle: LocalizedStringResource = "Discard your changes?",
        onBeforeBack: (() -> Void)? = nil
    ) -> some View {
        modifier(
            NavigationBackGuard(
                hasEdits: hasEdits,
                isSaving: isSaving,
                discardTitle: discardTitle,
                onBeforeBack: onBeforeBack
            ))
    }
}
