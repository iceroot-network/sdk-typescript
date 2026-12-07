// Preloaded into a child process (node --import): records every WebAssembly module the process
// compiles, by byte length and by how, every `.wasm` file the process reads, and every fetch. The
// program prints the record as JSON when it ends (see modules.test.mjs).

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const record = { compiled: [], read: [], fetched: [] };
globalThis.__record = record;

const length = (source) => (source instanceof WebAssembly.Module ? -1 : source.byteLength);

const OriginalModule = WebAssembly.Module;
class RecordedModule extends OriginalModule {
  constructor(bytes) {
    super(bytes);
    record.compiled.push({ how: "new", bytes: length(bytes) });
  }
}
WebAssembly.Module = RecordedModule;

for (const name of ["compile", "instantiate"]) {
  const original = WebAssembly[name].bind(WebAssembly);
  WebAssembly[name] = (source, ...rest) => {
    if (!(source instanceof OriginalModule)) {
      record.compiled.push({ how: name, bytes: length(source) });
    }
    return original(source, ...rest);
  };
}

const readFileSync = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  const text = String(path);
  if (text.endsWith(".wasm")) {
    record.read.push(text.slice(text.lastIndexOf("/") + 1));
  }
  return readFileSync(path, ...rest);
};
syncBuiltinESMExports();

globalThis.fetch = (url) => {
  record.fetched.push(String(url));
  return Promise.reject(new TypeError("no network in this test"));
};

process.on("exit", () => {
  process.stdout.write(`\n@@RECORD@@${JSON.stringify(record)}\n`);
});
