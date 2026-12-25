import { loadCollection } from "../lib/db/bags";
import { bagsWithNote } from "../lib/db/notes";
import { listOptions } from "../lib/db/options";

export async function loadHistory(db: D1Database, userId: number, day: string, search = "") {
  const q = (new URLSearchParams(search).get("q") ?? "").trim();
  const [{ bags: all, settings }, options, inNotes] = await Promise.all([loadCollection(db, userId, day, "all"), listOptions(db, userId), q ? bagsWithNote(db, userId, q) : new Set<number>()]);

  return { all, options, settings, inNotes };
}
