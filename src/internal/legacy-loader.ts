// Loader of the legacy module in the browser and bundler build (wasm-bindgen's `web` target).
//
// The Node build and the classic-script build replace this file with legacy-loader-node.ts and
// legacy-loader-iife.ts at bundle time; all three export the same names. Only the legacy entry reaches
// these files, so a client that never imports it never names the legacy module's files.

import initGlue, { initSync as initGlueSync } from "#glue-legacy/web";
import * as glue from "#glue-legacy/web";

import type { LegacyBindings } from "./legacy-bindings.js";
import type { WasmModuleBytes, WasmSource } from "./source.js";

/** The module when importing the build already instantiated it; never in this build. */
export function preloadedLegacyModule(): LegacyBindings | undefined {
  return undefined;
}

/**
 * Fetches, compiles and instantiates the legacy module. Without `source`, the `.wasm` file next to the
 * build's JavaScript is fetched.
 */
export async function loadLegacyModule(source?: WasmSource): Promise<LegacyBindings> {
  await (source === undefined ? initGlue() : initGlue({ module_or_path: source }));
  return glue;
}

/** Compiles and instantiates the legacy module synchronously from its bytes or a compiled module. */
export function loadLegacyModuleSync(module: WasmModuleBytes): LegacyBindings {
  initGlueSync({ module });
  return glue;
}
