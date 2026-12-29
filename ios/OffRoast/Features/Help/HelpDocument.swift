import Foundation

/// The website's help and privacy Markdown, parsed into blocks. It covers only what those files use.
nonisolated struct HelpDocument: Equatable, Sendable {
    enum Block: Equatable, Sendable {
        case heading(String)
        case paragraph(String)
        case list([String], isNumbered: Bool)
        case table(header: [String], rows: [[String]])
    }

    var title = ""
    var summary: String?
    var blocks: [Block] = []

    init(markdown: String) {
        var paragraph: [String] = []
        var items: [String] = []
        var isNumbered = false
        var rows: [[String]] = []

        func flush() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: " "))) }
            if !items.isEmpty { blocks.append(.list(items, isNumbered: isNumbered)) }
            if let header = rows.first { blocks.append(.table(header: header, rows: Array(rows.dropFirst()))) }
            paragraph = []
            items = []
            rows = []
        }

        for raw in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty {
                // A blank line between items doesn't end the list.
                if items.isEmpty { flush() }
            } else if title.isEmpty, line.hasPrefix("# ") {
                title = String(line.dropFirst(2))
            } else if summary == nil, blocks.isEmpty, line.hasPrefix("> ") {
                summary = String(line.dropFirst(2))
            } else if blocks.isEmpty, line.hasPrefix("Web page: ") {
                continue
            } else if let heading = line.firstMatch(of: /^#{2,6} +(.+)$/) {
                flush()
                blocks.append(.heading(String(heading.1)))
            } else if let item = line.firstMatch(of: /^(-|\d+\.) +(.+)$/) {
                let numbered = item.1 != "-"
                if items.isEmpty || numbered != isNumbered { flush() }
                isNumbered = numbered
                items.append(String(item.2))
            } else if line.hasPrefix("|") {
                if rows.isEmpty { flush() }
                let cells = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
                // The row of dashes under the header.
                if !cells.allSatisfy({ $0.allSatisfy { "-:".contains($0) } }) { rows.append(cells) }
            } else if !items.isEmpty, raw.hasPrefix(" ") {
                items[items.count - 1] += " " + line
            } else {
                if !items.isEmpty || !rows.isEmpty { flush() }
                paragraph.append(line)
            }
        }
        flush()
    }

    /// Bold, italics, code and links within a line.
    static func inline(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}
