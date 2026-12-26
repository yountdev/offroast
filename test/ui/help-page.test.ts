import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import HelpPage from "../../src/components/help/HelpPage.svelte";
import { slugify } from "../../src/components/help/render";
import { HELP_GROUPS } from "../../src/components/help/topics";

afterEach(cleanup);

describe("HelpPage", () => {
  it("gives every help group section a unique, whitespace-free id matching aria-labelledby", () => {
    const { container } = render(HelpPage);
    const groupSections = [...container.querySelectorAll<HTMLElement>("section[aria-labelledby]")].filter(
      (section) => section.getAttribute("aria-labelledby") !== "help-popular",
    );

    expect(groupSections).toHaveLength(HELP_GROUPS.length);

    const seenIds = new Set<string>();
    for (const [index, group] of HELP_GROUPS.entries()) {
      const section = groupSections[index];
      const labelledBy = section.getAttribute("aria-labelledby");
      const heading = section.querySelector<HTMLHeadingElement>("h2");
      const expectedId = `help-group-${slugify(group.label)}`;

      expect(labelledBy).toBe(expectedId);
      expect(labelledBy).toBeTruthy();
      expect(labelledBy).not.toMatch(/\s/);
      expect(heading?.id).toBe(labelledBy);
      expect(heading?.textContent?.trim()).toBe(group.label);
      expect(seenIds.has(labelledBy!)).toBe(false);
      seenIds.add(labelledBy!);
    }
  });

  it("dismisses search results on Escape from a focused result link and returns focus to #help-search", async () => {
    render(HelpPage);
    const input = screen.getByLabelText<HTMLInputElement>("Search help");
    expect(input.id).toBe("help-search");

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "freeze" } });

    const liveRegion = await waitFor(() => {
      const region = document.querySelector<HTMLElement>('[role="search"] [data-search-results]');
      expect(region?.querySelector("ul a")).not.toBeNull();
      return region!;
    });

    const firstResult = liveRegion.querySelector<HTMLAnchorElement>("ul a")!;
    firstResult.focus();
    expect(document.activeElement).toBe(firstResult);

    await fireEvent.keyDown(firstResult, { key: "Escape" });

    expect(document.querySelector('[role="search"] [data-search-results]')).toBeNull();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("dismisses the empty search state on Escape from the focused GitHub link and returns focus to #help-search", async () => {
    render(HelpPage);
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
    render(HelpPage);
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
});
