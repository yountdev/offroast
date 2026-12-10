import { isIsoDate } from "../src/shared/dates.ts";

const STATES = ["Sealed", "Frozen", "Open", "Empty"] as const;
const FAMILIES = ["red", "purple", "pink", "yellow", "orange", "green", "blue", "brown"];

type NotionState = (typeof STATES)[number];

export interface NotionExport {
  schema: {
    roasters: string[];
    origins: string[];
    sources: string[];
    processing: string[];
    varietals: string[];
    tasting_notes: [string, string][];
  };
  columns: string[];
  pages: unknown[][];
}

export interface NotionPage {
  id: string;
  name: string;
  state: NotionState;
  roaster: string | null;
  origin: string | null;
  source: string | null;
  amount_g: number;
  roast_date: string | null;
  frozen_start: string | null;
  frozen_end: string | null;
  processing: string[];
  varietals: string[];
  tasting_notes: string[];
}

export interface Seed {
  sql: string;
  pages: NotionPage[];
  notes: string[];
}

export const IMPORTED_ROWS = ["bags", "tags", "roasters", "origins", "sources"]
  .map((t) => `(SELECT count(*) FROM ${t})`)
  .join(" + ");

const COLUMNS = [
  "id", "name", "state", "roaster", "origin", "source", "amount_g", "roast_date",
  "frozen_start", "frozen_end", "processing", "varietals", "tasting_notes",
] as const;

export function readPages(data: NotionExport): NotionPage[] {
  if (data.columns.join() !== COLUMNS.join()) throw new Error(`Unexpected columns: ${data.columns.join(", ")}`);
  return data.pages.map((row) => Object.fromEntries(COLUMNS.map((c, i) => [c, row[i]])) as unknown as NotionPage);
}

const q = (value: string | number | null) =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;

function checkUnique(label: string, names: string[]) {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`${label} has "${name}" twice (names are case-insensitive)`);
    seen.add(key);
  }
}

export function buildSeed(data: NotionExport, today: string): Seed {
  const { schema } = data;
  const pages = readPages(data);
  const notes: string[] = [];
  const errors: string[] = [];

  checkUnique("Roaster", schema.roasters);
  checkUnique("Origin", schema.origins);
  checkUnique("Source", schema.sources);
  checkUnique("Processing", schema.processing);
  checkUnique("Varietal", schema.varietals);
  checkUnique("Tasting Notes", schema.tasting_notes.map(([n]) => n));
  for (const [name, color] of schema.tasting_notes) {
    if (!FAMILIES.includes(color)) errors.push(`Tasting note "${name}" has color "${color}", which has no family`);
  }

  const known = {
    roaster: new Set(schema.roasters),
    origin: new Set(schema.origins),
    source: new Set(schema.sources),
    processing: new Set(schema.processing),
    varietals: new Set(schema.varietals),
    tasting_notes: new Set(schema.tasting_notes.map(([n]) => n)),
  };

  const freezes: { bag: number; started: string; ended: string | null }[] = [];

  pages.forEach((p, i) => {
    const where = `"${p.name}" (${p.id})`;
    if (!/^[0-9a-f]{32}$/.test(p.id)) errors.push(`${where}: bad page id`);
    if (!p.name.trim()) errors.push(`${where}: empty name`);
    if (!STATES.includes(p.state)) errors.push(`${where}: unknown state ${p.state}`);
    if (!Number.isInteger(p.amount_g) || p.amount_g <= 0) errors.push(`${where}: amount ${p.amount_g}`);
    for (const key of ["roast_date", "frozen_start", "frozen_end"] as const) {
      const value = p[key];
      if (value !== null && !isIsoDate(value)) errors.push(`${where}: ${key} ${value}`);
    }
    for (const key of ["roaster", "origin", "source"] as const) {
      const value = p[key];
      if (value !== null && !known[key].has(value)) errors.push(`${where}: ${key} "${value}" isn't an option`);
    }
    for (const key of ["processing", "varietals", "tasting_notes"] as const) {
      for (const value of p[key]) {
        if (!known[key].has(value)) errors.push(`${where}: ${key} "${value}" isn't an option`);
      }
    }

    const bag = i + 1;
    if (p.frozen_end && !p.frozen_start) errors.push(`${where}: Frozen End without Frozen Start`);
    if (!p.frozen_start) {
      if (p.state === "Frozen") errors.push(`${where}: Frozen with no Frozen Start`);
      return;
    }
    if (p.frozen_end && p.frozen_end < p.frozen_start) errors.push(`${where}: Frozen End before Frozen Start`);
    if (p.state === "Frozen") {
      if (p.frozen_end) errors.push(`${where}: Frozen but has a Frozen End`);
      freezes.push({ bag, started: p.frozen_start, ended: null });
    } else if (p.frozen_end) {
      freezes.push({ bag, started: p.frozen_start, ended: p.frozen_end });
    } else {
      freezes.push({ bag, started: p.frozen_start, ended: today });
      notes.push(`${p.name} is ${p.state} with no Frozen End, so its freeze ends on ${today}`);
    }
  });

  if (errors.length) throw new Error(`The export has problems:\n- ${errors.join("\n- ")}`);
  checkUnique("Page id", pages.map((p) => p.id));

  const lines: string[] = [
    "CREATE TABLE _import_guard (n INTEGER CHECK (n = 0));",
    `INSERT INTO _import_guard SELECT ${IMPORTED_ROWS};`,
    "DROP TABLE _import_guard;",
  ];
  const ids = (names: string[]) => new Map(names.map((n, i) => [n, i + 1]));
  const roasterIds = ids(schema.roasters);
  const originIds = ids(schema.origins);
  const sourceIds = ids(schema.sources);
  const insertNames = (table: string, names: string[]) =>
    lines.push(`INSERT INTO ${table} (id, name) VALUES ${names.map((n, i) => `(${i + 1}, ${q(n)})`).join(", ")};`);
  insertNames("roasters", schema.roasters);
  insertNames("origins", schema.origins);
  insertNames("sources", schema.sources);

  const tags: [kind: string, name: string, family: string | null][] = [
    ...schema.processing.map((n): [string, string, null] => ["processing", n, null]),
    ...schema.varietals.map((n): [string, string, null] => ["varietal", n, null]),
    ...schema.tasting_notes.map(([n, color]): [string, string, string] => ["tasting_note", n, color]),
  ];
  const tagIds = new Map(tags.map(([kind, name], i) => [`${kind}:${name}`, i + 1]));
  lines.push(
    `INSERT INTO tags (id, kind, name, family) VALUES\n  ${tags
      .map(([kind, name, family], i) => `(${i + 1}, ${q(kind)}, ${q(name)}, ${q(family)})`)
      .join(",\n  ")};`,
  );

  const idOf = (map: Map<string, number>, name: string | null) => (name === null ? null : map.get(name)!);
  lines.push(
    `INSERT INTO bags (id, name, state, roaster_id, origin_id, source_id, amount_g, roast_date, notion_page_id) VALUES\n  ${pages
      .map(
        (p, i) =>
          `(${[
            i + 1,
            q(p.name),
            q(p.state.toLowerCase()),
            q(idOf(roasterIds, p.roaster)),
            q(idOf(originIds, p.origin)),
            q(idOf(sourceIds, p.source)),
            p.amount_g,
            q(p.roast_date),
            q(p.id),
          ].join(", ")})`,
      )
      .join(",\n  ")};`,
  );

  const links = pages.flatMap((p, i) =>
    [
      ...p.processing.map((n) => `processing:${n}`),
      ...p.varietals.map((n) => `varietal:${n}`),
      ...p.tasting_notes.map((n) => `tasting_note:${n}`),
    ].map((key) => `(${i + 1}, ${tagIds.get(key)})`),
  );
  lines.push(`INSERT INTO bag_tags (bag_id, tag_id) VALUES\n  ${links.join(", ")};`);

  if (freezes.length) {
    lines.push(
      `INSERT INTO freezes (bag_id, started_on, ended_on, state_before) VALUES\n  ${freezes
        .map((f) => `(${f.bag}, ${q(f.started)}, ${q(f.ended)}, 'sealed')`)
        .join(",\n  ")};`,
    );
  }

  return { sql: `${lines.join("\n")}\n`, pages, notes };
}
