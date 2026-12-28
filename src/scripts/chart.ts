import { navigate } from "../lib/client";
import { announceInRegion } from "../lib/live-region";

export function initChart() {
  const controller = new AbortController();
  const { signal } = controller;
  document.querySelectorAll<HTMLElement>("[data-chart]").forEach((chart) => {
    const tip = chart.querySelector<HTMLElement>("[data-tip-out]")!;
    let touch = false;
    let selectedAtDown: HTMLElement | null = null;
    const show = (row: HTMLElement | null) => {
      chart.querySelectorAll("[data-row][data-on]").forEach((r) => {
        r.removeAttribute("data-on");
      });
      if (!row) return void announceInRegion(tip, "");
      row.setAttribute("data-on", "");
      announceInRegion(tip, row.dataset.tip ?? "");
    };
    const rowAt = (e: Event) => (e.target as Element).closest<HTMLElement>("[data-row]");
    chart.addEventListener("pointerdown", (e) => {
      touch = e.pointerType !== "mouse";
      selectedAtDown = chart.querySelector<HTMLElement>("[data-row][data-on]");
    });
    chart.addEventListener("keydown", () => {
      touch = false;
    });
    chart.addEventListener("pointerover", (e) => {
      if (e.pointerType === "mouse") show(rowAt(e));
    });
    // On touch, a first tap previews the breakdown and a second tap follows the roaster link.
    chart.addEventListener("click", (e) => {
      const row = rowAt(e);
      if (!row) return;
      if (touch && row instanceof HTMLAnchorElement && selectedAtDown !== row) {
        e.preventDefault();
        show(row);
        return;
      }
      show(row);
    });
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "mouse" && !chart.contains(e.target as Node)) show(null);
      },
      { signal },
    );
    chart.addEventListener("focusin", (e) => show(rowAt(e)));
    chart.addEventListener("focusout", (e) => {
      if (!chart.contains(e.relatedTarget as Node | null)) show(null);
    });
    chart.querySelector("[data-rows]")!.addEventListener("pointerleave", (e) => {
      if ((e as PointerEvent).pointerType === "mouse") show(null);
    });
  });
  return () => controller.abort();
}

/** In-page section links that also work under the demo's hash routing. */
export function initSectionJumps() {
  document.querySelectorAll<HTMLAnchorElement>("a[data-jump]").forEach((link) => {
    link.addEventListener("click", (event) => {
      const target = document.getElementById(link.hash.slice(1));
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      target.focus({ preventScroll: true });
    });
  });
}

/** Navigates when the Spending year dropdown (shown for 5+ years) changes. */
export function initSpendYear() {
  document.querySelectorAll<HTMLFormElement>("form[data-spend-year-form]").forEach((form) => {
    const select = form.querySelector("select[data-spend-year]");
    if (!(select instanceof HTMLSelectElement)) return;
    const go = () => {
      const year = select.value.trim();
      if (!/^\d{4}$/.test(year)) return;
      navigate(`/stats?year=${encodeURIComponent(year)}#spending`);
    };
    select.addEventListener("change", go);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      go();
    });
  });
}
