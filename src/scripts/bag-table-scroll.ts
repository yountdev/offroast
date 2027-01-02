const SCROLL_TOLERANCE_PX = 1;

function hasOverflowRight(wrap: HTMLElement): boolean {
  return wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > SCROLL_TOLERANCE_PX;
}

function applyScrollRight(wrap: HTMLElement, overflow: boolean): void {
  const current = wrap.hasAttribute("data-scroll-right");
  if (overflow === current) return;
  if (overflow) {
    wrap.setAttribute("data-scroll-right", "");
  } else {
    wrap.removeAttribute("data-scroll-right");
  }
}

function syncWraps(wraps: Iterable<HTMLElement>): void {
  const states: { wrap: HTMLElement; overflow: boolean }[] = [];
  for (const wrap of wraps) {
    states.push({ wrap, overflow: hasOverflowRight(wrap) });
  }
  for (const { wrap, overflow } of states) {
    applyScrollRight(wrap, overflow);
  }
}

/** @internal */
export function syncBagTableScroll(wrap: HTMLElement): void {
  applyScrollRight(wrap, hasOverflowRight(wrap));
}

export function initBagTableScroll(root: ParentNode = document): () => void {
  const tables = [...root.querySelectorAll<HTMLElement>("[data-bag-table]")];
  const entries: { wrap: HTMLElement; table: HTMLElement; onScroll: () => void }[] = [];
  const dirty = new Set<HTMLElement>();
  let rafId: number | null = null;
  let active = true;

  const flush = () => {
    rafId = null;
    if (!active || dirty.size === 0) {
      dirty.clear();
      return;
    }
    const queued = [...dirty];
    dirty.clear();
    syncWraps(queued);
  };

  const schedule = (wrap: HTMLElement) => {
    if (!active) return;
    dirty.add(wrap);
    if (typeof requestAnimationFrame === "undefined") {
      flush();
      return;
    }
    if (rafId === null) {
      rafId = requestAnimationFrame(flush);
    }
  };

  for (const table of tables) {
    const wrap = table.closest<HTMLElement>("[data-bag-table-wrap]") ?? table.parentElement;
    if (!wrap) continue;
    const onScroll = () => schedule(wrap);
    wrap.addEventListener("scroll", onScroll, { passive: true });
    entries.push({ wrap, table, onScroll });
  }

  if (entries.length === 0) return () => {};

  const syncAll = () => {
    syncWraps(new Set(entries.map((entry) => entry.wrap)));
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    const lastWidths = new WeakMap<Element, number>();
    const wrapByTarget = new WeakMap<Element, HTMLElement>();
    resizeObserver = new ResizeObserver((resizeEntries) => {
      for (const entry of resizeEntries) {
        const width = Math.round(entry.contentRect.width);
        const previous = lastWidths.get(entry.target);
        if (previous !== width) {
          lastWidths.set(entry.target, width);
          if (previous !== undefined) {
            const wrap = wrapByTarget.get(entry.target);
            if (wrap) schedule(wrap);
          }
        }
      }
    });
    for (const { wrap, table } of entries) {
      wrapByTarget.set(wrap, wrap);
      wrapByTarget.set(table, wrap);
      resizeObserver.observe(wrap);
      resizeObserver.observe(table);
    }
  }

  if (document.fonts?.status === "loading") {
    document.fonts.ready.then(() => {
      if (active) syncAll();
    });
  }

  syncAll();

  return () => {
    active = false;
    dirty.clear();
    if (rafId !== null && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    for (const { wrap, onScroll } of entries) {
      wrap.removeEventListener("scroll", onScroll);
    }
    resizeObserver?.disconnect();
  };
}
