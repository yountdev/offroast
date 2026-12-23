import { expect, it } from "vitest";
import { SETTINGS_GROUPS, settingsTarget } from "../src/components/settings/pages";

it.each([
  ["", "", "/settings/account"],
  ["", "#export", "/settings/account#export"],
  ["", "#passkeys", "/settings/account#passkeys"],
  ["", "#sign-out", "/settings/account#sign-out"],
  ["", "#rest", "/settings/rest"],
  ["", "#prices", "/settings/prices"],
  ["", "#rest-roasters", "/settings/roasters"],
  ["", "#display", "/settings/general#display"],
  ["?tab=origins", "#tags", "/settings/tags?tab=origins"],
  ["", "#constructor", "/settings/account#constructor"],
])("sends /settings%s%s to %s", (search, hash, target) => {
  expect(settingsTarget(search, hash)).toBe(target);
});

it("lists Account first, and never links to the redirect", () => {
  const pages = SETTINGS_GROUPS.flatMap((g) => g.pages);
  expect(pages[0].key).toBe("account");
  expect(pages.map((p) => p.href)).not.toContain("/settings");
});
