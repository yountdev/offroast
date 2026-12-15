export function initChart() {
  document.querySelectorAll<HTMLElement>("[data-chart]").forEach((chart) => {
    const tip = chart.querySelector<HTMLElement>("[data-tip-out]")!;
    const show = (row: HTMLElement | null) => {
      chart.querySelectorAll("[data-row][data-on]").forEach((r) => r.removeAttribute("data-on"));
      if (!row) return void tip.classList.add("invisible");
      row.setAttribute("data-on", "");
      tip.textContent = row.dataset.tip ?? "";
      tip.classList.remove("invisible");
    };
    chart.addEventListener("pointerover", (e) => show((e.target as Element).closest<HTMLElement>("[data-row]")));
    chart.addEventListener("focusin", (e) => show((e.target as Element).closest<HTMLElement>("[data-row]")));
    chart.querySelector("[data-rows]")!.addEventListener("pointerleave", () => show(null));
  });
}

/** In-page section links that also work under the demo's hash routing. */
export function initSectionJumps() {
  document.querySelectorAll<HTMLAnchorElement>("a[data-jump]").forEach((link) =>
    link.addEventListener("click", (event) => {
      const target = document.getElementById(link.hash.slice(1));
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      target.focus({ preventScroll: true });
    }),
  );
}
