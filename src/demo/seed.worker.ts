import init from "sql.js";
import { populate } from "./seed";

self.onmessage = async ({ data }: MessageEvent<{ wasm: string; today: string }>) => {
  try {
    const SQL = await init({ locateFile: () => data.wasm });
    const sql = new SQL.Database();
    populate(sql, data.today);
    const bytes = sql.export();
    sql.close();
    self.postMessage(bytes, { transfer: [bytes.buffer] });
  } catch {
    self.postMessage(null);
  }
};
