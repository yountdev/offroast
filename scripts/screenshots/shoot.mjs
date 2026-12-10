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

async function signInLink(page) {
  await page.goto(`${BASE}/login`);
  const status = await page.evaluate(async (email) => {
    const form = new FormData();
    form.set("email", email);
    const res = await fetch("/_actions/auth.requestEmailLink/", { method: "POST", body: form, headers: { accept: "application/json" } });
    return res.status;
  }, EMAIL);
  if (status !== 200) throw new Error(`Sign-in link request failed: ${status}`);
  await new Promise((r) => setTimeout(r, 500));
  const link = [...(await readFile(LOG, "utf8")).matchAll(/Sign-in link: (\S+)/g)].at(-1)?.[1];
  if (!link) throw new Error("No sign-in link in the Wrangler log");
  return `${BASE}/login/email${new URL(link).search}`;
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const login = await browser.newContext();
const loginPage = await login.newPage();
await loginPage.goto(await signInLink(loginPage));
await Promise.all([loginPage.waitForURL((url) => !url.pathname.startsWith("/login")), loginPage.locator("form button[type=submit]").first().click()]);
const storageState = await login.storageState();
await login.close();
const problems = [];

async function shootMenu(page, label) {
  const button = page.locator("[data-bag-menu-button]:visible").last();
  if (!(await button.count())) return problems.push(`${label}: no bag menu button`);
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await button.click();
  const menu = page.locator("[data-bag-menu]:popover-open");
  const box = await menu.boundingBox();
  const view = page.viewportSize();
  if (!box) return problems.push(`${label}: bag menu didn't open`);
  const tabbar = page.locator("[data-tabbar]:visible");
  const bar = (await tabbar.count()) ? await tabbar.boundingBox() : null;
  const floor = bar ? bar.y : view.height;
  if (box.x < 0 || box.y < 0 || box.x + box.width > view.width || box.y + box.height > floor) problems.push(`${label}: bag menu is off screen or under the tab bar`);
  await page.screenshot({ path: `${OUT}/${label}-menu.png` });
  await page.keyboard.press("Escape");
  const more = page.locator("[data-more-button]:visible");
  if (!(await more.count())) return;
  await more.click();
  const sheet = await page.locator("[data-more-menu]:popover-open").boundingBox();
  if (!sheet || sheet.y < 0 || sheet.x < 0 || sheet.x + sheet.width > view.width || sheet.y + sheet.height > floor) problems.push(`${label}: More menu is off screen or under the tab bar`);
  await page.screenshot({ path: `${OUT}/${label}-more.png` });
  await page.keyboard.press("Escape");
}

for (const scheme of ["light", "dark"]) {
  for (const [size, options] of Object.entries(sizes)) {
    const signedOut = await browser.newContext({ ...options, colorScheme: scheme });
    const context = await browser.newContext({ ...options, colorScheme: scheme, storageState });
    for (const [name, path] of [["sign-in", "/login"], ...pages]) {
      const page = await (name === "sign-in" ? signedOut : context).newPage();
      const label = `${scheme}-${size}-${name}`;
      page.on("pageerror", (e) => problems.push(`${label}: script error: ${e.message}`));
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      if (!res?.ok()) problems.push(`${label}: HTTP ${res?.status()}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${label}: page is ${overflow}px wider than the screen`);
      await page.screenshot({ path: `${OUT}/${label}.png`, fullPage: true });
      if (name === "on-hand") await shootMenu(page, label);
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
