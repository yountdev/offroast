import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import DemoBanner from "../../src/demo/DemoBanner.svelte";

afterEach(cleanup);

it("shows a direct Create account link to /signup and keeps About Off Roast separate without .signup", () => {
  const { container } = render(DemoBanner);

  const signup = screen.getByRole("link", { name: "Create account" });
  expect(signup.getAttribute("href")).toBe("/signup");

  const about = screen.getByRole("link", { name: "About Off Roast" });
  expect(about.getAttribute("href")).toBe("/");
  expect(about.classList.contains("signup")).toBe(false);
  expect(about.classList.contains("about")).toBe(true);

  const counter = container.querySelector("[data-demo-added-count]") as HTMLElement;
  expect(counter.hidden).toBe(true);

  const reset = screen.getByRole("button", { name: "Reset demo" }) as HTMLButtonElement;
  expect(reset.hasAttribute("data-demo-reset")).toBe(true);
  expect(reset.disabled).toBe(true);
});

it("shows the added bag count and Keep your bags CTA when custom bags exist", () => {
  const { container } = render(DemoBanner, { props: { addedCount: 2 } });

  const banner = container.querySelector("[data-demo-banner]") as HTMLElement;
  expect(banner.hasAttribute("data-has-added")).toBe(true);

  const counter = container.querySelector("[data-demo-added-count]") as HTMLElement;
  expect(counter.hidden).toBe(false);
  expect(counter.textContent?.trim()).toBe("2 bags added");

  const cta = screen.getByRole("link", { name: "Keep your bags" });
  expect(cta.getAttribute("href")).toBe("/signup");

  const privacy = container.querySelector("[data-demo-privacy]") as HTMLElement;
  expect(privacy.hidden).toBe(true);
});

it("uses singular grammar when 1 bag has been added", () => {
  const { container } = render(DemoBanner, { props: { addedCount: 1 } });
  const counter = container.querySelector("[data-demo-added-count]") as HTMLElement;
  expect(counter.textContent?.trim()).toBe("1 bag added");
});

it("renders preview mode with build SHA, PR link, and initially disabled reset button", () => {
  const { container } = render(DemoBanner, { props: { preview: { pr: "42", sha: "abc1234" } } });

  const aside = screen.getByRole("complementary", { name: "Development preview" });
  expect(aside.classList.contains("preview-banner")).toBe(true);
  expect(container.querySelector("[data-demo-banner]")).toBeNull();
  expect(aside.textContent).toContain("PR #42 development preview");
  expect(aside.textContent).toContain("Build abc1234");

  const prLink = screen.getByRole("link", { name: "View pull request" });
  expect(prLink.getAttribute("href")).toBe("https://github.com/yountdev/offroast/pull/42");

  const reset = screen.getByRole("button", { name: "Reset demo" }) as HTMLButtonElement;
  expect(reset.hasAttribute("data-demo-reset")).toBe(true);
  expect(reset.disabled).toBe(true);
});

it("renders preview mode fallback label when build SHA is empty", () => {
  render(DemoBanner, { props: { preview: { pr: "99", sha: "" } } });

  const aside = screen.getByRole("complementary", { name: "Development preview" });
  expect(aside.textContent).toContain("PR #99 development preview");
  expect(aside.textContent).toContain("Not the live app");

  const prLink = screen.getByRole("link", { name: "View pull request" });
  expect(prLink.getAttribute("href")).toBe("https://github.com/yountdev/offroast/pull/99");

  const reset = screen.getByRole("button", { name: "Reset demo" }) as HTMLButtonElement;
  expect(reset.disabled).toBe(true);
});
