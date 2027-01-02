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
        guard let options else { return errorMessage == nil }
        if options.isEmpty { return query.isEmpty }
        return !matches.isEmpty
    }

    var body: some View {
        Form {
            Group {
                if let errorMessage {
                    Section {
                        SectionNote(error: errorMessage)
                        Button("Try Again") { Task { await load() } }
                    }
                }
                if let undo {
                    Section {
                        Button {
                            runner.start { await revert(undo) }
                        } label: {
                            HStack {
                                Label("Undo Merge of \(undo.from.name)", systemImage: "arrow.uturn.backward")
                                if runner.isBusy {
                                    Spacer()
                                    ProgressView()
                                }
                            }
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
            let loaded = try await Self.fetchOptions(for: list, using: session.client)
            restEnabled = loaded.restEnabled
            options = loaded.options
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
            await load()
            errorMessage = refreshError.localizedDescription
            return
        }
        await load()
    }
}

extension OptionListView {
    static func fetchOptions(for list: OptionList, using client: APIClient) async throws(APIError) -> (
        options: [ListOption], restEnabled: Bool
    ) {
        if list == .roasters {
            // `async let` doesn't carry typed throws, so bridge back to `APIError`.
            do {
                async let restEnabled = client.restWindowsEnabled()
                async let allOptions = client.listOptions()
                let (loadedRest, loadedOptions) = try await (restEnabled, allOptions)
                return (loadedOptions.options(in: list), loadedRest)
            } catch let error as APIError {
                throw error
            } catch is CancellationError {
                throw .cancelled
            } catch {
                throw .transport(error.localizedDescription)
            }
        }
        return (try await client.listOptions().options(in: list), false)
    }
}

struct OptionEditState: Equatable {
    let list: OptionList
    let optionID: ListOption.ID
    let restEnabled: Bool

    var savedName: String
    var savedFamily: NoteFamily?
    var savedRestDays: Int?

    var name: String
    var family: NoteFamily?
    var restDays: Int?

    init(list: OptionList, option: ListOption, restEnabled: Bool) {
        self.list = list
        optionID = option.id
        self.restEnabled = restEnabled
        let initialFamily = option.family.flatMap(NoteFamily.init)
        savedName = option.name
        savedFamily = initialFamily
        savedRestDays = option.restMinDays
        name = option.name
        family = initialFamily
        restDays = option.restMinDays
    }

    var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    var showsRest: Bool { list == .roasters && restEnabled }

    var isChanged: Bool {
        trimmedName != savedName
            || family != savedFamily
            || (showsRest && restDays != savedRestDays)
    }

    /// Runs pending edits sequentially, advancing the saved baseline after each completed call.
    mutating func save(using client: APIClient) async -> (didPersistAny: Bool, error: APIError?) {
        var didPersistAny = false
        do throws(APIError) {
            let targetName = trimmedName
            if targetName != savedName {
                try await client.rename(optionID, in: list, to: targetName)
                savedName = targetName
                didPersistAny = true
            }
            let targetFamily = family
            if targetFamily != savedFamily {
                try await client.setFamily(targetFamily, of: optionID)
                savedFamily = targetFamily
                didPersistAny = true
            }
            let targetRestDays = restDays
            if showsRest, targetRestDays != savedRestDays {
                try await client.setMinimumRest(targetRestDays, roaster: optionID)
                savedRestDays = targetRestDays
                didPersistAny = true
            }
            return (didPersistAny, nil)
        } catch {
            return (didPersistAny, error)
        }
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

    @State private var editState: OptionEditState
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
        _editState = State(initialValue: OptionEditState(list: list, option: option, restEnabled: restEnabled))
    }

    var body: some View {
        Form {
            Group {
                if let errorMessage {
                    Section { SectionNote(error: errorMessage) }
                }
                Section(titled: "Name") {
                    TextField("Name", text: $editState.name)
                        .accessibilityIdentifier("option-name")
                }
                if list == .tastingNotes {
                    Section {
                        Picker("Flavor Family", selection: $editState.family) {
                            Text("No Family").tag(NoteFamily?.none)
                            ForEach(NoteFamily.allCases) { Text($0.title).tag(NoteFamily?.some($0)) }
                        }
                    } footer: {
                        SectionNote("The family sets the note's color.")
                    }
                }
                if editState.showsRest {
                    Section {
                        LabeledContent("Minimum Rest") {
                            LiveIntegerField("By roast level", value: $editState.restDays)
                                .focused($isTypingDays)
                                .multilineTextAlignment(.trailing)
                        }
                        if let published = PublishedRest.find(editState.savedName), editState.restDays != published.days
                        {
                            Button("Use \(published.days) Days") { editState.restDays = published.days }
                        }
                    } footer: {
                        VStack(alignment: .leading, spacing: 6) {
                            SectionNote("Days. Leave empty to use the roast level's Ready day.")
                            if let published = PublishedRest.find(editState.savedName) {
                                SectionNote("\(editState.savedName) says \(published.stated).")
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
                                "Delete \(editState.savedName)?", isPresented: $isConfirmingDelete,
                                titleVisibility: .visible
                            ) {
                                Button("Delete", role: .destructive) {
                                    perform { try await session.client.deleteOption(option.id, in: list) }
                                }
                            }
                    }
                }
            }
            .warmRows()
            .disabled(isSaving)
        }
        .warmBackground()
        .navigationTitle(editState.savedName)
        .toolbarTitleDisplayMode(.inline)
        .navigationBackGuard(hasEdits: editState.isChanged, isSaving: isSaving) {
            isTypingDays = false
        }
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
                        .disabled(editState.trimmedName.isEmpty || !editState.isChanged)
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
            "Merge \(editState.savedName) into \(mergeTarget?.name ?? "")?",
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
        isTypingDays = false
        runner.start {
            errorMessage = nil
            var draft = editState
            let result = await draft.save(using: session.client)
            editState = draft
            if let error = result.error {
                errorMessage = error.localizedDescription
                session.handle(error)
                if result.didPersistAny, !error.isUnauthorized {
                    await store.refreshAfterMutation(with: session)
                    await changed(nil)
                }
                return
            }
            await store.refreshAfterMutation(with: session)
            await changed(nil)
            dismiss()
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
            await store.refreshAfterMutation(with: session)
            await changed(undo())
            dismiss()
        }
    }
}
