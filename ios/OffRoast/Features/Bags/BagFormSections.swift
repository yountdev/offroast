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

    private static let weightPresets = [100, 200, 250, 300]
    private var isAdding: Bool { if case .add = mode { true } else { false } }

    var body: some View {
        Section {
            TextField("Name", text: $edit.name, prompt: Text(namePrompt))
                .textInputAutocapitalization(.words)
                .accessibilityIdentifier("edit-name")
            NamePickerRow(title: "Roaster", options: SavedNames.names(saved.roasters), selection: $edit.roaster)
        } footer: {
            if !edit.isIdentifiable {
                Text("Add a name, roaster, origin, process or variety.")
            }
        }

        Section {
            OptionalDateRow(title: "Roasted", date: $edit.roastDate, range: ...Date.now)
            if case .add(let last) = mode, edit.roastDate != nil {
                roastShortcuts(last: last)
            }
            Picker("Roast Level", selection: $edit.roastLevel) {
                Text("Not Set").tag(RoastLevel?.none)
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
            if case .add = mode {
                NameListRow(title: "Tasting Notes", options: saved.tags("tasting_note"), selection: $edit.tastingNotes)
            }
            Picker("Caffeine", selection: $edit.caffeine.animation()) {
                ForEach(Caffeine.allCases, id: \.self) { Text($0.title) }
            }
            if edit.caffeine == .decaf {
                TextField("Decaf Method", text: $edit.decafMethod, prompt: Text("Decaf Method"))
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
            TextField("Product Link", text: $edit.productUrl, prompt: Text("Product Link"))
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        } footer: {
            if case .add = mode, edit.problem == nil {
                Text("Off Roast looks for the bag's photo on this page.")
            }
        }
    }

    /// The website's Today and Last Bag shortcuts, as small buttons under the date.
    private func roastShortcuts(last: Date?) -> some View {
        HStack(spacing: 8) {
            shortcut(String(localized: "Today"), date: .now)
            if let last, !Calendar.current.isDateInToday(last) {
                shortcut(String(localized: "Last Bag, \(last.formatted(.dateTime.month(.abbreviated).day()))"), date: last)
            }
        }
    }

    private func shortcut(_ title: String, date: Date) -> some View {
        let isOn = edit.roastDate.map { Calendar.current.isDate($0, inSameDayAs: date) } ?? false
        return Button(title) { edit.roastDate = date }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .tint(isOn ? .accentColor : .secondary)
            .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    /// A stepper, plus the website's weight presets as small buttons when adding.
    @ViewBuilder private var weight: some View {
        stepper
        if isAdding {
            HStack(spacing: 8) {
                ForEach(Self.weightPresets, id: \.self) { grams in
                    let isOn = edit.amountG == grams
                    Button(String(localized: "\(grams) g")) { edit.amountG = grams }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .tint(isOn ? .accentColor : .secondary)
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                        .accessibilityIdentifier("weight-\(grams)")
                }
            }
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
