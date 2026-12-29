import init from "sql.js";
import { populate } from "./seed";
import { initWithWasmModule } from "./wasm";

type SeedMessage = {
  today: string;
  module?: WebAssembly.Module;
  wasm?: string;
};

self.onmessage = async ({ data }: MessageEvent<SeedMessage>) => {
  try {
    const SQL = data.module ? await initWithWasmModule(data.module) : await init({ locateFile: () => data.wasm ?? "" });
    const sql = new SQL.Database();
    populate(sql, data.today);
    const bytes = sql.export();
    sql.close();
    self.postMessage(bytes, { transfer: [bytes.buffer] });
  } catch {
    self.postMessage(null);
  }
};
