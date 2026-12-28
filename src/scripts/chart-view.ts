import { demo } from "../lib/client";

/** Donut / Bars toggles on Stats cards, remembered per card. */
export function initChartViews() {
  const prefix = demo ? "demo:stats-view:" : "offroast:stats-view:";
  document.querySelectorAll<HTMLElement>("[data-chart-view]").forEach((card) => {
    const key = prefix + card.dataset.chartView;
    const set = (view: string, save: boolean) => {
      card.dataset.view = view;
      card.querySelectorAll<HTMLButtonElement>("[data-view-btn]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.viewBtn === view));
      });
      if (!save) return;
      try {
        if (view === "bars") localStorage.setItem(key, "bars");
        else localStorage.removeItem(key);
      } catch {}
    };
    try {
      if (localStorage.getItem(key) === "bars") set("bars", false);
    } catch {}
    card.addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("[data-view-btn], [data-view-set]");
      if (!button) return;
      set(button.dataset.viewBtn ?? button.dataset.viewSet ?? "donut", true);
      if (button.dataset.viewSet)
        card.querySelector<HTMLButtonElement>(`[data-view-btn="${button.dataset.viewSet}"]`)?.focus();
    });
  });
}

/**
 * Hovering or focusing a slice or its legend row highlights it and shows it in the middle of the donut.
 * On touch, the first tap on a slice selects it and a second tap follows its link.
 */
export function initDonuts() {
  const controller = new AbortController();
  const { signal } = controller;
  document.querySelectorAll<HTMLElement>("[data-donut]").forEach((donut) => {
    const value = donut.querySelector<HTMLElement>("[data-center-value]")!;
    const label = donut.querySelector<HTMLElement>("[data-center-label]")!;
    let touch = false;
    let selectedAtDown: string | undefined;
    const show = (key: string | null) => {
      if (key && key === donut.dataset.active) return;
      donut.querySelectorAll("[data-on]").forEach((el) => {
        el.removeAttribute("data-on");
      });
      const slice = key ? donut.querySelector<SVGElement>(`svg [data-slice="${CSS.escape(key)}"]`) : null;
      if (!key || !slice) {
        delete donut.dataset.active;
        value.textContent = value.dataset.default ?? "";
        label.textContent = label.dataset.default ?? "";
        return;
      }
      donut.dataset.active = key;
      donut.querySelectorAll(`[data-slice="${CSS.escape(key)}"]`).forEach((el) => {
        el.setAttribute("data-on", "");
      });
      value.textContent = slice.dataset.pct ?? "";
      label.textContent = slice.dataset.label ?? "";
    };
    const from = (e: Event) =>
      (e.target as Element).closest<Element>("[data-slice]")?.getAttribute("data-slice") ?? null;
    donut.addEventListener("pointerdown", (e) => {
      touch = e.pointerType !== "mouse";
      selectedAtDown = donut.dataset.active;
    });
    // Gaps and the hole keep the current slice; leaving the whole donut clears it.
    donut.addEventListener("pointerover", (e) => {
      const key = from(e);
      if (key && e.pointerType === "mouse") show(key);
    });
    // Touch fires pointerleave on every lift, so a tap outside clears instead.
    donut.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") show(null);
    });
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "mouse" && !donut.contains(e.target as Node)) show(null);
      },
      { signal },
    );
    donut.addEventListener("click", (e) => {
      const slice = (e.target as Element).closest<Element>("svg [data-slice]");
      if (!slice || !touch) return;
      const key = slice.getAttribute("data-slice")!;
      if (selectedAtDown === key) return;
      e.preventDefault();
      e.stopPropagation();
      show(key);
    });
    donut.addEventListener("focusin", (e) => show(from(e)));
    donut.addEventListener("focusout", (e) => {
      if (!donut.contains(e.relatedTarget as Node | null)) show(null);
    });
  });
  return () => controller.abort();
}
