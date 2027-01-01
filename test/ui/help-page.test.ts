import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import HelpNav from "../../src/components/help/HelpNav.svelte";
import { HELP_GROUPS, HELP_TOPICS } from "../../src/components/help/topics";
import { initHelpSearch, snippet } from "../../src/scripts/help-search";

const HELP_SEARCH_HTML = `
  <div class="relative font-ui" role="search" data-help-search>
    <label for="help-search" class="sr-only">Search help</label>
    <span class="relative flex max-w-none! min-w-[min(12rem,100%)] flex-[1_1_14rem] items-center">
      <span class="pointer-events-none absolute left-3 inline-flex text-muted">
        <span aria-hidden="true" class="icon-[ph--magnifying-glass-bold] shrink-0" style="font-size:16px"></span>
      </span>
      <input
        id="help-search"
        class="field field-small w-full pl-9"
        type="search"
        placeholder="Search help"
        autocomplete="off"
        data-search-input
      />
    </span>
    <span role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-search-status></span>
  </div>
`;

let dispose: (() => void) | null = null;

function mountHelpSearch() {
  document.body.innerHTML = HELP_SEARCH_HTML;
  dispose = initHelpSearch();
}

afterEach(() => {
  dispose?.();
  dispose = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("help-search", () => {
  it("dismisses search results on Escape from a focused result link and returns focus to #help-search", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");
    expect(input.id).toBe("help-search");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "freeze" } });

    const resultsRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>('[role="search"] [data-search-results]');
      expect(region?.querySelector("ul a")).not.toBeNull();
      return region!;
    });

    const links = resultsRegion.querySelectorAll<HTMLAnchorElement>("ul a");
    expect(links.length).toBeLessThanOrEqual(5);
    expect(links[0]!.getAttribute("href")).toMatch(/^\/help\//);

    const firstResult = links[0]!;
    firstResult.focus();
    expect(document.activeElement).toBe(firstResult);

    await fireEvent.keyDown(firstResult, { key: "Escape" });

    expect(document.querySelector('[role="search"] [data-search-results]')).toBeNull();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("dismisses the empty search state on Escape from the focused GitHub link and returns focus to #help-search", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "zzzqqqnotopic" } });

    const githubLink = await waitFor(() => {
      const link = screen.getByRole<HTMLAnchorElement>("link", { name: /ask for a topic on GitHub/i });
      expect(link).toBeTruthy();
      return link;
    });

    githubLink.focus();
    expect(document.activeElement).toBe(githubLink);

    await fireEvent.keyDown(githubLink, { key: "Escape" });

    expect(document.querySelector('[role="search"] [data-search-results]')).toBeNull();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("ignores Escape when not searching and still dismisses on outside pointerdown", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");
    const focusSpy = vi.spyOn(input, "focus");

    await fireEvent.keyDown(input, { key: "Escape" });
    expect(focusSpy).not.toHaveBeenCalled();

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "freeze" } });
    await waitFor(() => {
      expect(document.querySelector('[role="search"] [data-search-results]')).not.toBeNull();
    });

    await fireEvent.pointerDown(document.body);
    expect(document.querySelector('[role="search"] [data-search-results]')).toBeNull();
    expect(input.value).toBe("");
  });

  it("escapes HTML-like queries safely using DOM text nodes", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "<img src=x onerror=alert(1)>" } });

    await waitFor(() => {
      const region = document.querySelector('[role="search"] [data-search-results]');
      expect(region?.textContent).toContain("<img src=x onerror=alert(1)>");
      expect(region?.querySelector("img")).toBeNull();
    });
  });

  it("cleans up document listeners and pending debounce timers when disposed", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");
    const status = screen.getByRole("status");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "freeze" } });
    await waitFor(() => {
      expect(document.querySelector('[role="search"] [data-search-results]')).not.toBeNull();
    });

    vi.useFakeTimers();
    await fireEvent.input(input, { target: { value: "zzzqqqnotopic" } });
    expect(status.textContent).toBe("");

    dispose!();
    dispose = null;

    await vi.advanceTimersByTimeAsync(300);
    expect(status.textContent).toBe("");

    await fireEvent.pointerDown(document.body);
    expect(input.value).toBe("zzzqqqnotopic");
  });

  it("shows an error with a Try again button when the search index fails to load, then recovers on button click", async () => {
    vi.resetModules();
    let shouldFail = true;
    vi.doMock("../../src/components/help/search", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/components/help/search")>();
      return {
        ...actual,
        createHelpIndex: () => {
          if (shouldFail) throw new Error("network error");
          return actual.createHelpIndex();
        },
      };
    });

    try {
      const { initHelpSearch: freshInit } = await import("../../src/scripts/help-search");
      document.body.innerHTML = HELP_SEARCH_HTML;
      dispose = freshInit();

      const input = screen.getByLabelText<HTMLInputElement>("Search help");
      const status = screen.getByRole("status");

      await fireEvent.input(input, { target: { value: "freeze" } });

      const retryButton = await waitFor(() => {
        const region = document.querySelector('[role="search"] [data-search-results]');
        expect(region?.textContent).toContain("Couldn’t load help search.");
        expect(region?.textContent).not.toContain("Searching…");
        return screen.getByRole<HTMLButtonElement>("button", { name: "Try again" });
      });
      await waitFor(() => {
        expect(status.textContent).toBe("Couldn’t load help search.");
      });

      shouldFail = false;
      await fireEvent.click(retryButton);

      await waitFor(() => {
        const region = document.querySelector('[role="search"] [data-search-results]');
        expect(region?.querySelector("ul a")).not.toBeNull();
      });
      expect(document.activeElement).toBe(input);
      await waitFor(() => {
        expect(status.textContent).toMatch(/^\d+ results?$/);
      });
    } finally {
      vi.doUnmock("../../src/components/help/search");
      vi.resetModules();
    }
  });

  it("retries loading the search index when the user edits the query after a load failure", async () => {
    vi.resetModules();
    let shouldFail = true;
    vi.doMock("../../src/components/help/search", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/components/help/search")>();
      return {
        ...actual,
        createHelpIndex: () => {
          if (shouldFail) throw new Error("network error");
          return actual.createHelpIndex();
        },
      };
    });

    try {
      const { initHelpSearch: freshInit } = await import("../../src/scripts/help-search");
      document.body.innerHTML = HELP_SEARCH_HTML;
      dispose = freshInit();

      const input = screen.getByLabelText<HTMLInputElement>("Search help");

      await fireEvent.input(input, { target: { value: "freeze" } });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      });

      shouldFail = false;
      await fireEvent.input(input, { target: { value: "freezing" } });

      await waitFor(() => {
        const region = document.querySelector('[role="search"] [data-search-results]');
        expect(region?.querySelector("ul a")).not.toBeNull();
      });
    } finally {
      vi.doUnmock("../../src/components/help/search");
      vi.resetModules();
    }
  });

  it("constrains popover width on mobile, preserves desktop alignment, and bounds height with internal scrolling", async () => {
    mountHelpSearch();
    const input = screen.getByLabelText<HTMLInputElement>("Search help");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "rest" } });

    const rightRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>('[role="search"] [data-search-results]');
      expect(region?.querySelector("ul a")).not.toBeNull();
      return region!;
    });

    expect(rightRegion.className).toContain("right-0");
    expect(rightRegion.className).toContain("w-full");
    expect(rightRegion.className).toContain("sm:w-[min(32rem,calc(100vw-2.5rem))]");
    expect(rightRegion.className).toContain("max-h-[min(32rem,calc(100dvh-14rem))]");
    expect(rightRegion.className).toContain("overflow-y-auto");
    expect(rightRegion.className).toContain("overscroll-contain");

    dispose!();
    dispose = null;

    document.body.innerHTML = HELP_SEARCH_HTML.replace(
      "data-help-search>",
      'data-help-search data-search-align="left">',
    );
    dispose = initHelpSearch();
    const leftInput = screen.getByLabelText<HTMLInputElement>("Search help");
    await fireEvent.focus(leftInput);
    await fireEvent.input(leftInput, { target: { value: "rest" } });

    const leftRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>('[role="search"] [data-search-results]');
      expect(region?.querySelector("ul a")).not.toBeNull();
      return region!;
    });

    expect(leftRegion.className).toContain("left-0");
    expect(leftRegion.className).toContain("w-full");
    expect(leftRegion.className).toContain("sm:w-[min(32rem,calc(100vw-2.5rem))]");
  });

  it("truncates snippets at word boundaries with a typographic ellipsis and falls back for unspaced tokens", () => {
    const short = "Rest windows are rough estimates.";
    expect(snippet(short)).toBe(short);

    const longText =
      "Rest windows are rough estimates, not a measure of your coffee. They come from roast level and roaster guidance, independently verified.";
    const truncated = snippet(longText);
    expect(truncated).toBe(
      "Rest windows are rough estimates, not a measure of your coffee. They come from roast level and roaster guidance…",
    );
    expect(truncated.length).toBeLessThanOrEqual(120);
    expect(truncated.endsWith("…")).toBe(true);
    expect(truncated).not.toContain("...");

    const singleLongWord = "a".repeat(150);
    const hardCut = snippet(singleLongWord);
    expect(hardCut).toBe(`${"a".repeat(119)}…`);
    expect(hardCut.length).toBe(120);
  });

  it("applies consistent inner padding across searching, empty, error, and result states", async () => {
    vi.resetModules();
    let shouldFail = true;

    vi.doMock("../../src/components/help/search", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/components/help/search")>();
      return {
        ...actual,
        createHelpIndex: () => {
          if (shouldFail) throw new Error("network error");
          return actual.createHelpIndex();
        },
      };
    });

    try {
      const { initHelpSearch: freshInit } = await import("../../src/scripts/help-search");
      document.body.innerHTML = HELP_SEARCH_HTML;
      dispose = freshInit();

      const input = screen.getByLabelText<HTMLInputElement>("Search help");
      await fireEvent.input(input, { target: { value: "rest" } });

      const searchingEl = document.querySelector<HTMLElement>('[role="search"] [data-search-results] p');
      expect(searchingEl?.textContent).toBe("Searching…");
      expect(searchingEl?.className).toContain("px-4");
      expect(searchingEl?.className).toContain("py-3");
      expect(searchingEl?.className).toContain("sm:px-5");

      const errorWrap = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[role="search"] [data-search-results] > div');
        expect(el?.textContent).toContain("Couldn’t load help search.");
        return el!;
      });
      expect(errorWrap.className).toContain("px-4");
      expect(errorWrap.className).toContain("py-3");
      expect(errorWrap.className).toContain("sm:px-5");

      shouldFail = false;
      const retryButton = screen.getByRole<HTMLButtonElement>("button", { name: "Try again" });
      await fireEvent.click(retryButton);

      const firstLink = await waitFor(() => {
        const link = document.querySelector<HTMLAnchorElement>('[role="search"] [data-search-results] ul a');
        expect(link).not.toBeNull();
        return link!;
      });
      expect(firstLink.className).toContain("px-4");
      expect(firstLink.className).toContain("py-3");
      expect(firstLink.className).toContain("sm:px-5");

      const snippetSpans = [
        ...document.querySelectorAll<HTMLElement>('[role="search"] [data-search-results] ul a span:last-child'),
      ];
      expect(snippetSpans.length).toBeGreaterThan(0);
      for (const span of snippetSpans) {
        expect(span.textContent).not.toContain("...");
      }

      await fireEvent.input(input, { target: { value: "zzzqqqnotopic" } });
      const emptyEl = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[role="search"] [data-search-results] p');
        expect(el?.textContent).toContain("No help matches");
        return el!;
      });
      expect(emptyEl.className).toContain("px-4");
      expect(emptyEl.className).toContain("py-3");
      expect(emptyEl.className).toContain("sm:px-5");
    } finally {
      vi.doUnmock("../../src/components/help/search");
      vi.resetModules();
    }
  });
});

describe("HelpNav", () => {
  it("renders a mobile switcher button with the current group/topic and a shared modal sheet dialog with all topics", () => {
    render(HelpNav, { props: { current: "rest-windows" } });

    const nav = screen.getByRole("navigation", { name: "Help topics" });
    const toggle = nav.querySelector<HTMLButtonElement>('button[data-sheet-trigger="help-menu"][data-side-toggle]');
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(toggle!.getAttribute("aria-controls")).toBe("help-menu");
    expect(toggle!.textContent?.replace(/\s+/g, " ").trim()).toContain("Bags and rest / Rest windows");

    const menu = nav.querySelector<HTMLElement>("dialog#help-menu[data-mobile-sheet][data-side-nav]");
    expect(menu).not.toBeNull();
    expect(menu!.getAttribute("role")).toBe("generic");
    expect(menu!.getAttribute("data-sheet-labelledby")).toBe("help-menu-title");
    expect(menu!.getAttribute("aria-labelledby")).toBeNull();
    expect(menu!.querySelector("button[data-sheet-close]")?.getAttribute("aria-label")).toBe("Close help topics");

    const allTopicsLink = menu!.querySelector<HTMLAnchorElement>('a[href="/help"]');
    expect(allTopicsLink?.textContent?.trim()).toBe("All help topics");

    const groups = menu!.querySelectorAll('[role="group"]');
    expect(groups).toHaveLength(HELP_GROUPS.length);

    const topicLinks = menu!.querySelectorAll<HTMLAnchorElement>('a[href^="/help/"]');
    expect(topicLinks).toHaveLength(HELP_TOPICS.length);

    const currentLink = menu!.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    expect(currentLink?.getAttribute("href")).toBe("/help/rest-windows");
  });
});
