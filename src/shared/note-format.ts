/**
 * Reads the small part of markdown that notes support. The result is data for NoteText.svelte to put
 * on the page as text, never HTML, and anything it doesn't recognize stays as it was typed.
 */
export type Inline = string | { type: "strong" | "em"; children: Inline[] } | { type: "link"; href: string; children: Inline[] };

export type Block = { type: "text" | "heading"; children: Inline[] } | { type: "list"; ordered: boolean; items: ListItem[] };

export interface ListItem {
  /** The number as typed, such as "3.", or "•". */
  marker: string;
  blocks: Block[];
}

const MARKER = /^([ \t]*)([-*]|\d{1,9}[.)])([ \t]+)(?=\S)/;
const RULE = /^[ \t]*([-*])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}#{1,6}[ \t]+(?=\S)/;
const FENCE = /^ {0,3}```/;
const MAX_DEPTH = 6;

const markerOf = (line: string) => (RULE.test(line) ? null : MARKER.exec(line));
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length;

/** Takes up to `width` columns of space off the start. */
function dedent(line: string, width: number) {
  let at = 0;
  for (let column = 0; at < line.length && column < width; at++) {
    if (line[at] === " ") column += 1;
    else if (line[at] === "\t") column += 4;
    else break;
  }
  return line.slice(at);
}

export const parseNote = (text: string): Block[] => parseBlocks(text.replace(/\r\n?/g, "\n").split("\n"), 0);

function parseBlocks(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let text: Inline[] = [];
  const addLine = (line: Inline[]) => {
    if (text.length) text.push("\n");
    // An empty string holds the place of a blank line.
    text.push(...(line.length ? line : [""]));
  };
  const endText = () => {
    if (!text.length) return;
    // The browser drops one line break at the end of a block, so a blank last line needs its own.
    if (text.at(-1) === "") text.push("\n");
    blocks.push({ type: "text", children: join(text) });
    text = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) {
      const end = lines.findIndex((other, at) => at > i && FENCE.test(other));
      if (end > 0) {
        for (; i < end; i++) addLine([lines[i]]);
        addLine([lines[i]]);
        continue;
      }
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endText();
      blocks.push({ type: "heading", children: parseInline(line.slice(heading[0].length)) });
      continue;
    }
    const marker = depth < MAX_DEPTH && indentOf(line) <= 3 ? markerOf(line) : null;
    if (!marker) {
      addLine(parseInline(line));
      continue;
    }
    endText();
    const indent = indentOf(line);
    const under: string[] = [];
    // Lines indented under the item belong to it. Anything else ends the list, unlike in full markdown.
    while (i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) >= indent + 2)) {
      under.push(lines[++i]);
    }
    const width = under.reduce((least, l) => (l.trim() ? Math.min(least, indentOf(l)) : least), indent + marker[2].length + marker[3].length);
    const ordered = marker[2].length > 1;
    const item: ListItem = { marker: ordered ? marker[2] : "•", blocks: [] };
    const last = blocks.at(-1);
    if (last?.type === "list" && last.ordered === ordered) last.items.push(item);
    else blocks.push({ type: "list", ordered, items: [item] });
    // The item's own line is always text, so "- 1. x" doesn't become a list in a list.
    const first = parseInline(line.slice(marker[0].length));
    const rest = parseBlocks(under.map((l) => dedent(l, width)), depth + 1);
    if (rest[0]?.type === "text") rest[0].children = join([...first, "\n", ...rest[0].children]);
    else rest.unshift({ type: "text", children: first });
    item.blocks = rest;
  }
  endText();
  return blocks;
}

function join(parts: Inline[]): Inline[] {
  const joined: Inline[] = [];
  for (const part of parts) {
    if (typeof part === "string" && typeof joined.at(-1) === "string") joined[joined.length - 1] += part;
    else if (part !== "") joined.push(part);
  }
  return joined;
}

const PIECES = new RegExp(
  [
    /(?<raw>\\[*_]+|`[^`]+`|!\[[^[\]]*\]\([^()]*\))/, // Escaped marks, code and images stay as typed.
    /\[(?<label>[^[\]]+)\]\((?<href>https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)\)/,
    /(?<url>(?:https?:\/\/|www\.(?=[\p{L}\p{N}]))[^\s<>"`]+)/u,
    /(?<marks>\*+|_+)/,
  ]
    .map((part) => part.source)
    .join("|"),
  "giu",
);

/** Next to one of these a mark isn't formatting, as in 15g*2*3, finca_el_paraiso or x.test/_a_/b. */
const WORD = { "*": /[\p{Script=Latin}\p{N}]/u, _: /[\p{L}\p{N}/]/u };

/** The whole character before `at`, without accents stored as characters of their own. */
const charBefore = (line: string, at: number) => /[^\p{M}]?\p{M}*$/u.exec(line.slice(Math.max(0, at - 16), at))![0] || " ";
const charAfter = (line: string, at: number) => (at < line.length ? String.fromCodePoint(line.codePointAt(at)!) : " ");

/** A link's name needs something to see in it, or its address would be hidden. */
const VISIBLE = /[^\s*_\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;

type Piece = Inline | Marks;
/** Stars or underscores in a row, which may start or end bold or italic. */
interface Marks {
  char: "*" | "_";
  size: number;
  opens: boolean;
  closes: boolean;
}
const isMarks = (piece: Piece): piece is Marks => typeof piece === "object" && "size" in piece;

function webAddress(typed: string) {
  const href = /^www\./i.test(typed) ? `https://${typed}` : typed;
  try {
    return /^https?:$/.test(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
}

/** Sizes of the marks still open for each character. */
type Open = Record<Marks["char"], number[]>;

/** Which open mark a row of this many could close, or -1. */
const matching = (sizes: number[], size: number) => (size === 3 ? sizes.length - 1 : sizes.lastIndexOf(size));

/** Leaves out punctuation after an address, a closing bracket that has no opening one, and marks that could close earlier ones. */
function trimAddress(url: string, marksOpen: Open) {
  let open = url.split("(").length - url.split(")").length;
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1];
    if (last === ")" && open < 0) open++;
    else if (last === "*" || last === "_") {
      let from = end - 1;
      while (url[from - 1] === last) from--;
      const sizes = [...marksOpen[last]];
      while (sizes.length && sizes.at(-1)! <= end - from) end -= sizes.pop()!;
      if (end > from) break;
      end = from + 1;
    } else if (!/[.,;:!?'\]]/.test(last)) break;
  }
  return url.slice(0, end);
}

function parseInline(line: string, links = true): Inline[] {
  const pieces: Piece[] = [];
  const marksOpen: Open = { "*": [], _: [] };
  let at = 0;
  PIECES.lastIndex = 0;
  for (let match = PIECES.exec(line); match; match = PIECES.exec(line)) {
    const { raw, label, href, url, marks } = match.groups!;
    const start = match.index;
    let end = PIECES.lastIndex;
    let piece: Piece = match[0];
    const before = charBefore(line, start);
    if (marks) {
      const char = marks[0] as Marks["char"];
      const after = charAfter(line, end);
      const size = marks.length;
      if (size <= 3) {
        const opens = /\S/.test(after) && !WORD[char].test(before);
        const closes = /\S/.test(before) && !WORD[char].test(after);
        piece = { char, size, opens, closes };
        const match = closes ? matching(marksOpen[char], size) : -1;
        if (match >= 0) marksOpen[char].length = match;
        else if (opens) marksOpen[char].push(size);
      }
    } else if (raw === undefined && links && !(url ? /[\p{L}\p{N}]/u : /!/).test(before)) {
      const typed = url ? trimAddress(url, marksOpen) : href;
      const address = webAddress(typed);
      if (url) end = start + typed.length;
      // parseInline shares PIECES, so its place is set again below.
      if (address && (url || VISIBLE.test(label))) piece = { type: "link", href: address, children: url ? [typed] : parseInline(label, false) };
      else piece = line.slice(start, end);
    }
    pieces.push(line.slice(at, start), piece);
    at = PIECES.lastIndex = end;
  }
  pieces.push(line.slice(at));
  return emphasize(pieces, true, true);
}

function closing(pieces: Piece[], from: number, { char, size }: Marks) {
  for (let i = from; i < pieces.length; i++) {
    const piece = pieces[i];
    if (isMarks(piece) && piece.char === char && piece.closes && (piece.size === size || piece.size === 3)) return i;
  }
  return -1;
}

/** Turns matching marks into bold and italic. Each kind is used once per level, so nesting stays shallow. */
function emphasize(pieces: Piece[], strong: boolean, em: boolean): Inline[] {
  const out: Inline[] = [];
  const unmatched = new Set<string>();
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!isMarks(piece)) {
      out.push(piece);
      continue;
    }
    const { char, size } = piece;
    const typed = char.repeat(size);
    const allowed = piece.opens && !unmatched.has(typed) && (size === 1 || strong) && (size === 2 || em);
    const end = allowed ? closing(pieces, i + 1, piece) : -1;
    if (end < 0) {
      if (allowed) unmatched.add(typed);
      out.push(typed);
      continue;
    }
    const inside = pieces.slice(i + 1, end);
    const left = (pieces[end] as Marks).size - size;
    if (left) inside.push({ char, size: left, opens: false, closes: true });
    const children = emphasize(inside, strong && size === 1, em && size === 2);
    if (size === 3) out.push({ type: "strong", children: [{ type: "em", children }] });
    else out.push({ type: size === 2 ? "strong" : "em", children });
    i = end;
  }
  return join(out);
}

/** What Enter should do at `caret` in a list: the text to replace, and what goes there. Null means a plain new line. */
export function continueList(text: string, caret: number): { from: number; to: number; insert: string } | null {
  const from = text.lastIndexOf("\n", caret - 1) + 1;
  const next = text.indexOf("\n", caret);
  const to = next < 0 ? text.length : next;
  const line = text.slice(from, to);
  const empty = /^[ \t]*(?:[-*]|\d{1,9}[.)])[ \t]+$/.test(line);
  if (empty) return { from, to, insert: "" };
  const marker = markerOf(line);
  if (!marker || caret < from + marker[0].length) return null;
  const [, indent, sign, space] = marker;
  const following = sign.length > 1 ? `${Number(sign.slice(0, -1)) + 1}${sign.at(-1)}` : sign;
  return { from: caret, to: caret, insert: `\n${indent}${following}${space}` };
}
