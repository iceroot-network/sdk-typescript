// The WebAssembly module's exports, once a loader has instantiated it.

import type * as Glue from "#glue/web";

import { IceRootError, SdkNotInitialized } from "../errors.js";
import { errorFromCode } from "./error-codes.js";

/** The functions and classes of the module, without the loader functions. */
export type Bindings = Omit<typeof Glue, "default" | "initSync">;

/** A secret key held in WebAssembly memory, with its profile. */
export type KeyHandle = Glue.KeyHandle;
/** A Solar key held in WebAssembly memory, for ownership proofs. */
export type SolarKeyHandle = Glue.SolarKeyHandle;
/** A network profile of the Rust core. */
export type ProfileHandle = Glue.ProfileHandle;
/** A loaded chain of the Rust core. */
export type ChainHandle = Glue.ChainHandle;
/** A draft of the Rust core. */
export type DraftHandle = Glue.DraftHandle;
/** A signed transaction of the Rust core. */
export type SignedHandle = Glue.SignedHandle;
/** A prepared call of the node API client. */
export type ApiCall = Glue.ApiCall;
/** A submission planned within the pool's limits. */
export type SubmitPlanHandle = Glue.SubmitPlanHandle;
/** The node's request allowance. */
export type RequestBudgetHandle = Glue.RequestBudgetHandle;

/** An ML-DSA-65 key of the IceRoot chain's formats, held in WebAssembly memory. */
export type IdKeyHandle = Glue.IdKeyHandle;
/** The IceRoot chain an ID profile is bound to. */
export type IdChainHandle = Glue.IdChain;
/** The ceremony of a genesis block. */
export type CeremonyHandle = Glue.CeremonyHandle;
/** The fee floor's values of the IceRoot chain. */
export type IdFeeScheduleHandle = Glue.IdFeeSchedule;
/** The builder of the IceRoot chain's transactions of one account at one nonce. */
export type IdBuilderHandle = Glue.IdBuilder;
/** A transaction of the IceRoot chain, built and ready to sign. */
export type IdDraftHandle = Glue.IdDraft;
/** A signed transaction of the IceRoot chain. */
export type IdSignedHandle = Glue.IdSigned;
/** The holder's signed permission for a name claim. */
export type IdAuthorizationHandle = Glue.IdAuthorization;
/** One prepared call of the node API (version 2). */
export type IdCallHandle = Glue.IdCall;
/** The state of one relay of the node API (version 2). */
export type IdSessionHandle = Glue.IdSession;

let current: Bindings | undefined;

/** Records the instantiated module. */
export function setBindings(bindings: Bindings): void {
  current = bindings;
}

/** Whether the module is instantiated. */
export function isReady(): boolean {
  return current !== undefined;
}

/** The module's exports; throws `SdkNotInitialized` before initialization. */
export function bindings(): Bindings {
  if (current === undefined) {
    throw new SdkNotInitialized();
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
  const details: Record<string, unknown> = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return errorFromCode(error.name, error.message, details);
}

/**
 * Calls `f` and turns module errors into SDK errors. Afterwards the module's stack is overwritten
 * with zeros: it lives in WebAssembly memory, and hashing, key derivation, signing and decryption
 * leave copies of secrets in the frames they used.
 */
export function call<T>(f: (bindings: Bindings) => T): T {
  const module = bindings();
  try {
    return f(module);
  } catch (error) {
    throw fromBindingError(error);
  } finally {
    module.wipeStack();
  }
}

/** Parses JSON the module wrote. */
export function parse<T>(json: string): T {
  return JSON.parse(json) as T;
}
