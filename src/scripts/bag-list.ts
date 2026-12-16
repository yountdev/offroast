import { navigate } from "astro:transitions/client";
import "./bag-actions";
import "./rest-toggle.live";
import { initBagRowTags } from "./bag-row-tags";
import { initHistory } from "./history";

document.addEventListener("astro:page-load", () => {
  initHistory(navigate);
  if (!document.querySelector("[data-bag-table]")) return;
  document.addEventListener("astro:before-swap", initBagRowTags(), { once: true });
});
