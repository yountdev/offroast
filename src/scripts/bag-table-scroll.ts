const SCROLL_TOLERANCE_PX = 1;

export function syncBagTableScroll(wrap: HTMLElement): void {
  const hasOverflowRight = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > SCROLL_TOLERANCE_PX;
  if (hasOverflowRight) {
    wrap.setAttribute("data-scroll-right", "");
  } else {
    wrap.removeAttribute("data-scroll-right");
  }
}

export function initBagTableScroll(root: ParentNode = document): () => void {
  const tables = [...root.querySelectorAll<HTMLElement>("[data-bag-table]")];
  const entries: { wrap: HTMLElement; table: HTMLElement; onScroll: () => void }[] = [];

  for (const table of tables) {
    const wrap = table.closest<HTMLElement>("[data-bag-table-wrap]") ?? table.parentElement;
    if (!wrap) continue;
    const onScroll = () => syncBagTableScroll(wrap);
    wrap.addEventListener("scroll", onScroll, { passive: true });
    entries.push({ wrap, table, onScroll });
  }

  if (entries.length === 0) return () => {};

  const syncAll = () => {
    for (const { wrap } of entries) syncBagTableScroll(wrap);
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(syncAll);
    for (const { wrap, table } of entries) {
      resizeObserver.observe(wrap);
      resizeObserver.observe(table);
    }
  }

  let active = true;
  if (document.fonts?.status === "loading") {
    document.fonts.ready.then(() => {
      if (active) syncAll();
    });
  }

  syncAll();

  return () => {
    active = false;
    for (const { wrap, onScroll } of entries) {
      wrap.removeEventListener("scroll", onScroll);
    }
    resizeObserver?.disconnect();
  };
}
