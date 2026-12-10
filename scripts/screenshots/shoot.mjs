// Signs in to a local `wrangler dev` with made-up data and screenshots the main screens.
import { mkdir, readFile, appendFile } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:8787";
const LOG = process.env.WRANGLER_LOG ?? "wrangler.log";
const EMAIL = process.env.OWNER_EMAIL ?? "owner@example.com";
const OUT = process.env.OUT_DIR ?? "screenshots";

const pages = [
  ["on-hand", "/"],
  ["board", "/board"],
  ["all-bags", "/all"],
  ["bag", "/bags/5"],
  ["roasters", "/roasters"],
  ["tags", "/tags"],
  ["add", "/add"],
  ["settings", "/settings"],
];
const sizes = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};

async function signIn() {
  const form = new FormData();
  form.set("email", EMAIL);
  const res = await fetch(`${BASE}/_actions/auth.requestEmailLink/`, { method: "POST", body: form, headers: { origin: BASE, accept: "application/json" } });
  if (!res.ok) throw new Error(`Sign-in link request failed: ${res.status}`);
  await new Promise((r) => setTimeout(r, 500));
  const link = [...(await readFile(LOG, "utf8")).matchAll(/Sign-in link: (\S+)/g)].at(-1)?.[1];
  if (!link) throw new Error("No sign-in link in the Wrangler log");
  const t = new URL(link).searchParams.get("t");
  const login = await fetch(`${BASE}/login/email`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: BASE, "content-type": "application/x-www-form-urlencoded" },
    body: `t=${encodeURIComponent(t)}`,
  });
  const cookies = login.headers.getSetCookie().map((c) => {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i).trim(), value: pair.slice(i + 1), url: BASE };
  });
  if (!cookies.length) throw new Error(`Sign-in failed: ${login.status}`);
  return cookies;
}

await mkdir(OUT, { recursive: true });
const cookies = await signIn();
const browser = await chromium.launch();
const problems = [];

for (const scheme of ["light", "dark"]) {
  for (const [size, options] of Object.entries(sizes)) {
    const signedOut = await browser.newContext({ ...options, colorScheme: scheme });
    const context = await browser.newContext({ ...options, colorScheme: scheme });
    await context.addCookies(cookies);
    for (const [name, path] of [["sign-in", "/login"], ...pages]) {
      const page = await (name === "sign-in" ? signedOut : context).newPage();
      const label = `${scheme}-${size}-${name}`;
      page.on("pageerror", (e) => problems.push(`${label}: script error: ${e.message}`));
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      if (!res?.ok()) problems.push(`${label}: HTTP ${res?.status()}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${label}: page is ${overflow}px wider than the screen`);
      await page.screenshot({ path: `${OUT}/${label}.png`, fullPage: true });
      await page.close();
    }
    await signedOut.close();
    await context.close();
  }
}
await browser.close();

const summary = problems.length ? `### Screenshot problems\n\n${problems.map((p) => `- ${p}`).join("\n")}\n` : "### Screenshots\n\nNo layout problems found.\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
process.exitCode = problems.length ? 1 : 0;
