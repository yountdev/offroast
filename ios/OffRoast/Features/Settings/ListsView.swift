import SwiftUI

/// One of the website's lists: every saved name, how many bags use it, and a page to change it.
struct OptionListView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    let list: OptionList

    @State private var options: [ListOption]?
    @State private var restEnabled = false
    @State private var query = ""
    @State private var errorMessage: String?
    @State private var undo: MergeUndo?
    @State private var runner = ActionRunner()
    @AppStorage("notesByFamily") private var groupsByFamily = true
    /// Groups opened or closed by hand. Cleared by each new search, so its matches show.
    @State private var expanded: [String: Bool] = [:]

    private var matches: [ListOption] {
        let all = options ?? []
        return query.isEmpty ? all : all.filter { $0.name.localizedStandardContains(query) }
    }

    private var showsEmptySearch: Bool {
        guard options != nil, errorMessage == nil else { return false }
        return !query.isEmpty && matches.isEmpty
    }

    private var showsMainSection: Bool {
        if errorMessage != nil { return true }
        guard let options else { return true }
        if options.isEmpty { return query.isEmpty }
        return !matches.isEmpty
    }

    var body: some View {
        Form {
            Group {
                if let undo {
                    Section {
                        Button("Undo Merge of \(undo.from.name)", systemImage: "arrow.uturn.backward") {
                            runner.start { await revert(undo) }
                        }
                        .disabled(runner.isBusy)
                    }
                }
                if showsMainSection {
                    Section {
                        if let options {
                            if options.isEmpty, query.isEmpty {
                                Text("Nothing here yet. Names are added from a bag.")
                                    .foregroundStyle(Color.inkMuted)
                            }
                            if list == .tastingNotes, !matches.isEmpty {
                                Toggle("Group by Family", isOn: $groupsByFamily)
                            }
                            if list == .tastingNotes, groupsByFamily {
                                ForEach(families, id: \.family) { group in
                                    familyGroup(group.family, group.options)
                                }
                            } else {
                                ForEach(matches) { row($0) }
                            }
                        } else if errorMessage == nil {
                            ProgressView().frame(maxWidth: .infinity)
                        }
                        if let errorMessage {
                            Label(errorMessage, systemImage: "exclamationmark.triangle")
                                .foregroundStyle(Color.inkMuted)
                            Button("Try Again") { Task { await load() } }
                        }
                    }
                }
            }
            .warmRows()
        }
        .warmBackground()
        .overlay {
            if showsEmptySearch {
                EmptySearch(query: query)
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
        .navigationTitle(Text(list.title))
        .toolbarTitleDisplayMode(.inline)
        .task { await load() }
        .onChange(of: query) { expanded = [:] }
    }

    private func row(_ option: ListOption) -> some View {
        NavigationLink {
            OptionEditView(
                list: list, option: option, others: (options ?? []).filter { $0.id != option.id },
                restEnabled: restEnabled
            ) { merged in
                if let merged { undo = merged }
                await load()
            }
        } label: {
            LabeledContent {
                if option.bags == 0 {
                    Text("Unused")
                } else {
                    Text("^[\(option.bags) bag](inflect: true)")
                }
            } label: {
                if list == .tastingNotes {
                    NoteChip(tag: Tag(id: option.id, name: option.name, family: option.family))
                } else {
                    Text(option.name)
                    if list == .roasters, restEnabled, let days = option.restMinDays {
                        Text("Rests ^[\(days) day](inflect: true)")
                            .foregroundStyle(Color.inkMuted)
                    }
                }
            }
        }
    }

    /// The matches under their families in the website's order, with those in no family last.
    private var families: [(family: NoteFamily?, options: [ListOption])] {
        let groups = Dictionary(grouping: matches) { $0.family.flatMap(NoteFamily.init) }
        return (NoteFamily.allCases.map(Optional.some) + [nil]).compactMap { family in
            groups[family].map { (family, $0) }
        }
    }

    private func familyGroup(_ family: NoteFamily?, _ options: [ListOption]) -> some View {
        let key = family?.rawValue ?? "none"
        let isExpanded = Binding(
            get: { expanded[key] ?? (family == nil || !query.isEmpty) },
            set: { expanded[key] = $0 }
        )
        return DisclosureGroup(isExpanded: isExpanded) {
            ForEach(options) { row($0) }
        } label: {
            HStack(spacing: 8) {
                Circle()
                    .fill(Tag(id: 0, name: "", family: family?.rawValue).tone?.foreground ?? Color.inkMuted)
                    .frame(width: 10, height: 10)
                    .accessibilityHidden(true)
                Text(family?.title ?? "No Family")
                    .brandFont(.body, weight: .semibold)
                Text(options.count, format: .number)
                    .foregroundStyle(Color.inkMuted)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func load() async {
        errorMessage = nil
        do throws(APIError) {
            if list == .roasters { restEnabled = try await session.client.restWindowsEnabled() }
            options = try await session.client.listOptions().options(in: list)
        } catch {
            if error.isCancelled { return }
            errorMessage = error.localizedDescription
            session.handle(error)
        }
    }

    private func revert(_ merge: MergeUndo) async {
        errorMessage = nil
        do throws(APIError) {
            try await session.client.undoMerge(merge)
            undo = nil
        } catch {
            errorMessage = error.localizedDescription
            session.handle(error)
            return
        }
        if let refreshError = await store.refreshAfterMutation(with: session) {
            errorMessage = refreshError.localizedDescription
            return
        }
        await load()
    }
}

private struct OptionEditView: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let list: OptionList
    let option: ListOption
    let others: [ListOption]
    let restEnabled: Bool
    /// Reloads the list, with the undo when this page merged the name away.
    let changed: (MergeUndo?) async -> Void

    @State private var name: String
    @State private var family: NoteFamily?
    @State private var restDays: Int?
    @State private var mergeTarget: ListOption?
    @State private var isConfirmingMerge = false
    @State private var isConfirmingDelete = false
    @State private var runner = ActionRunner()
    @State private var errorMessage: String?
    @FocusState private var isTypingDays: Bool

    private var isSaving: Bool { runner.isBusy }

    init(
        list: OptionList, option: ListOption, others: [ListOption], restEnabled: Bool,
        changed: @escaping (MergeUndo?) async -> Void
    ) {
        self.list = list
        self.option = option
        self.others = others
        self.restEnabled = restEnabled
        self.changed = changed
        _name = State(initialValue: option.name)
        _family = State(initialValue: option.family.flatMap(NoteFamily.init))
        _restDays = State(initialValue: option.restMinDays)
    }

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var showsRest: Bool { list == .roasters && restEnabled }

    private var isChanged: Bool {
        trimmedName != option.name
            || family != option.family.flatMap(NoteFamily.init)
            || (showsRest && restDays != option.restMinDays)
    }

    var body: some View {
        Form {
            Group {
                Section(titled: "Name") {
                    TextField("Name", text: $name)
                        .accessibilityIdentifier("option-name")
                }
                if list == .tastingNotes {
                    Section {
                        Picker("Flavor Family", selection: $family) {
                            Text("No Family").tag(NoteFamily?.none)
                            ForEach(NoteFamily.allCases) { Text($0.title).tag(NoteFamily?.some($0)) }
                        }
                    } footer: {
                        SectionNote("The family sets the note's color.")
                    }
                }
                if showsRest {
                    Section {
                        LabeledContent("Minimum Rest") {
                            TextField("By roast level", value: $restDays, format: .number)
                                .keyboardType(.numberPad)
                                .focused($isTypingDays)
                                .multilineTextAlignment(.trailing)
                        }
                        if let published = PublishedRest.find(option.name), restDays != published.days {
                            Button("Use \(published.days) Days") { restDays = published.days }
                        }
                    } footer: {
                        VStack(alignment: .leading, spacing: 6) {
                            SectionNote("Days. Leave empty to use the roast level's Ready day.")
                            if let published = PublishedRest.find(option.name) {
                                SectionNote("\(option.name) says \(published.stated).")
                                if let url = URL(string: published.url) {
                                    Link("Source", destination: url)
                                        .brandFont(.footnote)
                                }
                            }
                        }
                    }
                }
                if !others.isEmpty {
                    Section {
                        Picker("Merge Into", selection: $mergeTarget) {
                            Text("Don't Merge").tag(ListOption?.none)
                            ForEach(others) { Text($0.name).tag(ListOption?.some($0)) }
                        }
                        .pickerStyle(.navigationLink)
                    } footer: {
                        SectionNote("Moves this name's bags to another one and removes it. You can undo right after.")
                    }
                }
                if option.bags == 0 {
                    Section {
                        Button("Delete", role: .destructive) { isConfirmingDelete = true }
                            .foregroundStyle(Color.danger)
                            .frame(maxWidth: .infinity)
                            .confirmationDialog(
                                "Delete \(option.name)?", isPresented: $isConfirmingDelete, titleVisibility: .visible
                            ) {
                                Button("Delete", role: .destructive) {
                                    perform { try await session.client.deleteOption(option.id, in: list) }
                                }
                            }
                    }
                }
                if let errorMessage {
                    Section { SectionNote(error: errorMessage) }
                }
            }
            .warmRows()
            .disabled(isSaving)
        }
        .warmBackground()
        .navigationTitle(option.name)
        .toolbarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                if isTypingDays {
                    Spacer()
                    Button("Done") { isTypingDays = false }
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                if isSaving {
                    ProgressView().accessibilityLabel("Saving")
                } else {
                    Button("Save") { save() }
                        .disabled(trimmedName.isEmpty || !isChanged)
                }
            }
        }
        .onChange(of: mergeTarget) {
            if mergeTarget != nil { isConfirmingMerge = true }
        }
        .onChange(of: isConfirmingMerge) {
            if !isConfirmingMerge { mergeTarget = nil }
        }
        .confirmationDialog(
            "Merge \(option.name) into \(mergeTarget?.name ?? "")?",
            isPresented: $isConfirmingMerge,
            titleVisibility: .visible,
            presenting: mergeTarget
        ) { target in
            Button("Merge", role: .destructive) {
                isConfirmingMerge = false
                mergeTarget = nil
                merge(into: target)
            }
        }
    }

    private func save() {
        perform {
            if trimmedName != option.name {
                try await session.client.rename(option.id, in: list, to: trimmedName)
            }
            if family != option.family.flatMap(NoteFamily.init) {
                try await session.client.setFamily(family, of: option.id)
            }
            if showsRest, restDays != option.restMinDays {
                try await session.client.setMinimumRest(restDays, roaster: option.id)
            }
        }
    }

    private func merge(into target: ListOption) {
        var undo: MergeUndo?
        perform(
            undo: { undo },
            {
                undo = try await session.client.merge(option.id, into: target.id, in: list)
            }
        )
    }

    private func perform(undo: @escaping () -> MergeUndo? = { nil }, _ work: @escaping () async throws -> Void) {
        runner.start {
            errorMessage = nil
            do {
                try await work()
            } catch {
                errorMessage = error.localizedDescription
                if let error = error as? APIError { session.handle(error) }
                return
            }
            if let refreshError = await store.refreshAfterMutation(with: session) {
                errorMessage = refreshError.localizedDescription
                return
            }
            await changed(undo())
            dismiss()
        }
    }
}
