import Foundation

/// The small part of markdown that notes support, following the website's `src/shared/note-format.ts`:
/// headings, bulleted and numbered lists that nest by indent, and bold, italic and links within a line.
nonisolated enum NoteFormat {
    struct Line: Hashable, Identifiable {
        enum Kind: Hashable {
            case text, heading
            /// "•", or the number as typed, such as "3.".
            case item(marker: String)
        }

        let id: Int
        var kind: Kind
        /// How many lists the line sits inside.
        var depth: Int
        var text: AttributedString
    }

    private static let maxDepth = 6

    static func lines(_ body: String) -> [Line] {
        var lines: [Line] = []
        // The indents of the list items the current line could still belong to.
        var open: [Int] = []
        for raw in body.replacing("\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false) {
            let indent = raw.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
            let content = String(raw.drop { $0 == " " || $0 == "\t" })
            if !content.isEmpty {
                while let last = open.last, indent < last + 2 { open.removeLast() }
            }
            var kind = Line.Kind.text
            var text = content
            if let heading = content.prefixMatch(of: /#{1,6}[ \t]+(?=\S)/), indent <= 3 || !open.isEmpty {
                kind = .heading
                text = String(content[heading.range.upperBound...])
            } else if open.count < maxDepth, content.wholeMatch(of: /(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}/) == nil,
                      let item = content.prefixMatch(of: /([-*]|[0-9]{1,9}[.)])[ \t]+(?=\S)/) {
                kind = .item(marker: item.1.count > 1 ? String(item.1) : "•")
                text = String(content[item.range.upperBound...])
            }
            var depth = open.count
            if case .item = kind { open.append(indent) }
            if content.isEmpty { depth = 0 }
            lines.append(Line(id: lines.count, kind: kind, depth: depth, text: inline(text)))
        }
        return lines
    }

    private static func inline(_ text: String) -> AttributedString {
        // A star between letters or numbers, as in 15g*2*3, isn't formatting.
        let escaped = text.replacing(/([\p{L}\p{N}])\*(?=[\p{L}\p{N}])/) { "\($0.1)\\*" }
        return (try? AttributedString(markdown: escaped, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(text)
    }
}
