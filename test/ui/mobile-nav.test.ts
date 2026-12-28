import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import AppHeader from "../../src/components/nav/AppHeader.svelte";
import TabBar from "../../src/components/nav/TabBar.svelte";
import { SETTINGS_HOME } from "../../src/components/nav/links";

afterEach(cleanup);

describe("TabBar mobile navigation", () => {
  it("renders Queue, Board, Add bag, History, and Stats in five slots", () => {
    render(TabBar, { props: { path: "/" } });
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>("a[href]"));

    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/", "/board", "/add", "/all", "/stats"]);
    expect(links.map((link) => link.textContent?.trim())).toEqual(["Queue", "Board", "Add bag", "History", "Stats"]);
    expect(links[1].querySelector(".icon-\\[ph--kanban-bold\\]")).not.toBeNull();
  });

  it("marks Board active with a nav marker when viewing /board", () => {
    render(TabBar, { props: { path: "/board" } });
    const nav = screen.getByRole("navigation", { name: "Main" });
    const board = screen.getByRole("link", { name: "Board" });

    expect(board.getAttribute("aria-current")).toBe("page");
    expect(board.querySelector("[data-nav-marker]")).not.toBeNull();
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it("leaves all bottom tabs inactive when viewing /settings/*", () => {
    render(TabBar, { props: { path: "/settings/account" } });
    const nav = screen.getByRole("navigation", { name: "Main" });

    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
  });
});

describe("AppHeader mobile Settings control", () => {
  it("renders an accessible 44px Settings link with a gear icon for mobile", () => {
    render(AppHeader, { props: { path: "/board" } });
    const settings = screen.getByRole("link", { name: "Settings" });

    expect(settings.getAttribute("href")).toBe(SETTINGS_HOME);
    expect(settings.getAttribute("aria-current")).toBeNull();
    expect(settings.className).toContain("min-h-11");
    expect(settings.className).toContain("min-w-11");
    expect(settings.querySelector(".icon-\\[ph--gear-bold\\]")).not.toBeNull();
  });

  it("marks Settings as the current page on /settings/* routes", () => {
    render(AppHeader, { props: { path: "/settings/roasters" } });
    const settings = screen.getByRole("link", { name: "Settings" });

    expect(settings.getAttribute("aria-current")).toBe("page");
  });
});
