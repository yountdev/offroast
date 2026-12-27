import { expect, test, vi } from "vitest";
import rules from "../cloudflare/rules.json";
import { run } from "../scripts/cloudflare-rules.mjs";

type Phases = Record<string, { rules: object[] } | null>;
function cloudflare(live: Phases) {
  const puts: string[] = [];
  const request = async (method: string, phase: string, body?: { rules: object[] }) => {
    if (method === "PUT") {
      puts.push(phase);
      live[phase] = {
        rules: body!.rules.map((rule, i) => ({
          ...rule,
          id: `id${i}`,
          ref: `id${i}`,
          version: "1",
          last_updated: "now",
        })),
      };
    }
    return live[phase] ?? null;
  };
  return { puts, request };
}
const old = {
  ...rules.http_ratelimit[0],
  id: "a",
  version: "1",
  ratelimit: { ...rules.http_ratelimit[0].ratelimit, requests_per_period: 300 },
};

test("check reports a difference without changing anything, and apply fixes it once", async () => {
  const { puts, request } = cloudflare({ http_ratelimit: { rules: [old] } });
  const log = vi.fn();
  expect(await run("check", rules, request, log)).toBe(false);
  expect(puts).toEqual([]);
  expect(log.mock.calls.join()).toContain('"requests_per_period": 300');

  expect(await run("apply", rules, request, log)).toBe(true);
  expect(puts).toEqual(["http_request_firewall_custom", "http_ratelimit"]);
  expect(await run("check", rules, request, log)).toBe(true);
  await run("apply", rules, request, log);
  expect(puts).toHaveLength(2);
});

test("apply changes nothing when a live rule isn't in the file", async () => {
  const { puts, request } = cloudflare({
    http_ratelimit: { rules: [old] },
    http_request_firewall_custom: {
      rules: [{ description: "Block one crawler", action: "block", enabled: true, expression: "true" }],
    },
  });
  await expect(run("apply", rules, request, vi.fn())).rejects.toThrow("Block one crawler");
  expect(puts).toEqual([]);
});
