import "./bag-actions";
import { initBagRowTags } from "./bag-row-tags";

document.addEventListener("astro:page-load", () => {
  if (!document.querySelector("[data-bag-table]")) return;
  document.addEventListener("astro:before-swap", initBagRowTags(), { once: true });
});
