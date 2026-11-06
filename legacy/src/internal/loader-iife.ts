// Loader of the legacy module in the classic-script build (wasm-bindgen's `no-modules` target).
//
// The build script places wasm-bindgen's classic-script glue of the legacy module and this bundle in one
// function scope, where the glue defines `wasm_bindgen`. Without a source, the glue fetches the
// `.wasm` file named after the script (`iceroot-sdk-legacy.js` loads `iceroot-sdk-legacy_bg.wasm`).

import type * as Glue from "#glue-legacy/web";

import type { LegacyBindings } from "./bindings.js";
import type { WasmModuleBytes, WasmSource } from "../../../src/internal/source.js";

type NoModulesGlue = LegacyBindings & {
  (input?: { module_or_path: WasmSource }): Promise<unknown>;
  initSync: typeof Glue.initSync;
};

declare const wasm_bindgen: NoModulesGlue;

/** The module when loading the script already instantiated it; never in this build. */
export function preloadedLegacyModule(): LegacyBindings | undefined {
  return undefined;
}

/** Fetches, compiles and instantiates the legacy module. */
export async function loadLegacyModule(source?: WasmSource): Promise<LegacyBindings> {
  await (source === undefined ? wasm_bindgen() : wasm_bindgen({ module_or_path: source }));
  return wasm_bindgen;
}

/** Compiles and instantiates the legacy module synchronously from its bytes or a compiled module. */
export function loadLegacyModuleSync(module: WasmModuleBytes): LegacyBindings {
  wasm_bindgen.initSync({ module });
  return wasm_bindgen;
}
