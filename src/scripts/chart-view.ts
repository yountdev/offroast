import { demo } from "../lib/client";

/** Donut / Bars toggles on Stats cards, remembered per card. */
export function initChartViews() {
  const prefix = demo ? "demo:stats-view:" : "offroast:stats-view:";
  document.querySelectorAll<HTMLElement>("[data-chart-view]").forEach((card) => {
    const key = prefix + card.dataset.chartView;
    const set = (view: string, save: boolean) => {
      card.dataset.view = view;
      card.querySelectorAll<HTMLButtonElement>("[data-view-btn]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.viewBtn === view)));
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
      if (button.dataset.viewSet) card.querySelector<HTMLButtonElement>(`[data-view-btn="${button.dataset.viewSet}"]`)?.focus();
    });
  });
}
