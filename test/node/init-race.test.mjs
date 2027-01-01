// Regression test for #112: a delayed async init()/initId() that resolves after initSync()/initIdSync()
// must keep the synchronously installed bindings rather than overwriting the active WASM instance.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("init() resolving after initSync() preserves sync bindings (and same for initId/initIdSync)", async () => {
  for (const spec of [
    {
      entry: "init.ts",
      asyncFn: "init",
      syncFn: "initSync",
      readyFn: "isInitialized",
      bindingsPath: "./internal/bindings.js",
      readyExport: "isReady",
      getExport: "bindings",
      loadAsyncName: "loadModule",
      loadSyncName: "loadModuleSync",
      preloadedName: "preloadedModule",
    },
    {
      entry: "id-init.ts",
      asyncFn: "initId",
      syncFn: "initIdSync",
      readyFn: "isIdInitialized",
      bindingsPath: "./internal/id-bindings.js",
      readyExport: "isIdReady",
      getExport: "idBindings",
      loadAsyncName: "loadIdModule",
      loadSyncName: "loadIdModuleSync",
      preloadedName: "preloadedIdModule",
    },
  ]) {
    let releaseAsync;
    const asyncGate = new Promise((r) => {
      releaseAsync = r;
    });
    const syncInstance = { tag: "sync", wipeStack() {} };
    const asyncInstance = { tag: "async", wipeStack() {} };

    globalThis.__initRaceHooks = {
      async load() {
        await asyncGate;
        return asyncInstance;
      },
      sync() {
        return syncInstance;
      },
    };

    const virtualEntry = `
      export * from ${JSON.stringify(join(root, "src", spec.entry))};
      export { ${spec.getExport} as getBindings } from ${JSON.stringify(join(root, "src", spec.bindingsPath))};
    `;

    const built = await esbuild.build({
      stdin: { contents: virtualEntry, resolveDir: root, loader: "ts" },
      bundle: true,
      write: false,
      format: "esm",
      plugins: [
        {
          name: "mock-wasm-loader",
          setup(build) {
            build.onResolve({ filter: /^\.\/internal\/(id-)?loader\.js$/ }, () => ({
              path: "mock-wasm-loader",
              namespace: "mock",
            }));
            build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
              contents: `
                export function ${spec.preloadedName}() { return undefined; }
                export function ${spec.loadAsyncName}() { return globalThis.__initRaceHooks.load(); }
                export function ${spec.loadSyncName}() { return globalThis.__initRaceHooks.sync(); }
              `,
              loader: "js",
            }));
          },
        },
      ],
    });

    const dataUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`;
    const mod = await import(dataUrl);

    assert.equal(mod[spec.readyFn](), false);
    const pendingAsync = mod[spec.asyncFn]();
    mod[spec.syncFn](new Uint8Array([0]));
    assert.equal(mod[spec.readyFn](), true);
    assert.equal(mod.getBindings(), syncInstance);

    releaseAsync();
    await pendingAsync;

    assert.equal(mod.getBindings(), syncInstance);
    await mod[spec.asyncFn]();
    assert.equal(mod.getBindings(), syncInstance);
  }
});
