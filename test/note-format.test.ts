import { expect, it } from "vitest";
import { continueList, parseNote, styleNote, type Block, type Inline } from "../src/shared/note-format";

const text = (...children: Inline[]): Block => ({ type: "text", children });
const strong = (...children: Inline[]): Inline => ({ type: "strong", children });
const em = (...children: Inline[]): Inline => ({ type: "em", children });
const link = (href: string, ...children: Inline[]): Inline => ({ type: "link", href, children });

it("leaves ordinary text alone", () => {
  for (const note of [
    "15g * 2 * 3",
    "15g*2*3",
    "5*3 and 4*2",
    "3x**2**y",
    "2:50.",
    "#1 grind",
    "94°C",
    "~3:05",
    "~3:05 to ~3:10~",
    "   three spaces\n     five",
    "finca_el_paraiso and snake__case",
    "x.test/_a_/b_c",
    "_____",
    "a _ b _ c",
    "\\_not italic\\_",
    "_a*",
    "Grind\n---\nmore",
    "Grind\n===",
    "- - -",
    "* * *",
    "***",
    "-5 clicks",
    "+ 10s longer",
    "-",
    "a\n\n\nb",
    "Rated 5* and 4*",
    "¯\\_(ツ)_/¯",
    "\\*not italic\\*",
    "*",
    "**",
    "* ",
    "****x****",
    "&lt;b&gt; &amp;",
    "> quoted",
    "| a | b |\n| - | - |",
    "```\n- **a**\n```",
    "`**a**`",
    "![photo](https://x.test/a.png)",
    "[a]: https",
    "[text](notes.txt)",
    "[ref][1]",
    "https://",
    "www.",
    "[ ](https://x.test)",
    "[\u200b\u2060](https://x.test)",
    "[**\u200b**](https://x.test)",
    "[_\u200b_](https://x.test)",
    "[\u3164](https://x.test)",
    "a\n    - code",
  ])
    expect(parseNote(note), note).toEqual([text(note)]);
});

it("reads bold, italic and headings", () => {
  expect(parseNote("a **b** and *c*, *d*.")).toEqual([text("a ", strong("b"), " and ", em("c"), ", ", em("d"), ".")]);
  expect(parseNote("***x*** **a *b*** *a **b** c*")).toEqual([
    text(strong(em("x")), " ", strong("a ", em("b")), " ", em("a ", strong("b"), " c")),
  ]);
  expect(parseNote("## Brew *two*\nSweet")).toEqual([
    { type: "heading", children: ["Brew ", em("two")] },
    text("Sweet"),
  ]);
  expect(parseNote("_a_ __b__ ___c___, _finca_el_paraiso_ **_d_** _**e** f_")).toEqual([
    text(
      em("a"),
      " ",
      strong("b"),
      " ",
      strong(em("c")),
      ", ",
      em("finca_el_paraiso"),
      " ",
      strong(em("d")),
      " ",
      em(strong("e"), " f"),
    ),
  ]);
  expect(parseNote("# One\n#1 grind")).toEqual([{ type: "heading", children: ["One"] }, text("#1 grind")]);
  expect(parseNote("**a\nb**")).toEqual([text("**a\nb**")]);
});

it("reads web addresses, and leaves out punctuation after them", () => {
  expect(parseNote("See https://x.test/a_b_/_c_*c*d?e=1&f=2.")).toEqual([
    text("See ", link("https://x.test/a_b_/_c_*c*d?e=1&f=2", "https://x.test/a_b_/_c_*c*d?e=1&f=2"), "."),
  ]);
  expect(parseNote("(www.x.test) **https://x.test**")).toEqual([
    text("(", link("https://www.x.test", "www.x.test"), ") ", strong(link("https://x.test", "https://x.test"))),
  ]);
  expect(parseNote("https://x.test/a_(b)")).toEqual([text(link("https://x.test/a_(b)", "https://x.test/a_(b)"))]);
  expect(parseNote("[the **shop**](https://x.test/a_(b))!")).toEqual([
    text(link("https://x.test/a_(b)", "the ", strong("shop")), "!"),
  ]);
});

it("keeps a mark at the end of an address unless it closes an earlier one", () => {
  const same = (url: string) => link(url, url);
  const page = "https://x.test/_coffee_";
  expect(parseNote(`${page} ${page}. (https://x.test/a*) https://x.test/a__`)).toEqual([
    text(same(page), " ", same(page), ". (", same("https://x.test/a*"), ") ", same("https://x.test/a__")),
  ]);
  expect(parseNote("_https://x.test_ __https://x.test/_b___ ***https://x.test***")).toEqual([
    text(em(same("https://x.test")), " ", strong(same("https://x.test/_b_")), " ", strong(em(same("https://x.test")))),
  ]);
  expect(parseNote("**see _https://x.test_** *a* https://x.test/b*")).toEqual([
    text(strong("see ", em(same("https://x.test"))), " ", em("a"), " ", same("https://x.test/b*")),
  ]);
});

it("treats letters of every kind as part of a word", () => {
  for (const note of [
    "हिन्दी_नाम_ x",
    "cafe\u0301_a_ b",
    "caf\u00e9_v2_\u{20bb7}野",
    "\u{20bb7}_a_ b",
    "コーヒー_a_ b",
    "кофе_a_ b",
    "cafe\u0301*a* b",
  ])
    expect(parseNote(note), note).toEqual([text(note)]);
  expect(parseNote("_कॉफ़ी_ _cafe\u0301_")).toEqual([text(em("कॉफ़ी"), " ", em("cafe\u0301"))]);
});

it("never links to anything but http and https", () => {
  for (const note of [
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x]( javascript:alert(1))",
    "[x](java\tscript:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](vbscript:x)",
    "[x](//evil.test)",
    "[x](/settings)",
    "[x](mailto:a@b.test)",
    "javascript:alert(1)",
    "[x](&#106;avascript:alert(1))",
    "[x](https://[bad)",
  ])
    expect(JSON.stringify(parseNote(note)), note).not.toContain('"link"');
});

it("keeps the numbers as typed", () => {
  const markers = (note: string) =>
    parseNote(note).flatMap((b) => (b.type === "list" ? b.items.map((i) => i.marker) : []));
  expect(markers("3. Third pour\n4. Fourth")).toEqual(["3.", "4."]);
  expect(markers("1) a\n1) b\n07. c")).toEqual(["1)", "1)", "07."]);
  expect(markers("- a\n* b")).toEqual(["•", "•"]);
});

it("nests lists, and ends one at the first line that isn't indented", () => {
  const item = (marker: string, ...blocks: Block[]) => ({ marker, blocks });
  expect(parseNote("1. a\n  - b\n    - c\n2. d\nafter")).toEqual([
    {
      type: "list",
      ordered: true,
      items: [
        item("1.", text("a"), {
          type: "list",
          ordered: false,
          items: [item("•", text("b"), { type: "list", ordered: false, items: [item("•", text("c"))] })],
        }),
        item("2.", text("d")),
      ],
    },
    text("after"),
  ]);
});

it("keeps an indented line and a blank line with their item", () => {
  const note =
    "- Kojafah natural Yemenia\n  Yemen, 2,350 m. Nectar, gardenia, stone fruit\n\n- Abel Salinas washed Mejorado\n  Loja, Ecuador, about 1,900 m. White peach, chamomile, tea-like body";
  expect(parseNote(note)).toEqual([
    {
      type: "list",
      ordered: false,
      items: [
        { marker: "•", blocks: [text("Kojafah natural Yemenia\nYemen, 2,350 m. Nectar, gardenia, stone fruit\n\n")] },
        {
          marker: "•",
          blocks: [
            text("Abel Salinas washed Mejorado\nLoja, Ecuador, about 1,900 m. White peach, chamomile, tea-like body"),
          ],
        },
      ],
    },
  ]);
});

it("stops at six lists deep, and shows the rest as typed", () => {
  const depth = (blocks: Block[]): number =>
    Math.max(0, ...blocks.map((b) => (b.type === "list" ? 1 + Math.max(...b.items.map((i) => depth(i.blocks))) : 0)));
  const nested = (levels: number) =>
    parseNote(Array.from({ length: levels }, (_, i) => `${"  ".repeat(i)}- ${i}`).join("\n"));
  expect(depth(nested(6))).toBe(6);
  expect(depth(nested(9))).toBe(6);
  expect(shown(nested(9))).toContain("5\n- 6\n  - 7\n    - 8");
});

const shown = (blocks: Block[]): string =>
  blocks
    .map((b) => (b.type === "list" ? b.items.map((i) => i.marker + shown(i.blocks)).join("") : words(b.children)))
    .join("");
const words = (parts: Inline[]): string =>
  parts.map((p) => (typeof p === "string" ? p : words(p.children) + (p.type === "link" ? p.href : ""))).join("");

it("never loses a word, whatever is typed", () => {
  const bits = [
    "a",
    "7",
    " ",
    "  ",
    "\n",
    "\n\n",
    "*",
    "**",
    "***",
    "- ",
    "1. ",
    "# ",
    "`",
    "```",
    "[",
    "]",
    "(",
    ")",
    "!",
    "\\",
    "_",
    "~",
    "<b>",
    "https://x.test",
    "www.y.test",
    "[z](https://q.test)",
    "\t",
  ];
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const letters = (s: string) =>
    s
      .replace(/[^a-z0-9~<>`!\\]/g, "")
      .split("")
      .sort()
      .join("");
  for (let run = 0; run < 5000; run++) {
    const note = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join("");
    const out = letters(shown(parseNote(note)));
    for (const char of new Set(letters(note)))
      expect(out.split(char).length, JSON.stringify([note, char])).toBeGreaterThanOrEqual(
        letters(note).split(char).length,
      );
  }
});

it("parses adversarial notes into linear, valid block structures", () => {
  const fill = (bit: string) => bit.repeat(Math.ceil(5000 / bit.length)).slice(0, 5000);
  const deep = Array.from({ length: 70 }, (_, i) => `${"  ".repeat(i)}- x`).join("\n");
  const countInlines = (parts: Inline[]): number =>
    parts.reduce((sum, p) => sum + 1 + (typeof p === "string" ? 0 : countInlines(p.children)), 0);
  const countNodes = (blocks: Block[]): number =>
    blocks.reduce(
      (sum, b) =>
        sum +
        1 +
        (b.type === "list"
          ? b.items.reduce((s, item) => s + 1 + countNodes(item.blocks), 0)
          : countInlines(b.children)),
      0,
    );

  for (const note of [
    deep,
    ...[
      "*a ",
      "**a *b ",
      "***a",
      "*a* ",
      "_a ",
      "_a_ ",
      "__a _b ",
      "_a*",
      "[",
      "[a](",
      "[a](https://x(",
      "![",
      "`",
      "` ",
      "- ",
      "- a\n",
      "```\n",
      "(",
      "www.a(",
      "https://a)",
      ")",
      "#",
      " ",
      "\t",
      "\\",
      "\n",
      "1. a\n   ",
    ].map(fill),
  ]) {
    const blocks = parseNote(note);
    expect(Array.isArray(blocks)).toBe(true);
    expect(shown(blocks).length).toBeLessThanOrEqual(note.length * 3);
    expect(countNodes(blocks)).toBeLessThanOrEqual(note.length * 4 + 10);
  }
});

/** `|` is the caret. */
function enter(typed: string) {
  const caret = typed.indexOf("|");
  const note = typed.replace("|", "");
  const change = continueList(note, caret);
  return change && `${note.slice(0, change.from)}${change.insert}|${note.slice(change.to)}`;
}

it("continues a list on Enter, and ends it on an empty item", () => {
  expect(enter("- a|")).toBe("- a\n- |");
  expect(enter("- a|b\n- c")).toBe("- a\n- |b\n- c");
  expect(enter("x\n  * a|")).toBe("x\n  * a\n  * |");
  expect(enter("9. a|")).toBe("9. a\n10. |");
  expect(enter("3) a|")).toBe("3) a\n4) |");
  expect(enter("- a\n- |")).toBe("- a\n|");
  expect(enter("- a\n- |\n- b")).toBe("- a\n|\n- b");
  for (const note of ["a|", "|- a", "-| a", "- - -|", "-5 clicks|", "- a\n  under|", "#1|", "|"])
    expect(enter(note), note).toBeNull();
});

/** Marks in {}, bold in b(), italic in i(). */
const styled = (note: string) =>
  styleNote(note)
    .map(({ text, mark, strong, em }) => {
      const inner = mark ? `{${text}}` : text;
      return `${strong ? "b(" : ""}${em ? "i(" : ""}${inner}${em ? ")" : ""}${strong ? ")" : ""}`;
    })
    .join("");

it("points out the formatting in a note as it's typed, without changing the text", () => {
  expect(styled("# Brew **plan**")).toBe("{# }Brew {**}b(plan){**}");
  expect(styled("1. _a_ __b__ ***c***\n   - d\n     e")).toBe(
    "{1. _}i(a){_} {__}b(b){__} {***}b(i(c)){***}\n   {- }d\n     e",
  );
  expect(styled("**a *b***")).toBe("{**}b(a )b({*})b(i(b))b({*}){**}");
  expect(styled("[the **shop**](https://x.test) https://x.test/_a_")).toBe(
    "{[}the {**}b(shop){**](https://x.test)} https://x.test/_a_",
  );
  for (const note of [
    "**a",
    "15g*2*3",
    "finca_el_paraiso",
    "- - -",
    "#1",
    "```\n**a**\n```",
    "[x](javascript:alert(1))",
    "\\*a\\*",
  ])
    expect(styled(note), note).toBe(note);
});

it("only points out what the saved note formats, and keeps every character", () => {
  const bits = [
    "a",
    " ",
    "\n",
    "*",
    "**",
    "***",
    "_",
    "__",
    "- ",
    "  ",
    "1. ",
    "# ",
    "`",
    "```",
    "[z](https://q.test)",
    "https://x.test",
    "[",
    "](",
    "é",
    "👩‍🍳",
  ];
  let seed = 11;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const formatted = (blocks: Block[]): boolean =>
    blocks.some(
      (b) =>
        b.type !== "text" ||
        b.children.some((c) => typeof c === "object" && (c.type !== "link" || words(c.children) !== c.href)),
    );
  for (let run = 0; run < 5000; run++) {
    const note = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join("");
    const runs = styleNote(note);
    expect(runs.map((r) => r.text).join("")).toBe(note);
    expect(
      runs.some((r) => r.mark),
      JSON.stringify(note),
    ).toBe(formatted(parseNote(note)));
  }
});
