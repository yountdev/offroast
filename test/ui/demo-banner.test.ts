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
