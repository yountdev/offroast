import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { checkOffsite, findProblems, readFiles, type StoredFile } from "../src/lib/offsite-check";
import { localD1 } from "./helpers/d1";

const DAY = 86_400_000;
const NOW = Date.parse("2027-02-10T08:00:00Z");

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
  await d1.db.prepare("UPDATE users SET email = 'owner@example.com' WHERE id = 1").run();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const file = (fileName: string, age: number, lock = 85, mode: string | null = "compliance"): StoredFile => ({
  action: "upload",
  fileName,
  uploadTimestamp: NOW - age * DAY,
  fileRetention: {
    isClientAuthorizedToRead: true,
    value: { mode, retainUntilTimestamp: mode ? NOW + (lock - age) * DAY : null },
  },
});
const copy = (age: number, lock?: number, mode?: string | null) =>
  ["db.sql.gz.age", "manifest.json.age"].map((name) => file(`copy-${age}/${name}`, age, lock, mode));

const list = (age: number, lock?: number, mode?: string | null) =>
  file(`removals/day-${age}.removals.json.age`, age, lock, mode);

test("a recent, locked copy is fine, along with older ones", () => {
  expect(findProblems([list(1), ...copy(9), ...copy(40), ...copy(88)], NOW)).toEqual([]);
});

test("notices a missing, unfinished or late copy", () => {
  expect(findProblems([list(1)], NOW)).toEqual(["Backblaze has no finished copy."]);
  expect(findProblems([list(1), file("new/db.sql.gz.age", 1)], NOW)).toEqual(["Backblaze has no finished copy."]);
  expect(findProblems([list(1), ...copy(36)], NOW)[0]).toContain("The newest copy is from 2027-01-05");
});

test("notices files that aren't locked, or are locked for the wrong time", () => {
  for (const files of [
    copy(9, 85, null),
    copy(9, 1),
    copy(9, 850),
    copy(9, 85, "governance"),
    copy(9, 80),
    copy(9, 83.9),
    copy(9, 86.1),
  ])
    expect(findProblems([list(1), ...files], NOW)[0]).toContain("85 days: 2.");
  expect(findProblems([list(1), ...copy(9, 84.5), ...copy(8, 85.5)], NOW)).toEqual([]);
  const unreadable = copy(9).map((f) => ({ ...f, fileRetention: { isClientAuthorizedToRead: false, value: null } }));
  expect(findProblems([list(1), ...unreadable], NOW)[0]).toContain("aren't locked");
});

test("notices files kept past the promise on the privacy page", () => {
  expect(findProblems([list(1), ...copy(9), ...copy(90)], NOW)[0]).toContain("more than 89 days old: 2.");
});

test("notices a missing, late or unlocked removal list, and never takes one for a copy", () => {
  expect(findProblems(copy(1), NOW)).toEqual(["Backblaze has no list of removed accounts."]);
  expect(findProblems([...copy(1), list(3), list(4)], NOW)).toEqual([]);
  expect(findProblems([...copy(1), list(3.1), list(9)], NOW)).toEqual([
    expect.stringContaining("The newest list of removed accounts is from 2027-02-07"),
  ]);
  for (const bad of [list(1, 85, null), list(1, 1), list(1, 100)])
    expect(findProblems([...copy(1), list(2), bad], NOW)).toEqual([
      expect.stringContaining("list of removed accounts isn't locked"),
    ]);
  expect(findProblems([...copy(1), list(1), list(90)], NOW)).toEqual([
    expect.stringContaining("more than 89 days old: 1."),
  ]);
  expect(findProblems([list(1)], NOW)).toEqual(["Backblaze has no finished copy."]);
});

const nights = async (reads: (() => Promise<StoredFile[]>)[], env = {}) => {
  const notify = vi.fn(async (_to: string, _subject: string, _text: string) => {});
  const sent: number[] = [];
  for (const [night, read] of reads.entries()) {
    await checkOffsite({ DB: d1.db, OFFSITE: "1", ...env }, notify, NOW + night * DAY, read);
    if (notify.mock.calls.length > sent.length) sent.push(night);
  }
  return { sent, notify };
};
const none = async () => [];
// Still recent on the last of these nights.
const good = async () => [list(-8), ...copy(1)];
const down = async () => Promise.reject(new Error("HTTP 503"));

test("emails the owner about a problem, then weekly until it's fixed", async () => {
  const { sent, notify } = await nights([...Array(9).fill(none), good, none]);
  expect(sent).toEqual([0, 7, 10]);
  expect(notify.mock.calls[0]![0]).toBe("owner@example.com");
});

test("waits for a second failed check before emailing", async () => {
  expect((await nights([down, good, down, down])).sent).toEqual([3]);
});

test("one failed check doesn't restart the weekly emails", async () => {
  expect((await nights([none, down, none, none])).sent).toEqual([0]);
});

test("an email that couldn't be sent is tried again the next night", async () => {
  const env = { DB: d1.db, OFFSITE: "1" };
  await expect(checkOffsite(env, async () => Promise.reject(new Error("mail")), NOW, none)).rejects.toThrow("mail");
  const notify = vi.fn(async () => {});
  await checkOffsite(env, notify, NOW + DAY, none);
  expect(notify).toHaveBeenCalledOnce();
});

test("does nothing while it's off", async () => {
  const read = vi.fn(none);
  await nights([read], { OFFSITE: "0" });
  expect(read).not.toHaveBeenCalled();
});

const answers = (capabilities: string[]) =>
  vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/b2_authorize_account"))
      return Response.json({
        authorizationToken: "t",
        apiInfo: { storageApi: { apiUrl: "https://b2.test", allowed: { capabilities, buckets: [{ id: "bucket" }] } } },
      });
    return Response.json(
      JSON.parse(init.body as string).startFileName
        ? { files: copy(2), nextFileName: null, nextFileId: null }
        : { files: copy(1), nextFileName: "n", nextFileId: "i" },
    );
  }) as unknown as typeof fetch;
const config = { DB: null as never, B2_BUCKET_ID: "bucket", B2_CHECK_KEY_ID: "id", B2_CHECK_KEY: "k" };

test("reads every page, with a key that can only list", async () => {
  const req = answers(["readFileRetentions", "listFiles"]) as typeof fetch & ReturnType<typeof vi.fn>;
  expect(await readFiles(config, req)).toHaveLength(4);
  for (const call of req.mock.calls) {
    expect((call[1] as RequestInit | undefined)?.signal).toBeInstanceOf(AbortSignal);
  }
  await expect(readFiles(config, answers(["readFileRetentions", "listFiles", "readFiles"]))).rejects.toThrow(
    "should only have",
  );
  await expect(readFiles({ ...config, B2_CHECK_KEY: undefined })).rejects.toThrow("isn't set");
});

test("counts a Backblaze timeout as a failed night and alerts on the second timeout", async () => {
  const timeoutRequest = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as unknown as typeof fetch;
  const read = () => readFiles(config, timeoutRequest);
  const { sent, notify } = await nights([read, read]);
  expect(sent).toEqual([1]);
  expect(notify.mock.calls[0]![2]).toContain("2 nights in a row");
  expect(notify.mock.calls[0]![2]).toContain("aborted due to timeout");
  const saved = await d1.db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'offsite_watchdog'")
    .first<string>("value");
  expect(JSON.parse(saved!).failures).toBe(2);
});

test("recovers cleanly from malformed JSON or wrong-typed state in offsite_watchdog", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const bad of [
      "{not valid json",
      "null",
      "[]",
      JSON.stringify({ failures: "two", alertedAt: 0 }),
      JSON.stringify({ failures: 0, alertedAt: "never" }),
      JSON.stringify({ failures: -1, alertedAt: 0 }),
    ]) {
      errSpy.mockClear();
      await d1.db
        .prepare(
          "INSERT INTO settings (user_id, key, value) VALUES (0, 'offsite_watchdog', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
        )
        .bind(bad)
        .run();
      const notify = vi.fn(async () => {});
      await expect(checkOffsite({ DB: d1.db, OFFSITE: "1" }, notify, NOW, good)).resolves.toBeUndefined();
      expect(errSpy).toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
      const saved = await d1.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'offsite_watchdog'")
        .first<string>("value");
      expect(JSON.parse(saved!)).toEqual({ failures: 0, alertedAt: 0 });
    }
  } finally {
    errSpy.mockRestore();
  }
});
