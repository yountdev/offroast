import { readdirSync, readFileSync } from "node:fs";

/** Fails if a normal build could hide the live site from search, or has any of the pull request preview code. */
const PREVIEW_CODE = ["This is a preview, so nothing", "preview_member", "preview.invalid", "Sample browser", "ABCD2345"];
const problems = [];

const headers = readFileSync("dist/client/_headers", "utf8");
if (/^\/\*[^\S\n]*\n(?:[^\S\n]+.*\n)*?[^\S\n]+X-Robots-Tag:/im.test(`${headers}\n`)) problems.push("dist/client/_headers hides every page from search");

for (const file of readdirSync("dist/server", { recursive: true, encoding: "utf8" })) {
  if (!/\.m?js$/.test(file)) continue;
  const code = readFileSync(`dist/server/${file}`, "utf8");
  for (const text of PREVIEW_CODE) if (code.includes(text)) problems.push(`dist/server/${file} contains "${text}"`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("The live build has no preview code.");
