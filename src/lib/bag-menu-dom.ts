export function positionBagMenu(popover: HTMLElement, trigger: HTMLElement): void {
  const r = trigger.getBoundingClientRect();
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
  const bar = document.querySelector<HTMLElement>("[data-tabbar]");
  const floor = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
  const below = r.bottom + 4 + height <= floor - 8;
  popover.style.left = `${left}px`;
  popover.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)}px`;
}

export function handleBagMenuKeydown(menu: HTMLElement, event: KeyboardEvent): void {
  const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    items[(idx + 1) % items.length]?.focus();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    items[idx <= 0 ? items.length - 1 : idx - 1]?.focus();
  } else if (event.key === "Home") {
    event.preventDefault();
    items[0]?.focus();
  } else if (event.key === "End") {
    event.preventDefault();
    items[items.length - 1]?.focus();
  }
}
