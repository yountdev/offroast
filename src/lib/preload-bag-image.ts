import { demo } from "./client";

const HOVER_DELAY_MS = 65;
const MAX_WARM = 24;

// Hold recent Image instances so browsers don't cancel or evict preloads before navigation swaps.
const warm = new Map<string, HTMLImageElement>();

function saveDataEnabled(): boolean {
  const nav =
    typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { saveData?: boolean } }) : null;
  return Boolean(nav?.connection?.saveData);
}

export function preloadBagImage(url: string | null | undefined): void {
  if (!url || demo || typeof Image === "undefined" || saveDataEnabled()) return;
  if (warm.has(url)) return;
  const img = new Image();
  img.decoding = "async";
  img.onerror = () => {
    if (warm.get(url) === img) warm.delete(url);
  };
  img.src = url;
  warm.set(url, img);
  if (warm.size > MAX_WARM) {
    const oldest = warm.keys().next().value;
    if (oldest) warm.delete(oldest);
  }
}

export function installBagImagePreload(doc: Document = document): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered: HTMLAnchorElement | null = null;

  const clearHover = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    hovered = null;
  };

  const bagLink = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLAnchorElement>("a[data-bag-image]") : null;

  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const link = bagLink(event.target);
    if (!link || link === hovered) return;
    clearHover();
    hovered = link;
    const url = link.dataset.bagImage;
    timer = setTimeout(() => {
      timer = undefined;
      preloadBagImage(url);
    }, HOVER_DELAY_MS);
  };

  const onPointerOut = (event: PointerEvent) => {
    if (!hovered) return;
    const related = event.relatedTarget;
    if (related instanceof Node && hovered.contains(related)) return;
    clearHover();
  };

  const onImmediate = (event: Event) => {
    const link = bagLink(event.target);
    if (!link) return;
    clearHover();
    preloadBagImage(link.dataset.bagImage);
  };

  doc.addEventListener("pointerover", onPointerOver, { passive: true });
  doc.addEventListener("pointerout", onPointerOut, { passive: true });
  doc.addEventListener("pointerdown", onImmediate, { passive: true });
  doc.addEventListener("focusin", onImmediate, { passive: true });

  return () => {
    clearHover();
    doc.removeEventListener("pointerover", onPointerOver);
    doc.removeEventListener("pointerout", onPointerOut);
    doc.removeEventListener("pointerdown", onImmediate);
    doc.removeEventListener("focusin", onImmediate);
  };
}
