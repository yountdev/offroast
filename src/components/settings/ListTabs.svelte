<script lang="ts">
  import { route } from "../../lib/client";
  import { LIST_PAGES, type ListKey } from "./pages";

  const SCROLL_TOLERANCE_PX = 1;

  let { list }: { list: ListKey } = $props();

  let navEl = $state<HTMLElement | null>(null);
  let fadeLeft = $state(false);
  let fadeRight = $state(false);

  const fadeMask = $derived(
    fadeLeft && fadeRight
      ? "[mask-image:linear-gradient(to_right,transparent,#000_2rem,#000_calc(100%-2rem),transparent)]"
      : fadeLeft
        ? "[mask-image:linear-gradient(to_right,transparent,#000_2rem)]"
        : fadeRight
          ? "[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)]"
          : "",
  );

  function updateFade() {
    if (!navEl) return;
    fadeLeft = navEl.scrollLeft > SCROLL_TOLERANCE_PX;
    fadeRight = navEl.scrollWidth - navEl.clientWidth - navEl.scrollLeft > SCROLL_TOLERANCE_PX;
  }

  $effect(() => {
    if (!navEl || !list) return;
    navEl.querySelector<HTMLElement>('a[aria-current="page"]')?.scrollIntoView?.({
      inline: "nearest",
      block: "nearest",
    });
    updateFade();
  });

  $effect(() => {
    if (!navEl) return;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateFade) : null;
    observer?.observe(navEl);
    window.addEventListener("resize", updateFade);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateFade);
    };
  });
</script>

<nav
  bind:this={navEl}
  onscroll={updateFade}
  aria-label="Coffee lists"
  class={`mb-5 flex flex-nowrap gap-x-1 overflow-x-auto border-b border-line font-ui [scrollbar-width:none] ${fadeMask}`}
>
  {#each Object.entries(LIST_PAGES) as [key, p] (key)}
    <a href={route(p.href)} aria-current={key === list ? "page" : undefined} class="min-h-11 shrink-0 content-center border-b-2 border-transparent px-2 text-ui whitespace-nowrap text-muted no-underline focus-visible:-outline-offset-2 aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink">{p.label}</a>
  {/each}
</nav>
