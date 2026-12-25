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
// One # stays as typed, since "# of pours: 3" is an ordinary line.
const HEADING = /^ {0,3}#{2,6}[ \t]+(?=\S)/;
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
    /(?<raw>\\\*+|`[^`]+`|!\[[^[\]]*\]\([^()]*\))/, // Escaped stars, code and images stay as typed.
    /\[(?<label>[^[\]]+)\]\((?<href>https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)\)/,
    /(?<url>(?:https?:\/\/|www\.(?=[\p{L}\p{N}]))[^\s<>"`]+)/u,
    /(?<stars>\*+)/,
  ]
    .map((part) => part.source)
    .join("|"),
  "giu",
);

/** Letters and digits next to a star mean it isn't formatting, as in 15g*2*3. */
const WORD = /[\p{Script=Latin}\p{N}]/u;

/** A link's name needs something to see in it, or its address would be hidden. */
const VISIBLE = /[^\s*\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;

type Piece = Inline | Stars;
interface Stars {
  stars: number;
  opens: boolean;
  closes: boolean;
}
const isStars = (piece: Piece): piece is Stars => typeof piece === "object" && "stars" in piece;

function webAddress(typed: string) {
  const href = /^www\./i.test(typed) ? `https://${typed}` : typed;
  try {
    return /^https?:$/.test(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
}

/** Leaves out punctuation after an address, and a closing bracket that has no opening one. */
function trimAddress(url: string) {
  let open = url.split("(").length - url.split(")").length;
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1];
    if (last === ")" && open < 0) open++;
    else if (!/[.,;:!?'*_\]]/.test(last)) break;
  }
  return url.slice(0, end);
}

function parseInline(line: string, links = true): Inline[] {
  const pieces: Piece[] = [];
  let at = 0;
  PIECES.lastIndex = 0;
  for (let match = PIECES.exec(line); match; match = PIECES.exec(line)) {
    const { raw, label, href, url, stars } = match.groups!;
    const start = match.index;
    let end = PIECES.lastIndex;
    let piece: Piece = match[0];
    if (stars) {
      const before = line[start - 1] ?? " ";
      const after = line[end] ?? " ";
      if (stars.length <= 3) piece = { stars: stars.length, opens: /\S/.test(after) && !WORD.test(before), closes: /\S/.test(before) && !WORD.test(after) };
    } else if (raw === undefined && links && !(url ? /[\p{L}\p{N}]/u : /!/).test(line[start - 1] ?? "")) {
      const typed = url ? trimAddress(url) : href;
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

function closing(pieces: Piece[], from: number, size: number) {
  for (let i = from; i < pieces.length; i++) {
    const piece = pieces[i];
    if (isStars(piece) && piece.closes && (piece.stars === size || piece.stars === 3)) return i;
  }
  return -1;
}

/** Turns matching stars into bold and italic. Each kind is used once per level, so nesting stays shallow. */
function emphasize(pieces: Piece[], strong: boolean, em: boolean): Inline[] {
  const out: Inline[] = [];
  const unmatched = new Set<number>();
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!isStars(piece)) {
      out.push(piece);
      continue;
    }
    const size = piece.stars;
    const allowed = piece.opens && !unmatched.has(size) && (size === 1 || strong) && (size === 2 || em);
    const end = allowed ? closing(pieces, i + 1, size) : -1;
    if (end < 0) {
      if (allowed) unmatched.add(size);
      out.push("*".repeat(size));
      continue;
    }
    const inside = pieces.slice(i + 1, end);
    const left = (pieces[end] as Stars).stars - size;
    if (left) inside.push({ stars: left, opens: false, closes: true });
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
