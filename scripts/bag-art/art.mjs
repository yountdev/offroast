// node art.mjs page.html out.png  — screenshots the 800 x 1600 #art element.
import { createRequire } from "node:module";
const require = createRequire(new URL("../../package.json", import.meta.url));
const { chromium } = require("playwright");

const [page, out] = process.argv.slice(2);
const browser = await chromium.launch();
const w = Number(new URL(`file://${page}`).searchParams.get("w") || 800);
const tab = await browser.newPage({ viewport: { width: w, height: 1600 } });
await tab.goto(`file://${page}`);
await tab.evaluate(() => document.fonts.ready);
await tab.locator("#art").screenshot({ path: out });
await browser.close();
console.log("wrote", out);
