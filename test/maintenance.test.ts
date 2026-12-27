import { beforeEach, expect, test, vi } from "vitest";
import { inMaintenance, maintenanceResponse } from "../src/lib/maintenance";
import backupWorker, { BackupWorkflow } from "../workers/backup/index";
import worker from "../src/worker";
import { appConfig, backupConfig, text } from "./helpers/config";

const { handle } = vi.hoisted(() => ({ handle: vi.fn(async () => new Response("app")) }));
vi.mock("@astrojs/cloudflare/handler", () => ({ handle }));
vi.mock("cloudflare:workers", () => ({ env: {}, WorkflowEntrypoint: class {} }));

/** Any use of a binding fails the test. */
const untouched = (extra: object) =>
  new Proxy(extra, {
    get: (target, name) => {
      if (name in target) return target[name as keyof typeof target];
      throw new Error(`Used ${String(name)}`);
    },
    has: (target, name) => name in target,
  }) as never;
const ctx = { waitUntil: vi.fn() } as never;
const visit = (path: string, env: never, init?: RequestInit) =>
  worker.fetch(new Request(`https://a.example${path}`, init) as never, env, ctx) as Promise<Response>;

beforeEach(() => void handle.mockClear());

test.each(["/", "/login", "/help", "/bags/1"])(
  "%s shows the maintenance page without using the database or saved copies",
  async (path) => {
    const res = await visit(path, untouched({ MAINTENANCE: "1" }), { headers: { Cookie: "__Host-session=x" } });
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("600");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.has("Set-Cookie")).toBe(false);
    expect(await res.text()).toContain("Down for maintenance");
    expect(handle).not.toHaveBeenCalled();
  },
);

test("apps and web actions get errors they can read", async () => {
  const api = maintenanceResponse(new Request("https://a.example/api/v1/bags"));
  expect(api.status).toBe(503);
  expect(await api.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });
  const action = maintenanceResponse(new Request("https://a.example/_actions/bags.create/", { method: "POST" }));
  expect(action.status).toBe(503);
  expect(await action.json()).toMatchObject({ type: "AstroActionError", code: "SERVICE_UNAVAILABLE" });
});

test("scheduled jobs in both Workers stop", async () => {
  const waitUntil = vi.fn();
  for (const cron of ["0 8 * * *", "0 * * * *"])
    await worker.scheduled({ cron, scheduledTime: 0 } as never, untouched({ MAINTENANCE: "1" }), {
      waitUntil,
    } as never);
  expect(waitUntil).not.toHaveBeenCalled();
  for (const cron of ["30 7 * * *", "15 * * * *"])
    await backupWorker.scheduled({ cron, scheduledTime: 0 } as never, untouched({ MAINTENANCE: "1" }));
});

test("anything but 1 leaves the app running", async () => {
  for (const MAINTENANCE of [undefined, "", "0"]) expect(inMaintenance({ MAINTENANCE })).toBe(false);
  const res = await visit("/bags/1", { MAINTENANCE: "0" } as never);
  expect(await res.text()).toBe("app");
});

// Either value has to pass, or the change that turns maintenance on couldn't be deployed.
test("both Workers have the switch, and it matches", () => {
  const values = [appConfig(), backupConfig()].map((worker) => text(worker, "MAINTENANCE"));
  expect(values[0]).toMatch(/^[01]$/);
  expect(values[1]).toBe(values[0]);
});

test("a backup that was already running saves nothing", async () => {
  const run = async (MAINTENANCE: string) => {
    const env = untouched({
      MAINTENANCE,
      ACCOUNT_ID: "a",
      DATABASE_ID: "d",
      D1_EXPORT_TOKEN: "t",
      DUMPS: { head: async () => null },
    });
    const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), { env });
    const step = { do: async (_name: string, ...rest: unknown[]) => (rest.at(-1) as () => unknown)() };
    return flow.run({ timestamp: new Date(0) } as never, step as never);
  };
  const request = vi.fn(async () => new Response("", { status: 500 }));
  vi.stubGlobal("fetch", request);
  try {
    await run("1");
    expect(request).not.toHaveBeenCalled();
    // Without maintenance the same run does try, then emails about the failure.
    await expect(run("0")).rejects.toThrow("Used EMAIL");
    expect(request).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
