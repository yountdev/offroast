import SwiftUI

/// The fields Add Bag and Edit Bag share, so both read the same way.
struct BagFormSections: View {
    enum Mode: Equatable {
        case add(lastRoastDate: Date?)
        case edit(state: BagState)
    }

    @Binding var edit: BagEdit
    let saved: SavedNames
    let mode: Mode
    /// What the bag is called when it has no name, shown as the name field's prompt.
    var namePrompt: String?
    /// Whether to say what the bag still needs. Add Bag waits until something has been typed.
    var showsRequirement = true

    @State private var isCustomWeight = false
    @Environment(BagStore.self) private var store
    @FocusState private var isTypingAgtron: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var weightPresets: [Int] { saved.weightPresets ?? [100, 200, 250, 300] }
    private var isAdding: Bool { if case .add = mode { true } else { false } }

    var body: some View {
        Section {
            // A long name needs the whole row at accessibility sizes.
            if typeSize.isAccessibilitySize {
                nameField(prompt: namePrompt ?? String(localized: "Name"))
            } else {
                LabeledContent("Name") {
                    nameField(prompt: namePrompt ?? String(localized: "Optional")).multilineTextAlignment(.trailing)
                }
            }
            NamePickerRow(title: "Roaster", options: SavedNames.names(saved.roasters), selection: $edit.roaster)
        } footer: {
            if showsRequirement, !edit.isIdentifiable {
                SectionNote("Add a name, roaster, origin, process or variety to save.")
                    .padding(.bottom, 8)
            }
        }

        Section {
            OptionalDateRow(title: "Roast Date", date: $edit.roastDate, range: ...Date.now)
            if case .add(let last) = mode, let last {
                lastBagShortcut(last)
            }
            Picker("Roast Level", selection: $edit.roastLevel) {
                Text("None").tag(RoastLevel?.none)
                ForEach(RoastLevel.allCases) { Text($0.title).tag(Optional($0)) }
            }
            if store.stats?.settings.agtronEnabled == true {
                agtron
            }
            weight
        } header: {
            SectionTitle(title: "Roast")
        } footer: {
            if edit.roastDate == nil {
                SectionNote("Without a roast date, Off Roast can't count how long this bag has rested.")
            }
        }

        Section(titled: "Coffee") {
            NamePickerRow(title: "Origin", options: SavedNames.names(saved.origins), selection: $edit.origin)
            NamePickerRow(title: "Region", options: SavedNames.names(saved.regions), selection: $edit.region)
            NamePickerRow(title: "Producer", options: SavedNames.names(saved.producers), selection: $edit.producer)
            NamePickerRow(title: "Farm", options: SavedNames.names(saved.farms), selection: $edit.farm)
            NameListRow(title: "Process", options: saved.tags("processing"), selection: $edit.processing)
            NameListRow(title: "Variety", options: saved.tags("varietal"), selection: $edit.varietals)
            Picker("Caffeine", selection: $edit.caffeine.animation()) {
                ForEach(Caffeine.allCases, id: \.self) { Text($0.title) }
            }
            if edit.caffeine == .decaf {
                LabeledContent("Decaf Method") {
                    TextField("Decaf Method", text: $edit.decafMethod, prompt: Text("Optional"))
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(Color.primary)
                }
            }
        }

        Section {
            NameListRow(title: "Tasting Notes", options: saved.tags("tasting_note"), selection: $edit.tastingNotes)
        }

        if case .edit(let state) = mode, state == .open || state == .empty {
            Section(titled: "Dates") {
                OptionalDateRow(
                    title: "Opened", date: $edit.openedOn, range: (edit.roastDate ?? .distantPast)...Date.now)
                if state == .empty {
                    OptionalDateRow(
                        title: "Finished", date: $edit.emptiedOn,
                        range: (edit.openedOn ?? edit.roastDate ?? .distantPast)...Date.now)
                }
            }
        }

        Section {
            TextField("Product Link", text: $edit.productUrl, prompt: Text(verbatim: "https://"))
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        } header: {
            SectionTitle(title: "Product Page")
        } footer: {
            if case .add = mode, edit.problem == nil {
                SectionNote("Off Roast looks for the bag's photo on this page.")
            }
        }
    }

    @ViewBuilder private var agtron: some View {
        LabeledContent("Agtron (Ground)") {
            TextField("Agtron", value: $edit.agtron, format: .number, prompt: Text("Optional"))
                .keyboardType(.numberPad)
                .focused($isTypingAgtron)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(Color.primary)
                .toolbar {
                    if isTypingAgtron {
                        ToolbarItemGroup(placement: .keyboard) {
                            Spacer()
                            Button("Done") { isTypingAgtron = false }
                        }
                    }
                }
        }
        if let reading = edit.agtron, (0...150).contains(reading) {
            let level = RoastLevel.reading(agtron: reading)
            if level != edit.roastLevel {
                Button("Reads as \(level.title.lowercased()). Use It") { edit.roastLevel = level }
            }
        }
    }

    private func nameField(prompt: String) -> some View {
        TextField("Name", text: $edit.name, prompt: Text(prompt))
            .textInputAutocapitalization(.words)
            .foregroundStyle(Color.primary)
            .accessibilityIdentifier("edit-name")
    }

    /// The website's Last Bag shortcut, for a bag from the same order.
    private func lastBagShortcut(_ last: Date) -> some View {
        let isOn = edit.roastDate.map { Calendar.current.isDate($0, inSameDayAs: last) } ?? false
        return Button {
            edit.roastDate = last
        } label: {
            Label(
                "Same as Last Bag, \(last.formatted(.dateTime.month(.abbreviated).day()))",
                systemImage: isOn ? "checkmark" : "arrow.uturn.backward"
            )
            .labelStyle(RoomyLabelStyle())
        }
        .disabled(isOn)
    }

    /// The website's weight presets, with Other for a stepper. An odd size being edited starts on the stepper.
    @ViewBuilder private var weight: some View {
        // Like the website, a size outside the presets leaves none selected until one is picked or Other.
        if !isCustomWeight, isAdding || weightPresets.contains(edit.amountG) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Weight (g)")
                // Zero stands for Other, which swaps in the stepper.
                Picker(
                    "Weight",
                    selection: Binding(
                        get: { edit.amountG },
                        set: { grams in
                            if grams == 0 { withAnimation { isCustomWeight = true } } else { edit.amountG = grams }
                        }
                    )
                ) {
                    ForEach(weightPresets, id: \.self) { Text($0, format: .number).tag($0) }
                    Text("Other").tag(0)
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("weight")
            }
        } else {
            stepper
        }
    }

    @ViewBuilder private var stepper: some View {
        let label = LabeledContent("Weight") {
            Text(Rewind.grams(edit.amountG))
                .foregroundStyle(Color.inkMuted)
        }
        // Beside the buttons there's no room for "Weight" at accessibility sizes.
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 8) {
                label
                Stepper("Weight", value: $edit.amountG, in: 25...5000, step: 25).labelsHidden()
            }
        } else {
            Stepper(value: $edit.amountG, in: 25...5000, step: 25) { label }
        }
    }
}
