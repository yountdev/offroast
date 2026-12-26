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
 * Clears and re-applies text on the next animation frame when re-announcing an
 * identical message so VoiceOver and NVDA announce repeated errors reliably.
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

  if (region.textContent === message || options?.reannounce) {
    region.textContent = "";
    scheduleNextFrame(region, () => {
      region.textContent = message;
    });
    return;
  }

  region.textContent = message;
}
