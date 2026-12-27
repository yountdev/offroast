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
    var namePrompt: String = String(localized: "Name")
    /// Whether to say what the bag still needs. Add Bag waits until something has been typed.
    var showsRequirement = true

    @State private var isCustomWeight = false
    @Environment(\.accent) private var accent

    private static let weightPresets = [100, 200, 250, 300]
    private var isAdding: Bool { if case .add = mode { true } else { false } }

    var body: some View {
        Section {
            TextField("Name", text: $edit.name, prompt: Text(namePrompt))
                .textInputAutocapitalization(.words)
                .accessibilityIdentifier("edit-name")
            NamePickerRow(title: "Roaster", options: SavedNames.names(saved.roasters), selection: $edit.roaster)
        } footer: {
            if showsRequirement, !edit.isIdentifiable {
                Text("Add a name, roaster, origin, process or variety to save.")
                    .padding(.bottom, 8)
            }
        }

        Section {
            OptionalDateRow(title: "Roast Date", date: $edit.roastDate, range: ...Date.now)
            if case .add(let last) = mode, let last, !Calendar.current.isDateInToday(last) {
                lastBagShortcut(last)
            }
            Picker("Roast Level", selection: $edit.roastLevel) {
                Text("None").tag(RoastLevel?.none)
                ForEach(RoastLevel.allCases) { Text($0.title).tag(Optional($0)) }
            }
            weight
        } header: {
            Text("Roast")
        } footer: {
            if edit.roastDate == nil {
                Text("Without a roast date, Off Roast can't count how long this bag has rested.")
            }
        }

        Section("Coffee") {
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
                }
            }
        }

        // Its own section, as on the bag's page.
        if case .add = mode {
            Section("Tasting Notes") {
                NameListRow(title: "Tasting Notes", options: saved.tags("tasting_note"), selection: $edit.tastingNotes)
            }
        }

        if case .edit(let state) = mode, state == .open || state == .empty {
            Section("Dates") {
                OptionalDateRow(title: "Opened", date: $edit.openedOn, range: (edit.roastDate ?? .distantPast)...Date.now)
                if state == .empty {
                    OptionalDateRow(title: "Finished", date: $edit.emptiedOn, range: (edit.openedOn ?? edit.roastDate ?? .distantPast)...Date.now)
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
            Text("Product Page")
        } footer: {
            if case .add = mode, edit.problem == nil {
                Text("Off Roast looks for the bag's photo on this page.")
            }
        }
    }

    /// The website's Last Bag shortcut, for a bag from the same order. The date row already starts on today.
    private func lastBagShortcut(_ last: Date) -> some View {
        let isOn = edit.roastDate.map { Calendar.current.isDate($0, inSameDayAs: last) } ?? false
        return Button {
            edit.roastDate = last
        } label: {
            Label("Same as Last Bag, \(last.formatted(.dateTime.month(.abbreviated).day()))", systemImage: isOn ? "checkmark" : "arrow.uturn.backward")
        }
        .disabled(isOn)
    }

    /// Adding: the website's weight presets, with Other for a stepper. Editing: the stepper alone.
    @ViewBuilder private var weight: some View {
        if isAdding, !isCustomWeight, Self.weightPresets.contains(edit.amountG) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Weight (g)")
                FlowLayout(spacing: 6) {
                    ForEach(Self.weightPresets, id: \.self) { grams in
                        let isOn = edit.amountG == grams
                        Button { edit.amountG = grams } label: {
                            Text(grams, format: .number)
                                .foregroundStyle(isOn ? accent.tint : .primary)
                        }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .tint(isOn ? accent.tint : .secondary)
                            .accessibilityLabel("\(grams) g")
                            .accessibilityAddTraits(isOn ? .isSelected : [])
                            .accessibilityIdentifier("weight-\(grams)")
                    }
                    Button { withAnimation { isCustomWeight = true } } label: { Text("Other").foregroundStyle(.primary) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .tint(.secondary)
                }
                .monospacedDigit()
            }
        } else {
            stepper
        }
    }

    private var stepper: some View {
        Stepper(value: $edit.amountG, in: 25...5000, step: 25) {
            LabeledContent("Weight") {
                Text(Measurement(value: Double(edit.amountG), unit: UnitMass.grams), format: .measurement(width: .abbreviated, usage: .asProvided))
                    .monospacedDigit()
            }
        }
    }
}
