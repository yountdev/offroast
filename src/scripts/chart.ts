import { announceInRegion } from "../lib/live-region";

export function initChart() {
  document.querySelectorAll<HTMLElement>("[data-chart]").forEach((chart) => {
    const tip = chart.querySelector<HTMLElement>("[data-tip-out]")!;
    const show = (row: HTMLElement | null) => {
      chart.querySelectorAll("[data-row][data-on]").forEach((r) => {
        r.removeAttribute("data-on");
      });
      if (!row) return void announceInRegion(tip, "");
      row.setAttribute("data-on", "");
      announceInRegion(tip, row.dataset.tip ?? "");
    };
    const rowAt = (e: Event) => (e.target as Element).closest<HTMLElement>("[data-row]");
    chart.addEventListener("pointerover", (e) => {
      if (e.pointerType === "mouse") show(rowAt(e));
    });
    // A tap selects the row and keeps it until another tap, since touch lifts fire pointerleave.
    chart.addEventListener("click", (e) => {
      const row = rowAt(e);
      if (row) show(row);
    });
    chart.addEventListener("focusin", (e) => show(rowAt(e)));
    chart.addEventListener("focusout", (e) => {
      if (!chart.contains(e.relatedTarget as Node | null)) show(null);
    });
    chart.querySelector("[data-rows]")!.addEventListener("pointerleave", (e) => {
      if ((e as PointerEvent).pointerType === "mouse") show(null);
    });
  });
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
