import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, expect, test } from "vitest";
import AppHeader from "../../src/components/nav/AppHeader.svelte";
import SettingsNav from "../../src/components/nav/SettingsNav.svelte";
import TabBar from "../../src/components/nav/TabBar.svelte";
import { feedbackUrl } from "../../src/lib/feedback";

afterEach(cleanup);

test("desktop header routes Settings directly to /settings/bags and marks all settings subpages current", () => {
  const bags = render(AppHeader, { props: { path: "/settings/bags" } });
  const link = bags.container.querySelector<HTMLAnchorElement>("[data-settings-link]");
  expect(link?.getAttribute("href")).toBe("/settings/bags");
  expect(link?.getAttribute("aria-current")).toBe("page");
  bags.unmount();

  const rest = render(AppHeader, { props: { path: "/settings/rest" } });
  const restLink = rest.container.querySelector<HTMLAnchorElement>("[data-settings-link]");
  expect(restLink?.getAttribute("href")).toBe("/settings/bags");
  expect(restLink?.getAttribute("aria-current")).toBe("page");
  rest.unmount();

  const home = render(AppHeader, { props: { path: "/" } });
  const homeLink = home.container.querySelector<HTMLAnchorElement>("[data-settings-link]");
  expect(homeLink?.getAttribute("href")).toBe("/settings/bags");
  expect(homeLink?.getAttribute("aria-current")).toBeNull();
});

test("mobile tab bar keeps Settings on /settings for the phone menu", () => {
  render(TabBar, { props: { path: "/settings/bags" } });
  const link = screen.getByRole("link", { name: "Settings" });
  expect(link.getAttribute("href")).toBe("/settings");
  expect(link.getAttribute("aria-current")).toBe("page");
});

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
    expect(link.querySelector('[data-icon="arrow-up-right"]')).not.toBeNull();
    expect(link.querySelector('[data-icon="caret-right"]')).toBeNull();
  }
});

test("Help row renders a mobile-only caret-right chevron", () => {
  render(SettingsNav, { props: { page: null } });

  const help = screen.getByRole("link", { name: "Help" });
  expect(help.getAttribute("href")).toBe("/help");
  expect(help.getAttribute("target")).toBeNull();
  expect(help.querySelector('[data-icon="arrow-up-right"]')).toBeNull();

  const chevron = help.querySelector('[data-icon="caret-right"]');
  expect(chevron).not.toBeNull();
  expect(chevron?.parentElement?.classList.contains("md:hidden")).toBe(true);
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

test("every settings nav row insets focus outlines and aligns boundary corner radii on phones", () => {
  render(SettingsNav, { props: { page: null } });

  const nav = screen.getByRole("navigation", { name: "Settings" });
  const links = nav.querySelectorAll<HTMLAnchorElement>("a");
  expect(links.length).toBeGreaterThan(0);

  for (const link of links) {
    expect(link.classList.contains("max-md:focus-visible:-outline-offset-2")).toBe(true);
    expect(link.classList.contains("max-md:focus-visible:rounded-none")).toBe(true);
    expect(link.classList.contains("max-md:first:focus-visible:rounded-t-[5px]")).toBe(true);
    expect(link.classList.contains("max-md:last:focus-visible:rounded-b-[5px]")).toBe(true);
  }
});

test("AppHeader and TabBar mark Settings active on /orders and /orders/* routes", () => {
  for (const path of ["/orders", "/orders/77"]) {
    const header = render(AppHeader, { props: { path } });
    const settingsLink = header.container.querySelector<HTMLAnchorElement>("[data-settings-link]");
    expect(settingsLink?.getAttribute("aria-current")).toBe("page");
    header.unmount();

    const tabs = render(TabBar, { props: { path } });
    const tabLink = screen.getByRole("link", { name: "Settings" });
    expect(tabLink.getAttribute("aria-current")).toBe("page");
    tabs.unmount();
  }
});

test("AppHeader [data-back] defaults to / and uses backHref when provided", () => {
  const defaultBack = render(AppHeader, { props: { path: "/bags/7", back: true } });
  const defaultLink = defaultBack.container.querySelector<HTMLAnchorElement>("[data-back]");
  expect(defaultLink?.getAttribute("href")).toBe("/");
  defaultBack.unmount();

  const orderBack = render(AppHeader, {
    props: { path: "/orders/77", back: true, backHref: "/settings/prices" },
  });
  const orderLink = orderBack.container.querySelector<HTMLAnchorElement>("[data-back]");
  expect(orderLink?.getAttribute("href")).toBe("/settings/prices");
  orderBack.unmount();
});
