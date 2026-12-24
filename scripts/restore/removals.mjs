// Reads the nightly list of removed accounts from Backblaze. offsite.sh runs it to check the list, and scrub.mjs uses it.
// Usage: node scripts/restore/removals.mjs removals.json [DUMP]
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const HASH = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;

/**
 * Refuses anything that isn't clearly a whole list, since it decides which accounts are deleted.
 * An account that was already due counts as removed, because the app doesn't let anyone cancel after that.
 * @param {string} path
 * @returns {{ made: string, removed: Set<string>, waiting: Map<string, string> }}
 */
export function readRemovals(path) {
  let list;
  try {
    list = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} isn't a whole removal list`);
  }
  if (list?.version !== 1 || !isTime(list.made) || !Array.isArray(list.removed) || !Array.isArray(list.waiting)) throw new Error(`${path} isn't a removal list`);
  if (!list.removed.every((entry) => HASH.test(entry?.id) && DATE.test(entry.date)) || !list.waiting.every((entry) => HASH.test(entry?.id) && isTime(entry.due))) {
    throw new Error(`${path} has an entry that can't be read`);
  }
  const due = list.waiting.filter((entry) => entry.due <= list.made);
  const removed = new Set([...list.removed, ...due].map(({ id }) => id));
  return { made: list.made, removed, waiting: new Map(list.waiting.filter(({ id }) => !removed.has(id)).map((entry) => [entry.id, entry.due])) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { made, removed, waiting } = readRemovals(process.argv[2]);
    const day = made.slice(0, 10);
    console.log(`Removal list from ${day}: ${removed.size} removed, ${waiting.size} waiting. Make sure it's the newest one at Backblaze.`);
    const copied = /\d{4}-\d{2}-\d{2}/.exec(process.argv[3] ?? "")?.[0];
    if (copied && day < copied) console.log(`WARNING: the list is older than the copy, which is from ${copied}. Download a newer one.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
