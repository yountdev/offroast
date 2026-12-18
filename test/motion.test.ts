import { describe, expect, it } from "vitest";
import { pageMotion } from "../src/lib/motion";

const url = (path: string) => new URL(path, "https://offroast.app");

describe("pageMotion", () => {
  it("skips transitions on same-URL refreshes", () => {
    expect(pageMotion(url("/"), url("/"), true, false)).toEqual({ target: "main", motion: "none" });
    expect(pageMotion(url("/all?q=kenya"), url("/all?q=kenya"), true, false)).toEqual({ target: "main", motion: "none" });
  });

  it("slides only the results area in tab order for Queue views", () => {
    expect(pageMotion(url("/"), url("/?view=open"), true, false)).toEqual({ target: "[data-results]", motion: "left" });
    expect(pageMotion(url("/?view=frozen"), url("/?view=sealed"), false, false)).toEqual({ target: "[data-results]", motion: "right" });
  });

  it("fades only the results area for History filter changes", () => {
    expect(pageMotion(url("/all"), url("/all?q=washed"), true, false)).toEqual({ target: "[data-results]", motion: "fade" });
  });

  it("uses vertical stack motion on desktop and sideways slides on mobile in Settings", () => {
    expect(pageMotion(url("/settings/account"), url("/settings/prices"), true, false)).toEqual({
      target: "[data-settings-panel]",
      motion: "next",
    });
    expect(pageMotion(url("/settings/prices"), url("/settings"), true, false)).toEqual({
      target: "[data-settings-panel]",
      motion: "previous",
    });
    expect(pageMotion(url("/settings/account"), url("/settings/prices"), false, false)).toEqual({
      target: "[data-settings-panel]",
      motion: "left",
    });
    expect(pageMotion(url("/settings/prices"), url("/settings"), false, false)).toEqual({
      target: "[data-settings-panel]",
      motion: "right",
    });
  });

  it("opens /add upward and closes it downward", () => {
    expect(pageMotion(url("/"), url("/add"), true, false)).toEqual({ target: "main", motion: "open" });
    expect(pageMotion(url("/add"), url("/bags/12"), true, false)).toEqual({ target: "main", motion: "close" });
  });

  it("slides detail pages in from the right, out to the left, and follows back/forward between details", () => {
    expect(pageMotion(url("/"), url("/bags/12"), true, false)).toEqual({ target: "main", motion: "left" });
    expect(pageMotion(url("/bags/12"), url("/"), true, false)).toEqual({ target: "main", motion: "right" });
    expect(pageMotion(url("/orders/4"), url("/bags/12"), true, false)).toEqual({ target: "main", motion: "left" });
    expect(pageMotion(url("/bags/12"), url("/orders/4"), true, true)).toEqual({ target: "main", motion: "right" });
  });

  it("dissolves between top-level tabs", () => {
    expect(pageMotion(url("/"), url("/stats"), true, false)).toEqual({ target: "main", motion: "fade" });
    expect(pageMotion(url("/stats"), url("/board"), true, false)).toEqual({ target: "main", motion: "fade" });
  });

  it("switches instantly between the main app, Settings and Help", () => {
    const none = { target: "main", motion: "none" };
    expect(pageMotion(url("/stats"), url("/settings/account"), true, false)).toEqual(none);
    expect(pageMotion(url("/?view=open"), url("/settings"), false, false)).toEqual(none);
    expect(pageMotion(url("/settings/prices"), url("/all?q=kenya"), true, true)).toEqual(none);
    expect(pageMotion(url("/board"), url("/help"), true, false)).toEqual(none);
    expect(pageMotion(url("/help/freezing"), url("/bags/12"), true, false)).toEqual(none);
    expect(pageMotion(url("/settings"), url("/help"), true, false)).toEqual(none);
    expect(pageMotion(url("/help"), url("/settings/rest"), false, false)).toEqual(none);
  });

  it("keeps fades between Help pages", () => {
    expect(pageMotion(url("/help"), url("/help/freezing"), true, false)).toEqual({ target: "main", motion: "fade" });
  });
});
