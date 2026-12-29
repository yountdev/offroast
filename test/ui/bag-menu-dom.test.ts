import { afterEach, describe, expect, it, vi } from "vitest";
import { handleBagMenuKeydown, positionBagMenu } from "../../src/lib/bag-menu-dom";

const origInnerWidth = window.innerWidth;
const origInnerHeight = window.innerHeight;

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

function makePopover(width: number, height: number): HTMLDivElement {
  const popover = document.createElement("div");
  Object.defineProperty(popover, "offsetWidth", { configurable: true, value: width });
  Object.defineProperty(popover, "offsetHeight", { configurable: true, value: height });
  document.body.appendChild(popover);
  return popover;
}

function makeTrigger(rect: { top: number; bottom: number; left: number; right: number }): HTMLButtonElement {
  const trigger = document.createElement("button");
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
    x: rect.left,
    y: rect.top,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
    toJSON: () => ({}),
    ...rect,
  });
  document.body.appendChild(trigger);
  return trigger;
}

function makeTabbar(top: number, display: string): HTMLElement {
  const bar = document.createElement("nav");
  bar.setAttribute("data-tabbar", "");
  bar.style.display = display;
  vi.spyOn(bar, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: top,
    top,
    bottom: top + 60,
    left: 0,
    right: window.innerWidth,
    width: window.innerWidth,
    height: 60,
    toJSON: () => ({}),
  });
  document.body.appendChild(bar);
  return bar;
}

function makeMenuItem(label: string, options: { disabled?: boolean; tag?: "button" | "a" } = {}): HTMLElement {
  const el = document.createElement(options.tag ?? "button");
  el.setAttribute("role", "menuitem");
  el.textContent = label;
  if (el instanceof HTMLButtonElement && options.disabled) {
    el.disabled = true;
  } else if (el instanceof HTMLAnchorElement) {
    el.href = "/bags/1/edit";
  }
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  setViewport(origInnerWidth, origInnerHeight);
  vi.restoreAllMocks();
});

describe("positionBagMenu", () => {
  it("aligns the right edge to the trigger and places below when space fits", () => {
    setViewport(400, 700);
    const popover = makePopover(160, 120);
    const trigger = makeTrigger({ top: 100, bottom: 132, left: 260, right: 300 });

    positionBagMenu(popover, trigger);

    expect(popover.style.left).toBe("140px");
    expect(popover.style.top).toBe("136px");
  });

  it("clamps horizontal position inside 8px left and right viewport margins", () => {
    setViewport(320, 700);
    const popover = makePopover(180, 100);

    const nearLeft = makeTrigger({ top: 80, bottom: 112, left: 10, right: 50 });
    positionBagMenu(popover, nearLeft);
    expect(popover.style.left).toBe("8px");

    const nearRight = makeTrigger({ top: 80, bottom: 112, left: 300, right: 360 });
    positionBagMenu(popover, nearRight);
    expect(popover.style.left).toBe("132px");
  });

  it("flips above the trigger when a visible [data-tabbar] leaves too little room below", () => {
    setViewport(390, 700);
    makeTabbar(620, "flex");
    const popover = makePopover(160, 120);
    const trigger = makeTrigger({ top: 480, bottom: 512, left: 300, right: 340 });

    positionBagMenu(popover, trigger);

    expect(popover.style.top).toBe("356px");
  });

  it("ignores a hidden [data-tabbar] and places below when viewport height fits", () => {
    setViewport(390, 700);
    makeTabbar(620, "none");
    const popover = makePopover(160, 120);
    const trigger = makeTrigger({ top: 480, bottom: 512, left: 300, right: 340 });

    positionBagMenu(popover, trigger);

    expect(popover.style.top).toBe("516px");
  });

  it("clamps flipped-above top coordinate to the 8px viewport margin", () => {
    setViewport(390, 200);
    const popover = makePopover(160, 150);
    const trigger = makeTrigger({ top: 80, bottom: 112, left: 200, right: 240 });

    positionBagMenu(popover, trigger);

    expect(popover.style.top).toBe("8px");
  });
});

describe("handleBagMenuKeydown", () => {
  it("moves focus with ArrowDown, ArrowUp, Home, and End, wrapping and skipping disabled buttons", () => {
    const menu = document.createElement("div");
    const first = makeMenuItem("Edit", { tag: "a" });
    const disabled = makeMenuItem("Disabled", { disabled: true });
    const second = makeMenuItem("Freeze");
    const third = makeMenuItem("Mark empty");
    menu.appendChild(first);
    menu.appendChild(disabled);
    menu.appendChild(second);
    menu.appendChild(third);
    document.body.appendChild(menu);

    first.focus();

    const down1 = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
    handleBagMenuKeydown(menu, down1);
    expect(down1.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);

    const end = new KeyboardEvent("keydown", { key: "End", cancelable: true });
    handleBagMenuKeydown(menu, end);
    expect(end.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(third);

    const downWrap = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
    handleBagMenuKeydown(menu, downWrap);
    expect(document.activeElement).toBe(first);

    const upWrap = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
    handleBagMenuKeydown(menu, upWrap);
    expect(upWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(third);

    const home = new KeyboardEvent("keydown", { key: "Home", cancelable: true });
    handleBagMenuKeydown(menu, home);
    expect(home.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("focuses the first item on ArrowDown and last item on ArrowUp when activeElement is outside the menu items", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);

    const menu = document.createElement("div");
    const first = makeMenuItem("Open");
    const middle = makeMenuItem("Freeze");
    const last = makeMenuItem("Mark empty");
    menu.appendChild(first);
    menu.appendChild(middle);
    menu.appendChild(last);
    document.body.appendChild(menu);

    outside.focus();
    handleBagMenuKeydown(menu, new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));
    expect(document.activeElement).toBe(first);

    outside.focus();
    handleBagMenuKeydown(menu, new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }));
    expect(document.activeElement).toBe(last);
  });

  it("does nothing for unrelated keys or when no enabled menu items exist", () => {
    const menu = document.createElement("div");
    const disabled = makeMenuItem("Only disabled", { disabled: true });
    menu.appendChild(disabled);
    document.body.appendChild(menu);

    const downEmpty = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
    handleBagMenuKeydown(menu, downEmpty);
    expect(downEmpty.defaultPrevented).toBe(false);

    const enabled = makeMenuItem("Enabled");
    menu.appendChild(enabled);
    enabled.focus();

    const escapeEvent = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    handleBagMenuKeydown(menu, escapeEvent);
    expect(escapeEvent.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(enabled);
  });
});
