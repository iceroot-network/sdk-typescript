// Loader of the ID module in the browser and bundler build (wasm-bindgen's `web` target).
//
// The Node build and the classic-script build replace this file with id-loader-node.ts and
// id-loader-iife.ts at bundle time; all three export the same names. Only the ID entry reaches
// these files, so a client that never imports it never names the ID module's files.

import initGlue, { initSync as initGlueSync } from "#glue-id/web";
import * as glue from "#glue-id/web";

import type { IdBindings } from "./id-bindings.js";
import type { WasmModuleBytes, WasmSource } from "./source.js";

/** The module when importing the build already instantiated it; never in this build. */
export function preloadedIdModule(): IdBindings | undefined {
  return undefined;
}

/**
 * Fetches, compiles and instantiates the ID module. Without `source`, the `.wasm` file next to the
 * build's JavaScript is fetched.
 */
export async function loadIdModule(source?: WasmSource): Promise<IdBindings> {
  await (source === undefined ? initGlue() : initGlue({ module_or_path: source }));
  return glue;
}

/** Compiles and instantiates the ID module synchronously from its bytes or a compiled module. */
export function loadIdModuleSync(module: WasmModuleBytes): IdBindings {
  initGlueSync({ module });
  return glue;
}
