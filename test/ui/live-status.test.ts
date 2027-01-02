import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import EmailLink from "../../src/components/EmailLink.svelte";
import LiveStatus from "../../src/components/LiveStatus.svelte";
import Login from "../../src/components/Login.svelte";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import RoasterChart from "../../src/components/RoasterChart.svelte";
import TagManager from "../../src/components/TagManager.svelte";
import UpNext from "../../src/components/bags/UpNext.svelte";
import RestWindowSettings from "../../src/components/rest/RestWindowSettings.svelte";
import Demo from "../../src/demo/Demo.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import { announceInRegion } from "../../src/lib/live-region";
import { buildRewind } from "../../src/lib/rewind";
import { initChart } from "../../src/scripts/chart";
import { initHelpSearch } from "../../src/scripts/help-search";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";
import { actions } from "../helpers/astro-actions";

const demoDb = vi.hoisted(() => ({
  open: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("../../src/demo/database", () => ({
  open: demoDb.open,
  reset: demoDb.reset,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  demoDb.open.mockReset();
  demoDb.reset.mockReset();
  for (const el of document.querySelectorAll("[data-demo-reset]")) el.remove();
  delete actions.auth;
  delete actions.bags;
  delete actions.settings;
  window.history.replaceState(null, "", "/");
});

describe("LiveStatus", () => {
  it("stays permanently mounted with role=status by default and sr-only visibility", () => {
    const { rerender } = render(LiveStatus, { props: { message: "" } });
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.classList.contains("sr-only")).toBe(true);
    expect(status.classList.contains("hidden")).toBe(false);
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");

    rerender({ message: "3 results" });
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("3 results");
  });

  it("supports visible alerts with zero delay even if debounce is passed", () => {
    vi.useFakeTimers();
    const { rerender } = render(LiveStatus, {
      props: { message: "", politeness: "alert", visibility: "visible", debounce: 300 },
    });
    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.classList.contains("sr-only")).toBe(false);

    rerender({ message: "Network failed", politeness: "alert", visibility: "visible", debounce: 300 });
    expect(alert.textContent).toBe("Network failed");
  });

  it("debounces polite status updates and clears immediately when emptied", async () => {
    vi.useFakeTimers();
    const { rerender } = render(LiveStatus, { props: { message: "", debounce: 250 } });
    const status = screen.getByRole("status");

    await rerender({ message: "1 result", debounce: 250 });
    expect(status.textContent).toBe("");

    await vi.advanceTimersByTimeAsync(150);
    await rerender({ message: "2 results", debounce: 250 });
    await vi.advanceTimersByTimeAsync(150);
    expect(status.textContent).toBe("");

    await vi.advanceTimersByTimeAsync(100);
    expect(status.textContent).toBe("2 results");

    await rerender({ message: "", debounce: 250 });
    expect(status.textContent).toBe("");
  });
});

describe("announceInRegion", () => {
  it("sets text synchronously for new messages and clears cleanly", () => {
    const el = document.createElement("p");
    announceInRegion(el, "First message");
    expect(el.textContent).toBe("First message");

    announceInRegion(el, "Second message");
    expect(el.textContent).toBe("Second message");

    announceInRegion(el, "");
    expect(el.textContent).toBe("");
  });

  it("re-announces a repeated message only when asked, on the next animation frame", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const el = document.createElement("p");
    announceInRegion(el, "Couldn’t open bag.");
    expect(el.textContent).toBe("Couldn’t open bag.");

    announceInRegion(el, "Couldn’t open bag.");
    expect(el.textContent).toBe("Couldn’t open bag.");
    expect(frames).toHaveLength(0);

    announceInRegion(el, "Couldn’t open bag.", { reannounce: true });
    expect(el.textContent).toBe("");
    expect(frames).toHaveLength(1);

    frames[0]!(16);
    expect(el.textContent).toBe("Couldn’t open bag.");

    // Cancels stale frame if a newer message arrives before the frame fires.
    announceInRegion(el, "Couldn’t open bag.", { reannounce: true });
    expect(el.textContent).toBe("");
    announceInRegion(el, "Newer message");
    expect(caf).toHaveBeenCalled();
    expect(el.textContent).toBe("Newer message");

    raf.mockRestore();
    caf.mockRestore();
  });
});

describe("SearchBox live region", () => {
  it("keeps role=status permanently mounted outside the dropdown and announces counts and zero-match without wrapping results", async () => {
    const user = userEvent.setup();
    const container = document.createElement("div");
    container.innerHTML = `
      <div class="relative font-ui" role="search" data-help-search>
        <label for="help-search" class="sr-only">Search help</label>
        <span class="relative flex max-w-none! min-w-[min(12rem,100%)] flex-[1_1_14rem] items-center">
          <input id="help-search" class="field field-small w-full pl-9" type="search" placeholder="Search help" autocomplete="off" data-search-input />
        </span>
        <span role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-search-status></span>
      </div>
    `;
    document.body.appendChild(container);
    const dispose = initHelpSearch(container);

    try {
      const status = screen.getByRole("status");
      expect(status.getAttribute("aria-live")).toBe("polite");
      expect(status.textContent).toBe("");

      const input = screen.getByRole("searchbox", { name: "Search help" });
      await user.type(input, "rest");

      await waitFor(() => {
        expect(status.textContent).toMatch(/^\d+ results?$/);
      });

      // The results list must stay outside the live region.
      const list = container.querySelector("ul");
      expect(list).not.toBeNull();
      expect(status.contains(list)).toBe(false);
      expect(list!.closest("[aria-live]")).toBeNull();

      // Same persistent DOM node updates for zero-match state.
      await user.clear(input);
      await user.type(input, "zzzzunlikelyqueryzzzz");
      await waitFor(() => {
        expect(status.textContent).toContain("No help matches");
      });
      expect(screen.getByRole("status")).toBe(status);
    } finally {
      dispose();
      container.remove();
    }
  });
});

describe("RewindDeck flavor spectrum live region", () => {
  function sampleBags(): Bag[] {
    return [
      {
        id: 1,
        name: "Benti Nenka",
        state: "empty",
        caffeine: "regular",
        decaf_method: null,
        low_caf_reason: null,
        product_url: null,
        image_key: null,
        region: null,
        producer: null,
        farm: null,
        roaster: { id: 1, name: "Sey" },
        origin: { id: 1, name: "Ethiopia" },
        amount_g: 250,
        roast_date: "2026-01-12",
        processing: [{ id: 10, name: "Washed", family: null }],
        varietals: [{ id: 20, name: "Heirloom", family: null }],
        tasting_notes: [
          { id: 30, name: "Jasmine", family: "pink" },
          { id: 31, name: "Peach", family: "stone" },
        ],
        freezes: [],
        days_frozen: 0,
        days_rested: null,
        opened_on: null,
        emptied_on: null,
        rest_at_open: null,
        days_open: null,
        order_id: null,
        item_cents: null,
        created_at: "2026-01-14 09:00:00",
        updated_at: "2026-01-14 09:00:00",
        roast_level: null,
        agtron: null,
        rest_days: null,
        roaster_rest_days: null,
        rest: null,
      },
    ];
  }

  it("keeps the flavor spectrum status region mounted before and across selections", async () => {
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    await user.click(screen.getByRole("switch", { name: "All cards" }));

    const flavorsCard = container.querySelector('article[aria-label="Flavors"]');
    expect(flavorsCard).not.toBeNull();
    const status = flavorsCard!.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.textContent).toBe("");

    const familyButtons = [...flavorsCard!.querySelectorAll('[aria-label="Flavor families"] button')];
    expect(familyButtons.length).toBeGreaterThanOrEqual(2);

    await user.click(familyButtons[0]!);
    expect(flavorsCard!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toMatch(/1 bag$/);

    const firstText = status!.textContent;
    await user.click(familyButtons[1]!);
    expect(flavorsCard!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toMatch(/1 bag$/);
    expect(status!.textContent).not.toBe(firstText);
  });
});

describe("RoasterChart live region", () => {
  it("never toggles the invisible class while announcing bar breakdowns", async () => {
    const bars = [{ id: 1, name: "Sey", total: 3, counts: { open: 1, sealed: 2, frozen: 0, empty: 0 } }];
    render(RoasterChart, { props: { bars } });
    initChart();

    const status = screen.getByRole("status");
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");

    const user = userEvent.setup();
    await user.tab();
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("Sey: 3 bags (2 sealed, 1 open)");

    await user.tab();
    expect(status.classList.contains("invisible")).toBe(false);
    expect(status.textContent).toBe("");
  });
});

describe("TagManager live region", () => {
  it("announces filtered counts and Nothing matches through a persistent status region", async () => {
    const options = {
      roasters: [
        { id: 1, name: "Sey", bags: 2 },
        { id: 2, name: "April", bags: 1 },
      ],
      origins: [],
      tags: [],
    } as unknown as Options;

    render(TagManager, { props: { options, list: "roasters" } });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    const user = userEvent.setup();
    const search = screen.getByRole("searchbox", { name: "Search roasters" });

    await user.type(search, "sey");
    await waitFor(() => {
      expect(status.textContent).toBe("1 roaster");
    });

    await user.clear(search);
    await user.type(search, "nope");
    await waitFor(() => {
      expect(status.textContent).toBe("Nothing matches “nope”.");
    });

    await user.clear(search);
    await waitFor(() => {
      expect(status.textContent).toBe("2 roasters");
    });
    expect(screen.getByRole("status")).toBe(status);
  });

  it("keeps #row-error mounted as a persistent alert and binds aria-invalid and aria-describedby per failing field", async () => {
    const user = userEvent.setup();
    const options = {
      roasters: [],
      origins: [],
      tags: [{ id: 10, kind: "tasting_note", name: "Bergamot", bags: 1, family: "yellow" }],
    } as unknown as Options;

    let resolveRetry!: (value: { error: { message: string } }) => void;
    const update = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Family save failed." } })
      .mockImplementationOnce(
        () =>
          new Promise<{ error: { message: string } }>((resolve) => {
            resolveRetry = resolve;
          }),
      )
      .mockResolvedValueOnce({ error: { message: "Name already taken." } });
    actions.options = { update };

    const { container } = render(TagManager, { props: { options, list: "tasting_note" } });
    await user.click(screen.getByRole("button", { name: /Citrus/ }));
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));

    const editPanel = container.querySelector("#edit-10")!;
    const alert = editPanel.querySelector("#row-error-10")!;
    const nameInput = screen.getByRole("textbox", { name: "Name" });
    const familySelect = screen.getByRole("combobox", { name: "Flavor family" });
    expect(nameInput.id).toBe("name-10");
    expect(familySelect.id).toBe("note-family-10");

    expect(alert).not.toBeNull();
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("block")).toBe(true);
    expect(alert.classList.contains("empty:hidden")).toBe(true);
    expect(alert.textContent).toBe("");
    expect(familySelect.getAttribute("aria-invalid")).toBeNull();
    expect(familySelect.getAttribute("aria-describedby")).toBeNull();
    expect(nameInput.getAttribute("aria-invalid")).toBeNull();
    expect(nameInput.getAttribute("aria-describedby")).toBeNull();

    // Failing family change binds aria-invalid/aria-describedby on #note-family-10 only
    await user.selectOptions(familySelect, "pink");
    await waitFor(() => {
      expect(alert.textContent).toBe("Family save failed.");
    });
    expect(editPanel.querySelector("#row-error-10")).toBe(alert);
    expect(familySelect.getAttribute("aria-invalid")).toBe("true");
    expect(familySelect.getAttribute("aria-describedby")).toBe("row-error-10");
    expect(nameInput.getAttribute("aria-invalid")).toBeNull();
    expect(nameInput.getAttribute("aria-describedby")).toBeNull();

    // Retrying clears then re-announces on the same persistent alert node
    await user.selectOptions(familySelect, "pink");
    await waitFor(() => {
      expect(alert.textContent).toBe("");
    });
    expect(editPanel.querySelector("#row-error-10")).toBe(alert);

    resolveRetry({ error: { message: "Family save failed." } });
    await waitFor(() => {
      expect(alert.textContent).toBe("Family save failed.");
    });
    expect(editPanel.querySelector("#row-error-10")).toBe(alert);

    // Editing #name-10 clears the error and invalid state
    await user.type(nameInput, " Tea");
    expect(alert.textContent).toBe("");
    expect(familySelect.getAttribute("aria-invalid")).toBeNull();
    expect(familySelect.getAttribute("aria-describedby")).toBeNull();

    // Failing rename binds aria-invalid/aria-describedby on #name-10 only
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => {
      expect(alert.textContent).toBe("Name already taken.");
    });
    expect(editPanel.querySelector("#row-error-10")).toBe(alert);
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(nameInput.getAttribute("aria-describedby")).toBe("row-error-10");
    expect(familySelect.getAttribute("aria-invalid")).toBeNull();
    expect(familySelect.getAttribute("aria-describedby")).toBeNull();

    // Typing clears the rename error and bindings while keeping the alert mounted
    await user.type(nameInput, "!");
    expect(alert.textContent).toBe("");
    expect(editPanel.querySelector("#row-error-10")).toBe(alert);
    expect(nameInput.getAttribute("aria-invalid")).toBeNull();
    expect(nameInput.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("UpNext live alert", () => {
  const sampleBag: Bag = {
    id: 2,
    name: "Bukeye",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Sey" },
    origin: { id: 1, name: "Burundi" },
    amount_g: 250,
    roast_date: "2026-11-13",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: 36,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-14 09:00:00",
    updated_at: "2026-11-14 09:00:00",
    roast_level: "ultralight",
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
  };

  it("keeps [data-up-next-error] mounted with role=alert without hidden toggling and re-announces repeated errors", async () => {
    await import("../../src/scripts/bag-actions");
    actions.bags = {
      update: vi.fn(async () => ({ error: { message: "Server offline" } })),
    };

    render(UpNext, { props: { bag: sampleBag } });
    const alert = screen.getByRole("alert");
    expect(alert.hasAttribute("data-up-next-error")).toBe(true);
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(alert.textContent).toBe("");

    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Open bag (Sey Bukeye)" });

    // First failure
    await user.click(button);
    await waitFor(() => {
      expect(alert.textContent).toBe("Server offline");
    });
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(button);

    // Repeated identical failure re-announces via animation frame
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });

    await user.click(button);
    await waitFor(() => {
      expect(frames).toHaveLength(1);
    });
    expect(alert.textContent).toBe("");
    frames[0]!(16);
    expect(alert.textContent).toBe("Server offline");
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe(button);

    raf.mockRestore();
  });
});

describe("RestWindowSettings live region", () => {
  it("keeps the reset status region mounted and updates text across reset, cancel, edit, and save", async () => {
    const updateRest = vi.fn().mockResolvedValue({ data: DEFAULT_REST_CONFIG });
    actions.settings = { updateRest };

    const initial = structuredClone({ ...DEFAULT_REST_CONFIG, enabled: true });
    initial.windows.ultralight.peak_end = 110;

    const { container } = render(RestWindowSettings, {
      props: { initial, defaults: DEFAULT_REST_CONFIG },
    });

    const levelsSection = container.querySelector("#rest-levels");
    expect(levelsSection).not.toBeNull();

    const status = levelsSection!.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.getAttribute("aria-live")).toBe("polite");
    expect(status!.getAttribute("aria-atomic")).toBe("true");
    expect(status!.classList.contains("sr-only")).toBe(false);
    expect(status!.classList.contains("hidden")).toBe(false);
    expect(status!.classList.contains("invisible")).toBe(false);
    expect(status!.textContent).toBe("");

    const user = userEvent.setup();
    const resetButton = screen.getByRole("button", { name: "Reset to defaults" });

    // Clicking Reset to defaults populates the same mounted live region node.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    // Cancelling reset clears the message while keeping the same node mounted.
    await user.click(screen.getByRole("button", { name: "Cancel reset" }));
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("");

    // Resetting again re-announces on the same node, and manual editing clears it.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
    await user.clear(peakEnd);
    await user.type(peakEnd, "105");
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("");

    // Resetting and saving clears the message on the same node.
    await user.click(resetButton);
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
    expect(status!.textContent).toBe("Defaults loaded. Save to apply.");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(status!.textContent).toBe("");
    });
    expect(levelsSection!.querySelector('[role="status"]')).toBe(status);
  });

  it("mounts persistent role=alert regions for toggle, decaf, row validation, and form save errors", async () => {
    const setRestEnabled = vi.fn().mockResolvedValue({ error: { message: "Toggle failed." } });
    const updateRest = vi.fn().mockResolvedValue({ error: { message: "Save failed." } });
    actions.settings = { setRestEnabled, updateRest };

    const { container } = render(RestWindowSettings, {
      props: { initial: { ...DEFAULT_REST_CONFIG, enabled: true }, defaults: DEFAULT_REST_CONFIG },
    });

    const toggleAlert = container.querySelector('#rest-toggle-error[role="alert"]');
    const decafAlert = container.querySelector('#decaf-error[role="alert"]');
    const rowAlert = container.querySelector('#ultralight-rest-error[role="alert"]');
    const formAlert = container.querySelector('#rest-error[role="alert"]');

    for (const alert of [toggleAlert, decafAlert, rowAlert, formAlert]) {
      expect(alert).not.toBeNull();
      expect(alert!.getAttribute("aria-live")).toBe("assertive");
      expect(alert!.getAttribute("aria-atomic")).toBe("true");
      expect(alert!.classList.contains("empty:hidden")).toBe(true);
      expect(alert!.textContent).toBe("");
    }

    const user = userEvent.setup();

    // 1. Toggle error updates the mounted #rest-toggle-error node without moving focus.
    const toggle = screen.getByRole("switch", { name: "Use rest windows" });
    await user.click(toggle);
    await waitFor(() => {
      expect(toggleAlert!.textContent).toBe("Toggle failed.");
    });
    expect(container.querySelector("#rest-toggle-error")).toBe(toggleAlert);
    expect(toggle.getAttribute("aria-describedby")).toBe("rest-toggle-hint rest-toggle-error");
    expect(document.activeElement).toBe(toggle);

    // 2. Decaf validation error updates the mounted #decaf-error node and clears on input.
    const decafInput = screen.getByLabelText(/Decaf rests sooner/);
    await fireEvent.input(decafInput, { target: { value: "99" } });
    await fireEvent.change(decafInput);
    expect(container.querySelector("#decaf-error")).toBe(decafAlert);
    expect(decafAlert!.textContent).toBe("Enter a whole percentage from 0 to 90.");
    expect(decafInput.getAttribute("aria-describedby")).toBe("decaf-error");

    await fireEvent.input(decafInput, { target: { value: "25" } });
    expect(container.querySelector("#decaf-error")).toBe(decafAlert);
    expect(decafAlert!.textContent).toBe("");

    // 3. Row validation error updates the mounted #ultralight-rest-error node and clears on input.
    const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
    await fireEvent.input(peakEnd, { target: { value: "10" } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(container.querySelector("#ultralight-rest-error")).toBe(rowAlert);
    expect(rowAlert!.textContent).toContain("on or after day 56");
    expect(peakEnd.getAttribute("aria-describedby")).toBe("ultralight-rest-error");
    expect(formAlert!.textContent).toBe("");

    // 4. Form-level save error updates the mounted #rest-error node while keeping row alert empty.
    await fireEvent.input(peakEnd, { target: { value: "120" } });
    expect(rowAlert!.textContent).toBe("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(formAlert!.textContent).toBe("Save failed.");
    });
    expect(container.querySelector("#rest-error")).toBe(formAlert);
    expect(rowAlert!.textContent).toBe("");
  });
});

describe("EmailLink live regions", () => {
  it("keeps interactive controls and headings outside [aria-live] and announces checking status via a persistent status region", async () => {
    let resolveCheck!: (value: { data: { status: string; signup: boolean } }) => void;
    const checkEmailLink = vi.fn(
      () =>
        new Promise<{ data: { status: string; signup: boolean } }>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    actions.auth = { checkEmailLink };
    window.history.replaceState(null, "", "/login/email#t=tok-123");

    const { container } = render(EmailLink, { props: { initialView: "missing" } });

    const card = container.querySelector(".card");
    expect(card).not.toBeNull();
    expect(card!.hasAttribute("aria-live")).toBe(false);
    expect(card!.hasAttribute("aria-busy")).toBe(false);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.classList.contains("hidden")).toBe(false);
    expect(status.hasAttribute("hidden")).toBe(false);

    await waitFor(() => {
      expect(status.textContent).toBe("Checking your link…");
    });

    const checkingHeading = screen.getByRole("heading", { level: 1, name: "Checking your link…" });
    expect(checkingHeading.closest("[aria-live]")).toBeNull();
    expect(status.contains(checkingHeading)).toBe(false);

    resolveCheck({ data: { status: "same-browser", signup: false } });

    const signInHeading = await screen.findByRole("heading", { level: 1, name: "Confirm sign-in" });
    expect(signInHeading.closest("[aria-live]")).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(signInHeading);
    });

    const signInButton = screen.getByRole("button", { name: "Sign in" });
    expect(signInButton.closest("[aria-live]")).toBeNull();
    expect(signInButton.closest("form")!.closest("[aria-live]")).toBeNull();

    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("");
  });

  it("keeps the error alert mounted and re-announces repeated consumeEmailLink failures", async () => {
    let resolveSecond!: (value: { error: { message: string } }) => void;
    const consumeEmailLink = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Sign-in failed." } })
      .mockImplementationOnce(
        () =>
          new Promise<{ error: { message: string } }>((resolve) => {
            resolveSecond = resolve;
          }),
      );
    actions.auth = { consumeEmailLink };

    render(EmailLink, { props: { initialView: "sign-in", initialToken: "tok-123" } });

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(alert.hasAttribute("hidden")).toBe(false);
    expect(alert.textContent).toBe("");

    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button.closest("[aria-live]")).toBeNull();

    await user.click(button);
    await waitFor(() => {
      expect(alert.textContent).toBe("Sign-in failed.");
    });
    expect(screen.getByRole("alert")).toBe(alert);
    expect(alert.classList.contains("sr-only")).toBe(false);

    // Submitting again clears the alert before the second identical failure re-announces.
    await user.click(button);
    await waitFor(() => {
      expect(alert.textContent).toBe("");
    });
    expect(screen.getByRole("alert")).toBe(alert);

    resolveSecond({ error: { message: "Sign-in failed." } });
    await waitFor(() => {
      expect(alert.textContent).toBe("Sign-in failed.");
    });
    expect(screen.getByRole("alert")).toBe(alert);
  });
});

describe("Login live alerts and code error bindings", () => {
  it("keeps the shared alert mounted across requestEmailLink failures", async () => {
    const requestEmailLink = vi.fn().mockResolvedValue({ error: { message: "Too many requests." } });
    actions.auth = { requestEmailLink };

    render(Login, { props: { sender: "noreply@offroast.app" } });

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("hidden")).toBe(false);
    expect(alert.hasAttribute("hidden")).toBe(false);
    expect(alert.textContent).toBe("");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "person@example.com");
    await user.click(screen.getByRole("button", { name: "Continue with email" }));

    await waitFor(() => {
      expect(alert.textContent).toBe("Too many requests.");
    });
    expect(screen.getByRole("alert")).toBe(alert);
    expect(alert.classList.contains("sr-only")).toBe(false);
  });

  it("binds #code errors with aria-invalid and aria-describedby, clears on input and changeEmail, and keeps #code-error mounted", async () => {
    let resolveSecond!: (value: { error: { message: string } }) => void;
    const requestEmailLink = vi.fn().mockResolvedValue({ data: { sent: true } });
    const redeemEmailCode = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Invalid or expired code." } })
      .mockImplementationOnce(
        () =>
          new Promise<{ error: { message: string } }>((resolve) => {
            resolveSecond = resolve;
          }),
      )
      .mockResolvedValueOnce({ error: { message: "Invalid or expired code." } });
    actions.auth = { requestEmailLink, redeemEmailCode };

    const { container } = render(Login, { props: { sender: "noreply@offroast.app" } });
    const sharedAlert = screen.getByRole("alert");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "person@example.com");
    await user.click(screen.getByRole("button", { name: "Continue with email" }));

    const codeInput = await screen.findByLabelText("Or enter the code from your email.");
    expect(codeInput.getAttribute("aria-invalid")).toBeNull();
    expect(codeInput.getAttribute("aria-describedby")).toBeNull();

    const codeError = container.querySelector("#code-error");
    expect(codeError).not.toBeNull();
    expect(codeError!.getAttribute("role")).toBe("alert");
    expect(codeError!.getAttribute("aria-live")).toBe("assertive");
    expect(codeError!.getAttribute("aria-atomic")).toBe("true");
    expect(codeError!.classList.contains("hidden")).toBe(false);
    expect(codeError!.hasAttribute("hidden")).toBe(false);
    expect(codeError!.textContent).toBe("");

    await user.type(codeInput, "ABCDEF");
    await user.click(screen.getByRole("button", { name: "Sign in with code" }));

    await waitFor(() => {
      expect(codeError!.textContent).toBe("Invalid or expired code.");
    });
    expect(container.querySelector("#code-error")).toBe(codeError);
    expect(codeError!.classList.contains("sr-only")).toBe(false);
    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toBe("code-error");
    expect(sharedAlert.textContent).toBe("");

    // Repeated identical failure clears before re-announcing on the same node.
    await user.click(screen.getByRole("button", { name: "Sign in with code" }));
    await waitFor(() => {
      expect(codeError!.textContent).toBe("");
    });
    expect(container.querySelector("#code-error")).toBe(codeError);

    resolveSecond({ error: { message: "Invalid or expired code." } });
    await waitFor(() => {
      expect(codeError!.textContent).toBe("Invalid or expired code.");
    });
    expect(container.querySelector("#code-error")).toBe(codeError);
    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toBe("code-error");

    // Typing clears the error and invalid/describedby bindings while keeping #code-error mounted.
    await user.type(codeInput, "1");
    expect(codeError!.textContent).toBe("");
    expect(container.querySelector("#code-error")).toBe(codeError);
    expect(codeInput.getAttribute("aria-invalid")).toBeNull();
    expect(codeInput.getAttribute("aria-describedby")).toBeNull();

    // Trigger an error again, then change email and return: stale codeError must be cleared.
    await user.click(screen.getByRole("button", { name: "Sign in with code" }));
    await waitFor(() => {
      expect(codeError!.textContent).toBe("Invalid or expired code.");
    });

    await user.click(screen.getByRole("button", { name: "Change email or send again" }));
    await user.click(screen.getByRole("button", { name: "Continue with email" }));

    const nextCodeInput = await screen.findByLabelText("Or enter the code from your email.");
    const nextCodeError = container.querySelector("#code-error");
    expect(nextCodeError).not.toBeNull();
    expect(nextCodeError!.textContent).toBe("");
    expect(nextCodeInput.getAttribute("aria-invalid")).toBeNull();
    expect(nextCodeInput.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("Demo live alerts", () => {
  function mountResetButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.demoReset = "";
    button.disabled = true;
    button.textContent = "Reset demo";
    document.body.appendChild(button);
    return button;
  }

  it("keeps the demo alert mounted when empty, populates on load failure, and excludes Refresh page from [aria-live]", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mountResetButton();
    let rejectOpen!: (reason: Error) => void;
    demoDb.open.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectOpen = reject;
        }),
    );

    const { container } = render(Demo);
    const main = container.querySelector("#main-content");
    expect(main).not.toBeNull();

    const alert = main!.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.getAttribute("aria-live")).toBe("assertive");
    expect(alert!.getAttribute("aria-atomic")).toBe("true");
    expect(alert!.classList.contains("sr-only")).toBe(true);
    expect(alert!.classList.contains("hidden")).toBe(false);
    expect(alert!.hasAttribute("hidden")).toBe(false);
    expect(alert!.textContent).toBe("");
    expect(screen.queryByRole("button", { name: "Refresh page" })).toBeNull();

    rejectOpen(new Error("IndexedDB unavailable"));

    await waitFor(() => {
      expect(alert!.textContent).toBe(
        "Couldn’t load the sample collection. Try refreshing the page, checking browser storage, or resetting the demo.",
      );
    });
    expect(main!.querySelector('[role="alert"]')).toBe(alert);
    expect(alert!.classList.contains("sr-only")).toBe(false);

    const refreshButton = screen.getByRole("button", { name: "Refresh page" });
    expect(refreshButton.closest("[aria-live]")).toBeNull();
    expect(alert!.contains(refreshButton)).toBe(false);
  });

  it("clears inert on #main-content before announcing when open fails during preview", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.history.replaceState(null, "", "/demo");
    mountResetButton();

    let rejectOpen!: (reason: Error) => void;
    demoDb.open.mockImplementation((onPreview?: () => void) => {
      onPreview?.();
      return new Promise((_, reject) => {
        rejectOpen = reject;
      });
    });

    const { container } = render(Demo);
    const main = container.querySelector("#main-content");
    expect(main).not.toBeNull();
    const alert = main!.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();

    await waitFor(() => {
      expect(main!.hasAttribute("inert")).toBe(true);
    });

    let inertDuringAnnouncement: boolean | null = null;
    const observer = new MutationObserver(() => {
      if (alert!.textContent) {
        inertDuringAnnouncement = main!.hasAttribute("inert");
      }
    });
    observer.observe(alert!, { childList: true, characterData: true, subtree: true });

    try {
      rejectOpen(new Error("IndexedDB failed during preview"));

      await waitFor(() => {
        expect(alert!.textContent).toBe(
          "Couldn’t load the sample collection. Try refreshing the page, checking browser storage, or resetting the demo.",
        );
      });
      expect(main!.hasAttribute("inert")).toBe(false);
      expect(inertDuringAnnouncement).toBe(false);
      expect(main!.querySelector('[role="alert"]')).toBe(alert);

      const refreshButton = screen.getByRole("button", { name: "Refresh page" });
      expect(refreshButton.closest("[aria-live]")).toBeNull();
    } finally {
      observer.disconnect();
    }
  });

  it("clears the alert before retrying in restart so repeated reset failures re-announce on the same node", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    const resetButton = mountResetButton();

    let rejectSecondReset!: (reason: Error) => void;
    demoDb.open.mockRejectedValueOnce(new Error("IndexedDB unavailable"));
    demoDb.reset.mockRejectedValueOnce(new Error("Storage blocked")).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSecondReset = reject;
        }),
    );

    const { container } = render(Demo);
    const main = container.querySelector("#main-content");
    expect(main).not.toBeNull();
    const alert = main!.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();

    await waitFor(() => {
      expect(alert!.textContent).toBe(
        "Couldn’t load the sample collection. Try refreshing the page, checking browser storage, or resetting the demo.",
      );
    });

    const user = userEvent.setup();
    await user.click(resetButton);

    await waitFor(() => {
      expect(alert!.textContent).toBe(
        "Couldn’t reset the demo. Try refreshing the page, or check your browser’s storage settings.",
      );
    });
    expect(main!.querySelector('[role="alert"]')).toBe(alert);

    // Retrying clears the error before the second identical failure re-announces.
    await user.click(resetButton);
    await waitFor(() => {
      expect(alert!.textContent).toBe("");
    });
    expect(main!.querySelector('[role="alert"]')).toBe(alert);

    rejectSecondReset(new Error("Storage still blocked"));
    await waitFor(() => {
      expect(alert!.textContent).toBe(
        "Couldn’t reset the demo. Try refreshing the page, or check your browser’s storage settings.",
      );
    });
    expect(main!.querySelector('[role="alert"]')).toBe(alert);

    const refreshButton = screen.getByRole("button", { name: "Refresh page" });
    expect(refreshButton.closest("[aria-live]")).toBeNull();
  });
});
