const pendingFrames = new WeakMap<HTMLElement, number>();

function cancelPending(region: HTMLElement) {
  const id = pendingFrames.get(region);
  if (id === undefined) return;
  pendingFrames.delete(region);
  if (typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(id);
  } else {
    clearTimeout(id);
  }
}

function scheduleNextFrame(region: HTMLElement, fn: () => void) {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(() => {
      pendingFrames.delete(region);
      fn();
    });
    pendingFrames.set(region, id);
  } else {
    const id = setTimeout(() => {
      pendingFrames.delete(region);
      fn();
    }, 0) as unknown as number;
    pendingFrames.set(region, id);
  }
}

/**
 * Updates a persistent ARIA live region without toggling display or visibility.
 * With `reannounce`, clears and re-applies the text on the next animation frame
 * so VoiceOver and NVDA announce a repeated identical error. Otherwise an
 * unchanged message is left alone, so hovering within one chart row stays quiet.
 */
export function announceInRegion(
  region: HTMLElement | null | undefined,
  message: string,
  options?: { reannounce?: boolean },
): void {
  if (!region) return;
  cancelPending(region);

  if (!message) {
    region.textContent = "";
    return;
  }

  if (options?.reannounce) {
    region.textContent = "";
    scheduleNextFrame(region, () => {
      region.textContent = message;
    });
    return;
  }

  if (region.textContent !== message) region.textContent = message;
}
