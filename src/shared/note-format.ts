/**
 * Reads the small part of markdown that notes support. The result is data for NoteText.svelte to put
 * on the page as text, never HTML, and anything it doesn't recognize stays as it was typed.
 */
export type Inline =
  string | { type: "strong" | "em"; children: Inline[] } | { type: "link"; href: string; children: Inline[] };

export type Block =
  { type: "text" | "heading"; children: Inline[] } | { type: "list"; ordered: boolean; items: ListItem[] };

export interface ListItem {
  /** The number as typed, such as "3.", or "•". */
  marker: string;
  blocks: Block[];
}

export interface Run {
  text: string;
  /** Part of the formatting itself, such as the stars around bold text. */
  mark: boolean;
  strong: boolean;
  em: boolean;
}

/** A line, or part of one, and where it starts in the note. */
interface Line {
  text: string;
  at: number;
}

const MARK = 1;
const STRONG = 2;
const EM = 4;
/** Told which characters are formatting, or are bold or italic. */
type Style = (from: number, to: number, kind: number) => void;
const ignore: Style = () => {};

const MARKER = /^([ \t]*)([-*]|\d{1,9}[.)])([ \t]+)(?=\S)/;
const RULE = /^[ \t]*([-*])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}#{1,6}[ \t]+(?=\S)/;
const FENCE = /^ {0,3}```/;
const MAX_DEPTH = 6;

const markerOf = (line: string) => (RULE.test(line) ? null : MARKER.exec(line));
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length;

/** Takes up to `width` columns of space off the start. */
function dedent(line: Line, width: number): Line {
  const { text } = line;
  let at = 0;
  for (let column = 0; at < text.length && column < width; at++) {
    if (text[at] === " ") column += 1;
    else if (text[at] === "\t") column += 4;
    else break;
  }
  return skip(line, at);
}

const skip = (line: Line, start: number): Line => ({ text: line.text.slice(start), at: line.at + start });

function linesOf(text: string): Line[] {
  let at = 0;
  return text.split("\n").map((line) => {
    const start = at;
    at += line.length + 1;
    return { text: line, at: start };
  });
}

export const parseNote = (text: string): Block[] => parseBlocks(linesOf(text.replace(/\r\n?/g, "\n")), 0, ignore);

/** The note exactly as typed, split where its look changes, for the box it's written in. */
export function styleNote(text: string): Run[] {
  const kinds = new Uint8Array(text.length);
  parseBlocks(linesOf(text), 0, (from, to, kind) => {
    for (let i = from; i < to; i++) kinds[i] |= kind;
  });
  const runs: Run[] = [];
  for (let from = 0, to = 1; from < text.length; from = to++) {
    while (to < text.length && kinds[to] === kinds[from]) to++;
    const kind = kinds[from];
    runs.push({
      text: text.slice(from, to),
      mark: (kind & MARK) > 0,
      strong: (kind & STRONG) > 0,
      em: (kind & EM) > 0,
    });
  }
  return runs;
}

function parseBlocks(lines: Line[], depth: number, style: Style): Block[] {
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
    if (FENCE.test(line.text)) {
      const end = lines.findIndex((other, at) => at > i && FENCE.test(other.text));
      if (end > 0) {
        for (; i < end; i++) addLine([lines[i].text]);
        addLine([lines[i].text]);
        continue;
      }
    }
    const heading = HEADING.exec(line.text);
    if (heading) {
      endText();
      style(line.at, line.at + heading[0].length, MARK);
      blocks.push({ type: "heading", children: parseInline(skip(line, heading[0].length), style) });
      continue;
    }
    const marker = depth < MAX_DEPTH && indentOf(line.text) <= 3 ? markerOf(line.text) : null;
    if (!marker) {
      addLine(parseInline(line, style));
      continue;
    }
    endText();
    style(line.at, line.at + marker[0].length, MARK);
    const indent = indentOf(line.text);
    const under: Line[] = [];
    // Lines indented under the item belong to it. Anything else ends the list, unlike in full markdown.
    while (i + 1 < lines.length && (!lines[i + 1].text.trim() || indentOf(lines[i + 1].text) >= indent + 2)) {
      under.push(lines[++i]);
    }
    const width = under.reduce(
      (least, l) => (l.text.trim() ? Math.min(least, indentOf(l.text)) : least),
      indent + marker[2].length + marker[3].length,
    );
    const ordered = marker[2].length > 1;
    const item: ListItem = { marker: ordered ? marker[2] : "•", blocks: [] };
    const last = blocks.at(-1);
    if (last?.type === "list" && last.ordered === ordered) last.items.push(item);
    else blocks.push({ type: "list", ordered, items: [item] });
    // The item's own line is always text, so "- 1. x" doesn't become a list in a list.
    const first = parseInline(skip(line, marker[0].length), style);
    const rest = parseBlocks(
      under.map((l) => dedent(l, width)),
      depth + 1,
      style,
    );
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
const charBefore = (line: string, at: number) =>
  /[^\p{M}]?\p{M}*$/u.exec(line.slice(Math.max(0, at - 16), at))![0] || " ";
const charAfter = (line: string, at: number) => (at < line.length ? String.fromCodePoint(line.codePointAt(at)!) : " ");

/** A link's name needs something to see in it, or its address would be hidden. */
const VISIBLE = /[^\s*_\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;

type Piece = Inline | Marks;
/** Stars or underscores in a row, which may start or end bold or italic. */
interface Marks {
  at: number;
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

function parseInline({ text: line, at: offset }: Line, style: Style, links = true): Inline[] {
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
        piece = { at: offset + start, char, size, opens, closes };
        const match = closes ? matching(marksOpen[char], size) : -1;
        if (match >= 0) marksOpen[char].length = match;
        else if (opens) marksOpen[char].push(size);
      }
    } else if (raw === undefined && links && !(url ? /[\p{L}\p{N}]/u : /!/).test(before)) {
      const typed = url ? trimAddress(url, marksOpen) : href;
      const address = webAddress(typed);
      if (url) end = start + typed.length;
      // parseInline shares PIECES, so its place is set again below.
      if (address && url) piece = { type: "link", href: address, children: [typed] };
      else if (address && VISIBLE.test(label)) {
        const name = { text: label, at: offset + start + 1 };
        style(name.at - 1, name.at, MARK);
        style(name.at + label.length, offset + end, MARK);
        piece = { type: "link", href: address, children: parseInline(name, style, false) };
      } else piece = line.slice(start, end);
    }
    pieces.push(line.slice(at, start), piece);
    at = PIECES.lastIndex = end;
  }
  pieces.push(line.slice(at));
  return emphasize(pieces, true, true, style);
}

function closing(pieces: Piece[], from: number, { char, size }: Marks) {
  for (let i = from; i < pieces.length; i++) {
    const piece = pieces[i];
    if (isMarks(piece) && piece.char === char && piece.closes && (piece.size === size || piece.size === 3)) return i;
  }
  return -1;
}

/** Turns matching marks into bold and italic. Each kind is used once per level, so nesting stays shallow. */
function emphasize(pieces: Piece[], strong: boolean, em: boolean, style: Style): Inline[] {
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
    const close = pieces[end] as Marks;
    const left = close.size - size;
    const closeAt = close.at + left;
    style(piece.at, piece.at + size, MARK);
    style(piece.at + size, closeAt, (size === 1 ? 0 : STRONG) | (size === 2 ? 0 : EM));
    style(closeAt, closeAt + size, MARK);
    if (left) inside.push({ at: close.at, char, size: left, opens: false, closes: true });
    const children = emphasize(inside, strong && size === 1, em && size === 2, style);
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
