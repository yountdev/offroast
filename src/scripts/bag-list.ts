import "./bag-actions";
import { initBagRowTags } from "./bag-row-tags";
import { initBagTableScroll } from "./bag-table-scroll";

document.addEventListener("astro:page-load", () => {
  if (!document.querySelector("[data-bag-table]")) return;
  const stopRowTags = initBagRowTags();
  const stopTableScroll = initBagTableScroll();
  document.addEventListener(
    "astro:before-swap",
    () => {
      stopRowTags();
      stopTableScroll();
    },
    { once: true },
  );
});
