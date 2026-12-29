import { expect, it } from "vitest";
import { SETTINGS_GROUPS, settingsTarget } from "../src/components/settings/pages";

it.each([
  ["", "", null],
  ["", "#export", "/settings/data#export"],
  ["", "#deleted", "/settings/data#deleted"],
  ["", "#keyboard", "/settings/app#keyboard"],
  ["", "#charts", "/settings/app#charts"],
  ["", "#passkeys", "/settings/account#passkeys"],
  ["", "#sign-out", "/settings/account#sign-out"],
  ["", "#rest", "/settings/rest"],
  ["", "#prices", "/settings/prices"],
  ["", "#rest-roasters", "/settings/roasters"],
  ["", "#display", "/settings/bags#display"],
  ["?tab=origins", "#tags", "/settings/tags?tab=origins"],
  ["", "#constructor", "/settings/account#constructor"],
])("sends /settings%s%s to %s", (search, hash, target) => {
  expect(settingsTarget(search, hash)).toBe(target);
});

it("lists Bags first and Account last, and never links to a redirect", () => {
  const pages = SETTINGS_GROUPS.flatMap((g) => g.pages);
  expect(pages[0].key).toBe("bags");
  expect(pages.at(-1)?.key).toBe("account");
  expect(pages.map((p) => p.href)).not.toContain("/settings/general");
  expect(pages.map((p) => p.href)).not.toContain("/settings");
});
