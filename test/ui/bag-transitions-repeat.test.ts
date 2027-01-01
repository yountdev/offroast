import { expect, it, vi } from "vitest";

const bags = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("astro:actions", () => ({ actions: { bags } }));

import { runBagTransition } from "../../src/lib/bag-transitions";

it.each([
  ["open", "sealed", "open"],
  ["empty", "open", "empty"],
] as const)("offers no Undo when a stale page repeats %s", async (action, prevState, state) => {
  bags.update.mockResolvedValue({ data: { previous: { state, opened_on: null, emptied_on: null } } });
  const result = await runBagTransition({ id: 1, action, today: "2027-01-01", prevState });
  expect(result.toast?.undo).toBeUndefined();
});
