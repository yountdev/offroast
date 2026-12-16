import { initRestToggle } from "./rest-toggle";

document.addEventListener("astro:page-load", () => {
  if (!document.querySelector("[data-rest-toggle]")) return;
  document.addEventListener("astro:before-swap", initRestToggle(), { once: true });
});
