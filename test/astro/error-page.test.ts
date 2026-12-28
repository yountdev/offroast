import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { expect, test, vi } from "vitest";

async function renderResponse(modulePath: string, options: Parameters<AstroContainer["renderToResponse"]>[1] = {}) {
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  return container.renderToResponse(Component, options);
}

test("500.astro returns the branded zero-dependency 500 response without touching D1 or R2", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await renderResponse("../../src/pages/500.astro", {
      request: new Request("https://offroast.example/all"),
      props: { error: new Error("Sensitive D1 failure") },
    });

    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(res.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'",
    );
    expect(res.headers.get("X-Request-Id")).toMatch(/^[A-Za-z0-9._-]{1,64}$/);

    const html = await res.text();
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Your coffee log is safe");
    expect(html).toContain('class="btn" href="/all">Try again</a>');
    expect(html).toContain('href="/">Go to Off Roast</a>');
    expect(html).toContain('href="/help">Help</a>');
    expect(html).toContain('href="/demo">Try the demo</a>');
    expect(html).toMatch(/Reference: OR-[A-Z0-9]{4}/);
    expect(html).not.toContain("Sensitive D1 failure");
  } finally {
    errSpy.mockRestore();
  }
});
