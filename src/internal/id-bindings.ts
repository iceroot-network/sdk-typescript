// The exports of the second WebAssembly module (the IceRoot chain's own formats), once its loader
// has instantiated it. This file is the counterpart of bindings.ts for that module: it holds
// nothing of the first module, and the first module's file holds nothing of this one.

import type * as Glue from "#glue-id/web";

import { SdkNotInitialized } from "../errors.js";
import { fromBindingError } from "./bindings.js";

/** The functions and classes of the module, without the loader functions. */
export type IdBindings = Omit<typeof Glue, "default" | "initSync">;

/** A network profile of the Rust core, in this module's own memory. */
export type IdProfileHandle = Glue.ProfileHandle;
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
/** A swap offer with no signature yet. */
export type IdOfferHandle = Glue.IdOffer;
/** A swap offer with its maker's witness. */
export type IdSignedOfferHandle = Glue.IdSignedOffer;
/** One prepared call of the node API (version 2). */
export type IdCallHandle = Glue.IdCall;
/** The state of one relay of the node API (version 2). */
export type IdSessionHandle = Glue.IdSession;

/** The wait for a transaction to be final. */
export type IdFinalityWaitHandle = Glue.IdFinalityWait;

/** The state of one indexer of the node API (version 2). */
export type IdIndexerSessionHandle = Glue.IdIndexerSession;
/** One connection of the indexer's event stream. */
export type IdIndexerStreamHandle = Glue.IdIndexerStream;

let current: IdBindings | undefined;

/** Records the instantiated ID module. */
export function setIdBindings(bindings: IdBindings): void {
  current = bindings;
}

/** Whether the ID module is instantiated. */
export function isIdReady(): boolean {
  return current !== undefined;
}

/** The ID module's exports; throws `SdkNotInitialized` before `initId`. */
export function idBindings(): IdBindings {
  if (current === undefined) {
    throw new SdkNotInitialized(
      "the ID module is not loaded: call initId() or initIdSync() from @iceroot-network/sdk/id before any other function of it",
    );
  }
  return current;
}

/**
 * Calls `f` and turns module errors into SDK errors, as `call` does for the first module, and
 * overwrites the ID module's own stack with zeros afterwards (its frames hold the copies of the
 * seeds, phrases and signing state that hashing, key derivation and signing leave).
 */
export function idCall<T>(f: (bindings: IdBindings) => T): T {
  const module = idBindings();
  try {
    return f(module);
  } catch (error) {
    throw fromBindingError(error);
  } finally {
    module.wipeStack();
  }
}
