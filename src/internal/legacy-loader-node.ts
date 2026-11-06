// Loader of the legacy module in the Node build (wasm-bindgen's `experimental-nodejs-module` target).
//
// The module is read from the package and instantiated synchronously when the legacy entry is
// imported, so `initLegacy()` and `initLegacySync()` have nothing left to do. The root entry never
// imports this file.

import * as glue from "#glue-legacy/node";

import type { LegacyBindings } from "./legacy-bindings.js";

/** The legacy module, which importing the legacy entry instantiated. */
export function preloadedLegacyModule(): LegacyBindings | undefined {
  return glue;
}

/** Returns the legacy module, which was instantiated on import; `source` is not needed. */
export function loadLegacyModule(): Promise<LegacyBindings> {
  return Promise.resolve(glue);
}

/** Returns the legacy module, which was instantiated on import. */
export function loadLegacyModuleSync(): LegacyBindings {
  return glue;
}
