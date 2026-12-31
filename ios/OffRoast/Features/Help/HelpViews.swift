import OSLog
import SwiftUI

/// Shows the saved copy of a file at once, then the server's. Offers the website when there's neither.
private struct HelpLoader<Value, Content: View>: View {
    let path: String
    let webPath: String
    let parse: (Data) -> Value?
    @ViewBuilder let content: (Value) -> Content

    @State private var value: Value?
    @State private var failed = false

    var body: some View {
        Group {
            if let value {
                content(value)
            } else if failed {
                ContentUnavailableView {
                    EmptyTitle("Couldn't Load This Page", systemImage: "wifi.exclamationmark")
                } description: {
                    Text("Check your connection and try again.").foregroundStyle(Color.inkMuted)
                        .brandFont(.subheadline)
                } actions: {
                    Button("Try Again") { Task { await load() } }
                    Link("Open on the Website", destination: APIClient.configuredBaseURL.appending(path: webPath))
                        // Past the in-app routing, which would bring the reader back here.
                        .environment(\.openURL, OpenURLAction { _ in .systemAction })
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .warmBackground()
        .task { await load() }
    }

    private func load() async {
        let library = HelpLibrary()
        failed = false
        if value == nil { value = library.saved(path).flatMap(parse) }
        do {
            let data = try await library.fetch(path)
            if let fresh = parse(data) {
                value = fresh
            }
        } catch {
            Log.help.error("Fetching help \(path, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
        }
        failed = value == nil
    }
}

/// Opens help and privacy links as screens in the app, and everything else as usual.
private struct HelpLinks: ViewModifier {
    @State private var page: HelpPage?

    func body(content: Content) -> some View {
        content
            .environment(\.openURL, OpenURLAction { url in
                guard let linked = HelpPage(link: url, site: APIClient.configuredBaseURL) else { return .systemAction }
                page = linked
                return .handled
            })
            .navigationDestination(item: $page) { HelpPageView(page: $0) }
    }
}

struct HelpListView: View {
    var body: some View {
        HelpLoader(path: HelpLibrary.indexPath, webPath: "help") { data in
            do {
                return try JSONDecoder().decode(HelpIndex.self, from: data)
            } catch {
                Log.help.error("Decoding help index failed: \(String(describing: error), privacy: .private)")
                return nil
            }
        } content: { index in
            List {
                ForEach(index.groups, id: \.label) { group in
                    Section(titled: Text(verbatim: group.label)) {
                        ForEach(group.topics, id: \.slug) { topic in
                            NavigationLink {
                                HelpPageView(page: .topic(topic.slug))
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: topic.title).brandFont(.body)
                                    Text(verbatim: topic.summary).brandFont(.footnote).foregroundStyle(Color.inkMuted)
                                }
                            }
                        }
                    }
                    .warmRows()
                }
            }
        }
        .navigationTitle("Help")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct HelpPageView: View {
    let page: HelpPage

    var body: some View {
        HelpLoader(path: page.markdownPath, webPath: page.webPath) { data in
            let document = HelpDocument(markdown: String(decoding: data, as: UTF8.self))
            return document.blocks.isEmpty ? nil : document
        } content: { document in
            HelpDocumentView(document: document, showsSummary: page == .privacy)
        }
        .navigationBarTitleDisplayMode(.inline)
        .modifier(HelpLinks())
    }
}

private struct HelpDocumentView: View {
    let document: HelpDocument
    /// A topic's summary is already in the list it came from. Privacy's is its date.
    let showsSummary: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: document.title)
                        .brandFont(.title, weight: .bold)
                        .accessibilityAddTraits(.isHeader)
                    if showsSummary, let summary = document.summary {
                        Text(verbatim: summary).brandFont(.footnote).foregroundStyle(Color.inkMuted)
                    }
                }
                ForEach(Array(document.blocks.enumerated()), id: \.offset) { _, block in
                    view(for: block)
                }
            }
            .padding(20)
            .frame(maxWidth: 640, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .textSelection(.enabled)
    }

    @ViewBuilder private func view(for block: HelpDocument.Block) -> some View {
        switch block {
        case .heading(let text):
            Text(HelpDocument.inline(text))
                .brandFont(.headline)
                .padding(.top, 12)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            prose(text)
        case .list(let items, let isNumbered):
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(verbatim: isNumbered ? "\(index + 1)." : "•")
                            .brandFont(.body, monospacedDigits: true)
                            .foregroundStyle(Color.inkMuted)
                        prose(item)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        case .table(let header, let rows):
            HelpTable(header: header, rows: rows)
        }
    }

    private func prose(_ text: String) -> some View {
        Text(HelpDocument.inline(text))
            .brandFont(.body)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Columns, or one stack per row once the text is too large for them.
private struct HelpTable: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let header: [String]
    let rows: [[String]]

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(zip(header, row).enumerated()), id: \.offset) { index, cell in
                            Text(verbatim: index == 0 ? cell.1 : "\(cell.0): \(cell.1)")
                                .brandFont(.body, weight: index == 0 ? .semibold : nil)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        } else {
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
                GridRow {
                    ForEach(Array(header.enumerated()), id: \.offset) { _, cell in
                        Text(verbatim: cell).brandFont(.footnote, weight: .semibold).foregroundStyle(Color.inkMuted)
                    }
                }
                Divider()
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            Text(verbatim: cell).brandFont(.subheadline, monospacedDigits: true)
                        }
                    }
                }
            }
        }
    }
}
