// The exports of the legacy WebAssembly module (the ownership proofs of Solar addresses), once its
// loader has instantiated it. It holds nothing of the main package's modules, and theirs hold
// nothing of this one.

import type * as Glue from "#glue-legacy/web";

import { IceRootError, SdkNotInitialized, type ErrorDetails } from "../errors.js";
import { errorFromCode } from "./error-codes.js";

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
      "the legacy module is not loaded: call initLegacy() or initLegacySync() from @iceroot-network/sdk-legacy before any other function of it",
    );
  }
  return current;
}

/**
 * The SDK error for an error thrown by the module. The module names each error with the Rust
 * core's stable code and puts its structured fields in `details`; anything else is returned
 * unchanged.
 */
export function fromBindingError(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof IceRootError) {
    return error;
  }
  const raw: unknown = (error as Error & { details?: unknown }).details;
  if (raw === undefined) {
    // Not an error the module made (for example a JavaScript TypeError).
    return error;
  }
  const details: ErrorDetails = typeof raw === "object" && raw !== null ? (raw as ErrorDetails) : {};
  return errorFromCode(error.name, error.message, details);
}

/** Parses JSON the module wrote. */
export function parse<T>(json: string): T {
  return JSON.parse(json) as T;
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
