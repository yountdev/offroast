import init, { type SqlJsStatic } from "sql.js";

/** Instantiates sql.js from an already-compiled WebAssembly.Module without re-fetching or recompiling. */
export function initWithWasmModule(module: WebAssembly.Module): Promise<SqlJsStatic> {
  return new Promise<SqlJsStatic>((resolve, reject) => {
    init({
      instantiateWasm(imports, receiveInstance) {
        WebAssembly.instantiate(module, imports).then((instance) => receiveInstance(instance), reject);
        return undefined;
      },
    }).then(resolve, reject);
  });
}
