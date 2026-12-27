// Render all demo bags from seed.sql, the landing bags and the share preview.
// Usage: node scripts/bag-art/build.mjs   (needs Blender on the PATH and model/ filled in)
// It updates public/demo-bags, public/brand, src/demo/seed.sql and src/demo/replaced-images.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../package.json", import.meta.url));
const sharp = require("sharp");
const { chromium } = require("playwright");

const DIR = fileURLToPath(new URL(".", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const OUT = `${DIR}out/build/`;
const MODEL = process.env.BAG_MODEL || `${DIR}model/bag.obj`;
const FILM = process.env.FILM_TEX || `${DIR}model/Foil001/Foil001_2K-JPG_NormalGL.jpg`;
const SAMPLES = process.env.SAMPLES || "128";
const VARIANTS = 8;
const ART_W = 992;
mkdirSync(OUT, { recursive: true });

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || /Traceback|Error:/.test(r.stdout + r.stderr)) {
    throw new Error(
      `${cmd} failed:\n${(r.stdout + r.stderr)
        .split("\n")
        .filter((l) => /Error|Traceback|line \d+/.test(l))
        .join("\n")}`,
    );
  }
  return r.stdout;
}

// Hand-picked palettes, one per tasting note family: bag, lettering, and three art colors.
const PALETTES = {
  red: { bg: "f4cfc6", ink: "5a1220", a: "c8343a", b: "7a1d2c", c: "fbe9e2" },
  purple: { bg: "ddd3ea", ink: "3a2458", a: "8a63b8", b: "4b2f70", c: "f3eef8" },
  pink: { bg: "f6d5df", ink: "6a1f3d", a: "d9577f", b: "8c2f55", c: "fdf0f4" },
  yellow: { bg: "f3da81", ink: "0a2460", a: "cf3934", b: "06296e", c: "fbefc4" },
  tropical: { bg: "f7d9b9", ink: "173f4a", a: "e8742f", b: "1e5b66", c: "f5b25a" },
  stone: { bg: "f6dcc6", ink: "5b2e1a", a: "e48a5a", b: "8e4a2b", c: "fbeee3" },
  green: { bg: "d4e6d0", ink: "1d3b2a", a: "c9362f", b: "2f5e3f", c: "7fae7c" },
  green_fruit: { bg: "e3ecc4", ink: "2f3d12", a: "9cb43c", b: "4d6b1e", c: "f4f7e6" },
  brown: { bg: "ead9c2", ink: "3b2416", a: "b8722f", b: "5b3a24", c: "d9bf9c" },
  sweet: { bg: "f1e1c4", ink: "4a2c12", a: "d4913a", b: "7a4a1c", c: "fbf2e2" },
};
// Sun over hills belongs to the Nyeri landing bag, so it isn't in the rotation.
const SCENES = ["mountain", "peaks", "waves", "stripes", "blossom", "branch", "beans", "arches"];
const PROCESS_WORDS = /\b(Natural|Anaerobic|Washed|Honey|Thermal Shock)\b/g;

const hash = (s) => createHash("sha256").update(s).digest();
const mix = (h1, h2, t) =>
  h1
    .match(/../g)
    .map((v, i) =>
      Math.round(parseInt(v, 16) * (1 - t) + parseInt(h2.slice(i * 2, i * 2 + 2), 16) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

// ---- the demo data ----
const seedPath = `${REPO}src/demo/seed.sql`;
const seed = readFileSync(seedPath, "utf8");
const rows = (table) =>
  [...seed.matchAll(new RegExp(`^INSERT INTO ${table} \\(([^)]*)\\) VALUES \\((.*)\\);$`, "gm"))].map((m) => {
    const cols = m[1].split(", ");
    const vals = [...m[2].matchAll(/'((?:[^']|'')*)'|(NULL)|(-?[\d.]+)/g)].map((v) =>
      v[1] !== undefined ? v[1].replace(/''/g, "'") : v[2] ? null : Number(v[3]),
    );
    return Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
  });
const origins = new Map(rows("origins").map((o) => [o.id, o.name]));
const tags = new Map(rows("tags").map((t) => [t.id, t]));
const bagTags = rows("bag_tags");
const replacedPath = `${REPO}src/demo/replaced-images.ts`;
const replacedSrc = readFileSync(replacedPath, "utf8");
const replaced = Object.fromEntries([...replacedSrc.matchAll(/"([^"]+)": "([^"]+)"/g)].map((m) => [m[1], m[2]]));

const families = (bagId) =>
  bagTags
    .filter((bt) => bt.bag_id === bagId)
    .map((bt) => ({ ...tags.get(bt.tag_id), position: bt.position ?? 0 }))
    .filter((t) => t.kind === "tasting_note" && t.family)
    .sort((x, y) => x.position - y.position)
    .map((t) => t.family);

function design(name, country, fams, sceneOverride, palette) {
  const h = hash(`${name}|${country}`);
  // Usually the first note sets the bag color; now and then the second one does, for variety.
  const order =
    fams.length > 1 && h[2] % 3 === 0
      ? [fams.find((f) => f !== fams[0]) || fams[0], fams[0]]
      : [fams[0], fams.find((f) => f !== fams[0])];
  const base = PALETTES[order[0]] || PALETTES.brown;
  const second = PALETTES[order[1]] || base;
  const p = palette || { ...base, a: second.a !== base.bg ? second.a : base.a };
  return {
    params: new URLSearchParams({
      w: ART_W,
      name,
      country,
      scene: sceneOverride || SCENES[h[0] % SCENES.length],
      ...p,
    }).toString(),
    variant: (h[1] % VARIANTS) + 1,
    tint: mix(p.bg, "f7f3ea", 0.62),
  };
}

const demo = rows("bags").map((b) => {
  const name = b.name.replace(PROCESS_WORDS, "").replace(/\s+/g, " ").trim();
  return { id: b.id, key: b.image_key, ...design(name, origins.get(b.origin_id) || "", families(b.id)) };
});
const hero = [
  // The landing bags keep their known colors and scenes.
  {
    slug: "nyeri",
    ...design("Nyeri", "Kenya", [], "hills", { bg: "c4502f", ink: "f6e7cf", a: "9a2f2a", b: "7a1f24", c: "f2e4c4" }),
  },
  {
    slug: "guji",
    ...design("Guji", "Ethiopia", [], "waves", { bg: "c9b8e6", ink: "1f2f8a", a: "2f3fb0", b: "2236a8", c: "9c7fd0" }),
  },
  {
    slug: "huila",
    ...design("Huila", "Colombia", [], "peaks", { bg: "a9cfa8", ink: "173d2a", a: "2f8a4c", b: "1f5a3a", c: "d7ead5" }),
  },
];
console.log(`${demo.length} demo bags, ${hero.length} landing bags`);
if (process.env.DRY) {
  for (const j of [...demo, ...hero])
    console.log(
      j.id ?? j.slug,
      j.variant,
      new URLSearchParams(j.params).get("name"),
      "|",
      new URLSearchParams(j.params).get("scene"),
      new URLSearchParams(j.params).get("bg"),
    );
  process.exit(0);
}

// ---- blank bags: a few straight-on variants, each settled a little differently ----
for (let v = 1; v <= VARIANTS; v++) {
  const dir = `${OUT}blank-${v}`;
  if (existsSync(`${dir}/uv.exr`)) continue;
  console.log(`rendering blank ${v}/${VARIANTS}`);
  run("blender", [
    "-b",
    "--factory-startup",
    "--disable-autoexec",
    "--python",
    `${DIR}blank_from_model.py`,
    "--",
    "--out",
    dir,
    "--model",
    MODEL,
    "--object",
    "bag",
    "--samples",
    SAMPLES,
    "--film_tex",
    FILM,
    "--seed",
    String(v),
    "--yaw",
    "0",
    "--pitch",
    "4",
  ]);
}

// ---- flat art, then printed onto its blank ----
const browser = await chromium.launch();
async function art(params, out) {
  const tab = await browser.newPage({ viewport: { width: ART_W, height: 1600 } });
  await tab.goto(`file://${DIR}bag.html?${params}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.locator("#art").screenshot({ path: out });
  await tab.close();
}
async function printBag(job, out, extra) {
  const a = `${OUT}${job.tag}-art.png`,
    s = `${OUT}${job.tag}-side.png`;
  await art(job.params, a);
  await art(`${job.params}&side=1`, s);
  run("blender", [
    "-b",
    "--factory-startup",
    "--python",
    `${DIR}print.py`,
    "--",
    `${OUT}blank-${job.variant}`,
    a,
    out,
    "--side",
    s,
    ...extra,
  ]);
}

// Demo bags: 800 x 800 on a tint of the bag color, like the images they replace.
const renames = {};
const snapshotPath = `${REPO}src/demo/queue-snapshot.json`;
let snapshot = readFileSync(snapshotPath, "utf8");
let seedOut = seed;
for (const job of demo) {
  job.tag = `demo-${job.id}`;
  const png = `${OUT}${job.tag}.png`;
  await printBag(job, png, ["--bg", job.tint]);
  const bytes = await sharp(png)
    .resize({ width: 800, height: 800, fit: "contain", background: `#${job.tint}` })
    .webp({ quality: 86 })
    .toBuffer();
  const oldName = job.key.split("/").pop().replace(".webp", "");
  const newName = `${job.id}-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`;
  const imagePath = `${REPO}public/demo-bags/${newName}.webp`;
  writeFileSync(imagePath, bytes);
  if (newName !== oldName) {
    snapshot = snapshot.replaceAll(`images/bags/${oldName}.webp`, `images/bags/${newName}.webp`);
    seedOut = seedOut.replaceAll(`images/bags/${oldName}.webp`, `images/bags/${newName}.webp`);
    renames[oldName] = newName;
  }
  console.log(`bag ${job.id}: ${imagePath}`);
}
writeFileSync(seedPath, seedOut);
writeFileSync(snapshotPath, snapshot);

// Saved demos may still point at earlier versions of each image.
const map = {};
for (const [from, to] of Object.entries(replaced)) map[from] = renames[to] || to;
for (const [from, to] of Object.entries(renames)) map[from] = to;
const sorted = Object.entries(map).sort(([x], [y]) => parseInt(x) - parseInt(y) || x.localeCompare(y));
writeFileSync(
  replacedPath,
  replacedSrc.replace(/\{[\s\S]*\}/, `{\n${sorted.map(([f, t]) => `  "${f}": "${t}",`).join("\n")}\n}`),
);

for (const oldName of Object.keys(renames)) {
  rmSync(`${REPO}public/demo-bags/${oldName}.webp`, { force: true });
}

// Each 1024 x 1536 render has extra space above and below the bag.
const slots = [];
for (const job of hero) {
  job.tag = `hero-${job.slug}`;
  const png = `${OUT}${job.tag}.png`;
  // The frost mask uses the sheet's alpha, so keep floor shadows out of it.
  const cutout = `${OUT}${job.tag}-cutout.png`;
  await printBag(job, png, ["--transparent", "--cutout", cutout]);
  const input = await sharp(cutout).resize(512, 640).png().toBuffer();
  slots.push({ input, left: slots.length * 512, top: 0 });
  if (job.slug !== "guji") {
    const singlePath = `${REPO}public/brand/coffee-bag-${job.slug}.webp`;
    await sharp(png).resize(512, 640).webp({ quality: 90, alphaQuality: 100 }).toFile(singlePath);
    console.log(singlePath);
  }
}
const sheetPath = `${REPO}public/brand/coffee-bags-hd.webp`;
await sharp({ create: { width: 1536, height: 640, channels: 4, background: "#0000" } })
  .composite(slots)
  .webp({ quality: 90, alphaQuality: 100 })
  .toFile(sheetPath);
console.log(sheetPath);

// Share preview: the same card, with the new Nyeri and Guji bags.
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await tab.goto(`file://${DIR}preview.html?nyeri=${OUT}hero-nyeri-cutout.png&guji=${OUT}hero-guji-cutout.png`);
await tab.evaluate(() => document.fonts.ready);
await tab.evaluate(() => Promise.all(Array.from(document.images, (img) => img.decode())));
const previewPath = `${REPO}public/brand/preview.png`;
await tab.screenshot({ path: previewPath });
console.log(previewPath);
await browser.close();
console.log("done");
