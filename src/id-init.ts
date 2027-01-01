/**
 * Loading the ID module, the second WebAssembly module of the package.
 *
 * The root entry's `init()` loads the first module only; an application that uses the IceRoot
 * chain's own formats (`@iceroot-network/sdk/id`) also calls `await initId()` once at start-up.
 * The two modules share no memory and no state, and an application that never imports the ID
 * entry never fetches or compiles the ID module. Contexts that cannot fetch it pass its bytes to
 * `initIdSync` (the classic-script build ships them in `iceroot-sdk-id-bytes.js`). The Node build
 * loads the module when the ID entry is imported, so both calls return at once there. Both are
 * idempotent.
 *
 * @module
 */

import { WasmLoadFailed } from "./errors.js";
import { isIdReady, setIdBindings } from "./internal/id-bindings.js";
import { loadIdModule, loadIdModuleSync, preloadedIdModule } from "./internal/id-loader.js";
import type { WasmModuleBytes, WasmSource } from "./internal/source.js";

export type { WasmModuleBytes, WasmSource } from "./internal/source.js";

let pending: Promise<void> | undefined;

const preloaded = preloadedIdModule();
if (preloaded !== undefined) {
  setIdBindings(preloaded);
}

/**
 * Loads the ID module. Without `source`, the `.wasm` file shipped next to the build
 * (`iceroot_sdk_id_bg.wasm`) is fetched; `source` may instead be a URL, a `Request`, a `Response`,
 * the module's bytes or a compiled module, for hosts that serve the file elsewhere.
 *
 * Resolves at once when the module is already loaded. Rejects with `WasmLoadFailed` when the
 * module cannot be fetched or compiled (for example under a content security policy without
 * `'wasm-unsafe-eval'`), after which `initId` may be called again.
 */
export function initId(source?: WasmSource): Promise<void> {
  if (isIdReady()) {
    return Promise.resolve();
  }
  pending ??= loadIdModule(source).then(
    (bindings) => {
      if (!isIdReady()) {
        setIdBindings(bindings);
      }
    },
    (error: unknown) => {
      pending = undefined;
      throw new WasmLoadFailed(`the ID WebAssembly module could not be loaded: ${describe(error)}`, error);
    },
  );
  return pending;
}

/**
 * Loads the ID module synchronously from its bytes or a compiled module. For workers, service
 * workers and pages that cannot fetch the module. Returns at once when the module is already
 * loaded.
 */
export function initIdSync(module: WasmModuleBytes): void {
  if (isIdReady()) {
    return;
  }
  try {
    setIdBindings(loadIdModuleSync(module));
    pending = undefined;
  } catch (error) {
    throw new WasmLoadFailed(`the ID WebAssembly module could not be loaded: ${describe(error)}`, error);
  }
}

/** Whether the ID module is loaded. */
export function isIdInitialized(): boolean {
  return isIdReady();
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
