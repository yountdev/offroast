import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchBox from "../../src/components/help/SearchBox.svelte";

afterEach(cleanup);

describe("SearchBox", () => {
  it("dismisses search results on Escape from a focused result link and returns focus to #help-search", async () => {
    render(SearchBox);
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
    render(SearchBox);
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
    render(SearchBox);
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
