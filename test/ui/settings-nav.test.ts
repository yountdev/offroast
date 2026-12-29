import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, expect, test } from "vitest";
import SettingsNav from "../../src/components/nav/SettingsNav.svelte";
import { feedbackUrl } from "../../src/lib/feedback";

afterEach(cleanup);

test("feedback links open GitHub in a new tab and say so", () => {
  render(SettingsNav, { props: { page: null } });

  for (const [title, kind] of [
    ["Suggest a feature", "feature"],
    ["Report an issue", "bug"],
  ] as const) {
    const link = screen.getByRole("link", { name: `${title} (opens on GitHub in a new tab)` });
    expect(link.getAttribute("href")).toBe(feedbackUrl(kind));
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
  }
});

test("shows current values, and a way back only on a page", () => {
  const menu = render(SettingsNav, { props: { page: null, values: { rest: "On" } } });
  expect(screen.getByRole("link", { name: /Rest windows\s*On/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  menu.unmount();

  render(SettingsNav, { props: { page: "rest" } });
  expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
  expect(screen.getByRole("link", { name: "Rest windows" }).getAttribute("aria-current")).toBe("page");
});
