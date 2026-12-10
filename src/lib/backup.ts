import { buildExport, exportFileName } from "./db/export";
import { todayIn } from "../shared/dates";

export async function writeBackup(db: D1Database, bucket: R2Bucket, now = new Date()): Promise<string> {
  const key = `nightly/${exportFileName(todayIn(undefined, now))}`;
  const file = await buildExport(db, now);
  await bucket.put(key, JSON.stringify(file, null, 2), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    customMetadata: { bags: String(file.bags.length) },
  });
  return key;
}
