// Loader of the ID module in the classic-script build (wasm-bindgen's `no-modules` target).
//
// The build script places wasm-bindgen's classic-script glue of the ID module and this bundle in one
// function scope, where the glue defines `wasm_bindgen`. Without a source, the glue fetches the
// `.wasm` file named after the script (`iceroot-sdk-id.js` loads `iceroot-sdk-id_bg.wasm`).

import type * as Glue from "#glue-id/web";

import type { IdBindings } from "./id-bindings.js";
import type { WasmModuleBytes, WasmSource } from "./source.js";

type NoModulesGlue = IdBindings & {
  (input?: { module_or_path: WasmSource }): Promise<unknown>;
  initSync: typeof Glue.initSync;
};

declare const wasm_bindgen: NoModulesGlue;

/** The module when loading the script already instantiated it; never in this build. */
export function preloadedIdModule(): IdBindings | undefined {
  return undefined;
}

/** Fetches, compiles and instantiates the ID module. */
export async function loadIdModule(source?: WasmSource): Promise<IdBindings> {
  await (source === undefined ? wasm_bindgen() : wasm_bindgen({ module_or_path: source }));
  return wasm_bindgen;
}

/** Compiles and instantiates the ID module synchronously from its bytes or a compiled module. */
export function loadIdModuleSync(module: WasmModuleBytes): IdBindings {
  wasm_bindgen.initSync({ module });
  return wasm_bindgen;
}
