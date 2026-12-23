import { describe, expect, it } from "vitest";
import { pageMotion } from "../src/lib/motion";

const url = (path: string) => new URL(path, "https://offroast.app");

describe("pageMotion", () => {
  it("skips transitions on same-URL refreshes", () => {
    expect(pageMotion(url("/"), url("/"))).toBe("none");
    expect(pageMotion(url("/all?q=kenya"), url("/all?q=kenya"))).toBe("none");
  });

  it("glides only the markers within the main app and Help", () => {
    expect(pageMotion(url("/"), url("/?view=open"))).toBe("markers");
    expect(pageMotion(url("/all"), url("/all?q=washed"))).toBe("markers");
    expect(pageMotion(url("/"), url("/stats"))).toBe("markers");
    expect(pageMotion(url("/"), url("/bags/12"))).toBe("markers");
    expect(pageMotion(url("/"), url("/add"))).toBe("markers");
    expect(pageMotion(url("/help"), url("/help/freezing"))).toBe("markers");
    expect(pageMotion(url("/help/freezing"), url("/help"))).toBe("markers");
  });

  it("keeps the sidebar in place between Settings pages and between Help topics", () => {
    expect(pageMotion(url("/settings/account"), url("/settings/prices"))).toBe("sidebar");
    expect(pageMotion(url("/settings/prices"), url("/settings/general"))).toBe("sidebar");
    expect(pageMotion(url("/help/freezing"), url("/help/rest-windows"))).toBe("sidebar");
  });

  it("glides the markers between the main app and Settings", () => {
    expect(pageMotion(url("/stats"), url("/settings/account"))).toBe("markers");
    expect(pageMotion(url("/settings/prices"), url("/all?q=kenya"))).toBe("markers");
  });

  it("switches instantly into and out of Help", () => {
    expect(pageMotion(url("/board"), url("/help"))).toBe("none");
    expect(pageMotion(url("/help/freezing"), url("/bags/12"))).toBe("none");
    expect(pageMotion(url("/settings/account"), url("/help"))).toBe("none");
  });
});
