import { navigate } from "astro:transitions/client";
import "./bag-actions";
import "./rest-toggle.live";
import { initBagRowTags } from "./bag-row-tags";
import { initHistory } from "./history";

document.addEventListener("astro:page-load", () => {
  const stopHistory = initHistory(navigate);
  const stopTags = document.querySelector("[data-bag-table]") ? initBagRowTags() : undefined;
  document.addEventListener(
    "astro:before-swap",
    () => {
      stopHistory();
      stopTags?.();
    },
    { once: true },
  );
});
