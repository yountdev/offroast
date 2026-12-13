import { demo } from "../lib/client";
export function initRestToggle() {
  const key = demo ? "demo:rest-timeline" : "offroast:rest-timeline";
  const root = document.documentElement;
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-rest-toggle]");
  const sync = () => buttons.forEach((b) => b.setAttribute("aria-checked", String(!("hideRest" in root.dataset))));
  const apply = (hidden: boolean) => {
    if (hidden) root.dataset.hideRest = "";
    else delete root.dataset.hideRest;
    sync();
  };
  try {
    apply(localStorage.getItem(key) === "off");
  } catch {
    sync();
  }
  buttons.forEach((b) =>
    b.addEventListener("click", () => {
      const hidden = !("hideRest" in root.dataset);
      try {
        if (hidden) localStorage.setItem(key, "off");
        else localStorage.removeItem(key);
      } catch {}
      apply(hidden);
    }),
  );
  const controller = new AbortController();
  addEventListener(
    "storage",
    (e) => {
      if (e.key === key || e.key === null) {
        try {
          apply(localStorage.getItem(key) === "off");
        } catch {}
      }
    },
    { signal: controller.signal },
  );
  return () => controller.abort();
}
