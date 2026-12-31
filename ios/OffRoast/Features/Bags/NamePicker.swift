import SwiftUI

/// A form row that opens a searchable list of saved names, the iOS stand-in for a combo box.
/// Typing a name that isn't saved offers to add it.
struct NamePickerRow: View {
    let title: LocalizedStringResource
    let options: [String]
    @Binding var selection: String

    var body: some View {
        NavigationLink {
            NamePicker(title: title, options: options, selection: $selection)
        } label: {
            LabeledContent {
                Text(selection.isEmpty ? String(localized: "None") : selection)
                    .foregroundStyle(selection.isEmpty ? Color.inkMuted : Color.primary)
            } label: {
                Text(title)
            }
        }
    }
}

struct NamePicker: View {
    let title: LocalizedStringResource
    let options: [String]
    @Binding var selection: String
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var typed: String { query.trimmed }
    private var matches: [String] {
        typed.isEmpty ? options : options.filter { $0.localizedStandardContains(typed) }
    }
    private var isNew: Bool {
        !typed.isEmpty && !options.contains { $0.compare(typed, options: .caseInsensitive) == .orderedSame }
    }
    /// Nothing saved, nothing chosen and nothing typed: only the hint to type a name shows.
    private var isBlank: Bool { options.isEmpty && selection.isEmpty && typed.isEmpty }

    var body: some View {
        List {
            Group {
                if isNew {
                    Section {
                        Button {
                            choose(typed)
                        } label: {
                            Label("Add “\(typed)”", systemImage: "plus")
                        }
                    }
                }
                if !isBlank {
                    Section {
                        row(String(localized: "None"), value: "")
                        ForEach(matches, id: \.self) { row($0, value: $0) }
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if isBlank {
                ContentUnavailableView {
                    EmptyTitle("Nothing Saved Yet", systemImage: "text.badge.plus")
                } description: {
                    Text("Type a name to add it.").brandFont(.subheadline).foregroundStyle(Color.inkMuted)
                }
            }
        }
        .navigationTitle(Text(title))
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search or Add"))
        .onSubmit(of: .search) {
            guard !typed.isEmpty else { return }
            choose(options.first { $0.compare(typed, options: .caseInsensitive) == .orderedSame } ?? typed)
        }
    }

    private func row(_ label: String, value: String) -> some View {
        Button {
            choose(value)
        } label: {
            HStack {
                Text(label)
                    .foregroundStyle(value.isEmpty ? Color.inkMuted : Color.primary)
                Spacer()
                if selection.compare(value, options: .caseInsensitive) == .orderedSame {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selection == value ? .isSelected : [])
    }

    private func choose(_ value: String) {
        selection = value
        dismiss()
    }
}

/// A form row for several names (processes, varieties): shows them joined, opens a multi-select list.
struct NameListRow: View {
    let title: LocalizedStringResource
    let options: [String]
    @Binding var selection: [String]

    var body: some View {
        NavigationLink {
            NameListPicker(title: title, options: options, selection: $selection)
        } label: {
            LabeledContent {
                Text(selection.isEmpty ? String(localized: "None") : selection.joined(separator: ", "))
                    .foregroundStyle(selection.isEmpty ? Color.inkMuted : Color.primary)
                    .lineLimit(2)
            } label: {
                Text(title)
            }
        }
    }
}

struct NameListPicker: View {
    let title: LocalizedStringResource
    let options: [String]
    @Binding var selection: [String]
    @State private var query = ""

    private var typed: String { query.trimmed }
    private var all: [String] {
        // Chosen names that aren't saved yet still show, so they can be removed.
        selection.filter { name in !options.contains { $0.compare(name, options: .caseInsensitive) == .orderedSame } }
            + options
    }
    private var matches: [String] { typed.isEmpty ? all : all.filter { $0.localizedStandardContains(typed) } }
    private var isNew: Bool {
        !typed.isEmpty && !all.contains { $0.compare(typed, options: .caseInsensitive) == .orderedSame }
    }

    var body: some View {
        List {
            Group {
                if isNew {
                    Section {
                        Button {
                            selection.append(typed)
                            query = ""
                        } label: {
                            Label("Add “\(typed)”", systemImage: "plus")
                        }
                    }
                }
                Section {
                    ForEach(matches, id: \.self) { name in
                        let isOn = selection.contains(name)
                        Button {
                            if isOn { selection.removeAll { $0 == name } } else { selection.append(name) }
                        } label: {
                            HStack {
                                Text(name).foregroundStyle(.primary)
                                Spacer()
                                if isOn {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(.tint)
                                        .accessibilityHidden(true)
                                }
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if matches.isEmpty, !isNew {
                ContentUnavailableView {
                    EmptyTitle("Nothing Saved Yet", systemImage: "text.badge.plus")
                } description: {
                    Text("Type a name to add it.").brandFont(.subheadline).foregroundStyle(Color.inkMuted)
                }
            }
        }
        .navigationTitle(Text(title))
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search or Add"))
        .onSubmit(of: .search) {
            guard isNew else { return }
            selection.append(typed)
            query = ""
        }
    }
}
