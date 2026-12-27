import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FAMILY_LABEL } from "../src/lib/ui";
import { FAMILIES } from "../src/shared/enums";

const names = FAMILIES.map((f) => FAMILY_LABEL[f]);

it("keeps the families in rainbow order, with brown and gray last", () => {
  expect(names).toEqual([
    "Floral",
    "Red fruit",
    "Citrus",
    "Stone fruit",
    "Tropical fruit",
    "Green fruit",
    "Tea & herbal",
    "Dark fruit",
    "Cocoa & spice",
    "Sugar",
  ]);
});

it("lists them in the same order in the help page and the API doc", () => {
  expect(readFileSync("src/content/help/bags.md", "utf8")).toContain(
    `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}.`,
  );
  const rows = FAMILIES.map((f) => `| \`${f}\` | ${FAMILY_LABEL[f]} |\n`).join("");
  expect(readFileSync("docs/ios-api.md", "utf8")).toContain(rows);
});
