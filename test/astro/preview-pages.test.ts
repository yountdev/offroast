import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, expect, test, vi } from "vitest";
import type { PreviewState } from "../../src/lib/preview";

// A database that says sign-ups are closed, so a page that uses the preview's answer looks different.
vi.mock("cloudflare:workers", () => ({
  env: {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }) },
    VERIFY_LIMITER: { limit: async () => ({ success: true }) },
  },
}));

const preview: PreviewState = { signups: "open", paused: false, emailLink: "code", newAccount: false };

async function render(page: string, built: boolean, locals: object = { preview }, url = "https://offroast.example/") {
  vi.stubGlobal("__DEMO_PREVIEW__", built ? { pr: "7", sha: "abc1234" } : null);
  const { default: Page } = await import(/* @vite-ignore */ `../../src/pages/${page}.astro`);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(Page, {
    locals: { session: null, ...locals } as never,
    request: new Request(url),
  });
}

afterEach(() => vi.unstubAllGlobals());

test("sign-in pages ignore preview values in a normal build", async () => {
  expect(await render("signup", true)).not.toContain("Sign-ups are closed");
  expect(await render("signup", false)).toContain("Sign-ups are closed");
  expect(await render("login/email", true)).toContain("Go back to where you asked");
  const loginEmail = await render("login/email", false);
  expect(loginEmail).toContain("Checking your link…");
  expect(loginEmail).not.toContain("Open the link or use the code");
  expect(loginEmail).toContain("<title>Sign in / Off Roast</title>");
  expect(loginEmail).not.toContain("hills-page");

  expect(await render("signup/email", true)).toContain("Go back to where you asked");
  const signupEmail = await render("signup/email", false);
  expect(signupEmail).toContain("Checking your link…");
  expect(signupEmail).not.toContain("Open the link or use the code");
  expect(signupEmail).toContain("<title>Create an account / Off Roast</title>");
  expect(signupEmail).toContain("hills-page");

  const legacy = await render("login/email", false, {}, "https://offroast.example/login/email?t=expired-token");
  expect(legacy).toContain("Link expired");

  expect(await render("login", true)).toContain("Create an account");
  expect(await render("login", false)).not.toContain("Create an account");
});

test("only previews ask search engines to stay away from public pages", async () => {
  const robots = /<meta name="robots"/;
  for (const page of ["changelog", "index"]) {
    expect(await render(page, false, {}), page).not.toMatch(robots);
    expect(await render(page, true, {}), page).toMatch(robots);
  }
});
