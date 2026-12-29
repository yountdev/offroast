import type { DataContext } from "../actions/definitions";
import { installDemo, type actions } from "../lib/client";
import { OWNER_ID } from "../lib/auth/users";
import { localToday } from "../shared/dates";
import { StaleDemoError, type open } from "./database";

const GROUPS = ["bags", "notes", "options", "stats", "settings", "pricing"] as const;
const READ_ACTIONS = new Set([
  "get",
  "list",
  "rest",
  "orders",
  "ordersPage",
  "orderChoices",
  "getOrder",
  "subscriptions",
]);

type Definitions = typeof import("../actions/definitions").definitions;
type DefinitionEntry = {
  input?: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: unknown } | { success: false; error: { issues: { message: string }[] } };
  };
  handler: (input: never, ctx: DataContext) => Promise<unknown>;
};

export async function loadActionDefinitions(): Promise<Definitions> {
  const { z } = await import("astro/zod");
  // Avoid Zod's eval probe under the demo's script policy.
  z.config({ jitless: true });
  return (await import("../actions/definitions")).definitions;
}

export function connect(
  store: Awaited<ReturnType<typeof open>>,
  loadDefinitions: () => Promise<Definitions> = loadActionDefinitions,
) {
  const unavailable = async () => ({ ok: false as const, reason: "Product photos are unavailable in the demo." });
  let pending: Promise<Definitions> | undefined;
  const getDefinitions = () => {
    if (!pending) {
      pending = loadDefinitions().catch((error) => {
        pending = undefined;
        throw error;
      });
    }
    return pending;
  };
  const groupProxy = (name: (typeof GROUPS)[number]) =>
    new Proxy<Record<string, (input?: unknown) => Promise<{ data: unknown } | { error: { message: string } }>>>(
      {},
      {
        get(_target, key) {
          if (typeof key !== "string" || key === "then") return undefined;
          return async (input: unknown) => {
            try {
              const defs = await getDefinitions();
              const group = defs[name] as Record<string, DefinitionEntry>;
              const def = Object.hasOwn(group, key) ? group[key] : undefined;
              if (!def) throw new Error(`Unknown action: ${name}.${key}`);
              const parsed = def.input?.safeParse(input);
              if (parsed && !parsed.success) throw new Error(parsed.error.issues[0].message);
              const run = (db: D1Database) => {
                const remove = async (photoKey: string) => {
                  await db.prepare("DELETE FROM photos WHERE key=?").bind(photoKey).run();
                };
                const ctx: DataContext = {
                  db,
                  userId: OWNER_ID,
                  today: localToday,
                  images: {
                    scrape: unavailable,
                    listUrls: unavailable,
                    storeFromUrl: unavailable,
                    async remove(db, userId, id, photoKey) {
                      await db
                        .prepare("UPDATE bags SET image_key=NULL WHERE user_id=? AND id=?")
                        .bind(userId, id)
                        .run();
                      if (photoKey) await remove(photoKey);
                    },
                  },
                };
                return def.handler(parsed?.data as never, ctx);
              };
              const data = READ_ACTIONS.has(key) ? await run(store.db) : await store.write<unknown>(run);
              return { data };
            } catch (error) {
              return { error: { message: error instanceof Error ? error.message : "Unable to save changes." } };
            }
          };
        },
      },
    );
  const local = Object.fromEntries(GROUPS.map((name) => [name, groupProxy(name)]));
  installDemo(local as unknown as typeof actions, async (id, file) => {
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type) || file.size > 5 * 1024 * 1024)
      return new Response("Choose an image under 5 MB.", { status: 400 });
    try {
      const key = "upload-" + id;
      await store.write(async (db) => {
        await db
          .prepare("INSERT OR REPLACE INTO photos VALUES(?,?,?)")
          .bind(key, new Uint8Array(await file.arrayBuffer()), file.type)
          .run();
        await db
          .prepare("UPDATE bags SET image_key=?, image_scrape_error=NULL WHERE user_id=? AND id=?")
          .bind(key, OWNER_ID, id)
          .run();
      });
      return Response.json({ image_key: key });
    } catch (error) {
      if (error instanceof StaleDemoError) return new Response(error.message, { status: 409 });
      return new Response("Could not store this photo in your browser.", { status: 500 });
    }
  });
}
