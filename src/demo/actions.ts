import { definitions, type DataContext } from "../actions/definitions";
import { installDemo, type actions } from "../lib/client";
import { OWNER_ID } from "../lib/auth/users";
import { localToday } from "../shared/dates";
import { StaleDemoError, type open } from "./database";

export function connect(store: Awaited<ReturnType<typeof open>>) {
  const unavailable = async () => ({ ok: false as const, reason: "Product photos are unavailable in the demo." });
  const local = Object.fromEntries(
    Object.entries(definitions).map(([name, group]) => [
      name,
      Object.fromEntries(
        Object.entries(group).map(([key, def]) => [
          key,
          async (input: unknown) => {
            try {
              const parsed = def.input?.safeParse(input);
              if (parsed && !parsed.success) throw new Error(parsed.error.issues[0].message);
              const run = (db: D1Database) => {
                const remove = async (key: string) => {
                  await db.prepare("DELETE FROM photos WHERE key=?").bind(key).run();
                };
                const ctx: DataContext = {
                  db,
                  userId: OWNER_ID,
                  today: localToday,
                  images: {
                    scrape: unavailable,
                    listUrls: unavailable,
                    storeFromUrl: unavailable,
                    delete: remove,
                    async remove(db, userId, id, key) {
                      await db.prepare("UPDATE bags SET image_key=NULL WHERE user_id=? AND id=?").bind(userId, id).run();
                      if (key) await remove(key);
                    },
                  },
                };
                return def.handler(parsed?.data as never, ctx);
              };
              const data = ["get", "list", "rest", "orders", "getOrder", "subscriptions"].includes(key) ? await run(store.db) : await store.write<unknown>(run);
              return { data };
            } catch (error) {
              return { error: { message: error instanceof Error ? error.message : "Unable to save changes." } };
            }
          },
        ]),
      ),
    ]),
  );
  installDemo(local as typeof actions, async (id, file) => {
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type) || file.size > 5 * 1024 * 1024)
      return new Response("Choose an image under 5 MB.", { status: 400 });
    try {
      const key = "upload-" + id;
      await store.write(async (db) => {
        await db
          .prepare("INSERT OR REPLACE INTO photos VALUES(?,?,?)")
          .bind(key, new Uint8Array(await file.arrayBuffer()), file.type)
          .run();
        await db.prepare("UPDATE bags SET image_key=? WHERE user_id=? AND id=?").bind(key, OWNER_ID, id).run();
      });
      return Response.json({ image_key: key });
    } catch (error) {
      if (error instanceof StaleDemoError) return new Response(error.message, { status: 409 });
      return new Response("Could not store this photo in your browser.", { status: 500 });
    }
  });
}
