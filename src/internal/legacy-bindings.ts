// The exports of the third WebAssembly module (the legacy proof package: the ownership proofs of
// Solar addresses), once its loader has instantiated it. It holds nothing of the other two
// modules, and theirs hold nothing of this one.

import type * as Glue from "#glue-legacy/web";

import { SdkNotInitialized } from "../errors.js";
import { fromBindingError } from "./bindings.js";

/** The functions and classes of the module, without the loader functions. */
export type LegacyBindings = Omit<typeof Glue, "default" | "initSync">;

/** A Solar key held in WebAssembly memory, for ownership proofs. */
export type SolarKeyHandle = Glue.SolarKeyHandle;

let current: LegacyBindings | undefined;

/** Records the instantiated legacy module. */
export function setLegacyBindings(bindings: LegacyBindings): void {
  current = bindings;
}

/** Whether the legacy module is instantiated. */
export function isLegacyReady(): boolean {
  return current !== undefined;
}

/** The legacy module's exports; throws `SdkNotInitialized` before `initLegacy`. */
export function legacyBindings(): LegacyBindings {
  if (current === undefined) {
    throw new SdkNotInitialized(
      "the legacy module is not loaded: call initLegacy() or initLegacySync() from @iceroot-network/sdk/legacy before any other function of it",
    );
  }
  return current;
}

/**
 * Calls `f` and turns module errors into SDK errors, and overwrites the legacy module's own
 * stack with zeros afterwards (its frames hold the copies of passphrases and signing state that
 * hashing and signing leave).
 */
export function legacyCall<T>(f: (bindings: LegacyBindings) => T): T {
  const module = legacyBindings();
  try {
    return f(module);
  } catch (error) {
    throw fromBindingError(error);
  } finally {
    module.wipeStack();
  }
}
