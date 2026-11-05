// Loader of the ID module in the Node build (wasm-bindgen's `experimental-nodejs-module` target).
//
// The module is read from the package and instantiated synchronously when the ID entry is
// imported, so `initId()` and `initIdSync()` have nothing left to do. The root entry never
// imports this file.

import * as glue from "#glue-id/node";

import type { IdBindings } from "./id-bindings.js";

/** The ID module, which importing the ID entry instantiated. */
export function preloadedIdModule(): IdBindings | undefined {
  return glue;
}

/** Returns the ID module, which was instantiated on import; `source` is not needed. */
export function loadIdModule(): Promise<IdBindings> {
  return Promise.resolve(glue);
}

/** Returns the ID module, which was instantiated on import. */
export function loadIdModuleSync(): IdBindings {
  return glue;
}
