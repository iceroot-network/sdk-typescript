/**
 * Loading the legacy module, the second WebAssembly module of the package.
 *
 * The root entry's `init()` loads the first module only; an application that makes or checks the
 * ownership proofs of Solar addresses (`@iceroot-network/sdk/legacy`) also calls
 * `await initLegacy()` once at start-up. The modules share no memory and no state, and an
 * application that never imports the legacy entry never fetches or compiles the legacy module. Contexts that cannot fetch it pass its bytes to
 * `initLegacySync` (the classic-script build ships them in `iceroot-sdk-legacy-bytes.js`). The Node build
 * loads the module when the legacy entry is imported, so both calls return at once there. Both are
 * idempotent.
 *
 * @module
 */

import { WasmLoadFailed } from "./errors.js";
import { isLegacyReady, setLegacyBindings } from "./internal/legacy-bindings.js";
import { loadLegacyModule, loadLegacyModuleSync, preloadedLegacyModule } from "./internal/legacy-loader.js";
import type { WasmModuleBytes, WasmSource } from "./internal/source.js";

export type { WasmModuleBytes, WasmSource } from "./internal/source.js";

let pending: Promise<void> | undefined;

const preloaded = preloadedLegacyModule();
if (preloaded !== undefined) {
  setLegacyBindings(preloaded);
}

/**
 * Loads the legacy module. Without `source`, the `.wasm` file shipped next to the build
 * (`iceroot_sdk_legacy_bg.wasm`) is fetched; `source` may instead be a URL, a `Request`, a `Response`,
 * the module's bytes or a compiled module, for hosts that serve the file elsewhere.
 *
 * Resolves at once when the module is already loaded. Rejects with `WasmLoadFailed` when the
 * module cannot be fetched or compiled (for example under a content security policy without
 * `'wasm-unsafe-eval'`), after which `initLegacy` may be called again.
 */
export function initLegacy(source?: WasmSource): Promise<void> {
  if (isLegacyReady()) {
    return Promise.resolve();
  }
  pending ??= loadLegacyModule(source).then(
    (bindings) => {
      setLegacyBindings(bindings);
    },
    (error: unknown) => {
      pending = undefined;
      throw new WasmLoadFailed(`the legacy WebAssembly module could not be loaded: ${describe(error)}`, error);
    },
  );
  return pending;
}

/**
 * Loads the legacy module synchronously from its bytes or a compiled module. For workers, service
 * workers and pages that cannot fetch the module. Returns at once when the module is already
 * loaded.
 */
export function initLegacySync(module: WasmModuleBytes): void {
  if (isLegacyReady()) {
    return;
  }
  try {
    setLegacyBindings(loadLegacyModuleSync(module));
  } catch (error) {
    throw new WasmLoadFailed(`the legacy WebAssembly module could not be loaded: ${describe(error)}`, error);
  }
}

/** Whether the legacy module is loaded. */
export function isLegacyInitialized(): boolean {
  return isLegacyReady();
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
