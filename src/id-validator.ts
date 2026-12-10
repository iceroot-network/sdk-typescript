/**
 * The validator's own builders of {@link IdBuilder}: `shareDeclare`, `validatorRegister`,
 * `validatorUpdate` and `validatorResign`, and the proofs of the keys of a validator (`prove` for the
 * roles `consensus` and `node`, which the module itself makes).
 *
 * This file is in the Node build of `@iceroot-network/sdk/id` only (the SDKs and a validator's own
 * tools). The browser's builds (the web entry for bundlers, the classic scripts) are made from
 * `id-validator-none.ts` instead and hold none of this code: their WebAssembly module is built
 * without the validator's builders (the cargo feature `validator-builders`) and their JavaScript has
 * no such method. A browser or a phone wallet does not register, update or resign a validator and
 * does not declare a reward share; the desktop wallet does so through the Tauri entry's
 * `IdWallet`.
 *
 * @module
 */

import type { IdBuilder as NodeIdBuilder } from "#glue-id/node";

import type { IdDraft, ProvenKey } from "./id.js";
import type { IdResignKind } from "./id-activity.js";
import type { IdBuilderHandle, IdDraftHandle } from "./internal/id-bindings.js";
import { U16, U8, uint, wire } from "./internal/id-wire.js";

declare module "./id.js" {
  interface IdBuilder {
    /** `SHARE_DECLARE`: a validator's reward-sharing terms, paid from the address `payout`. Node build only. */
    shareDeclare(shareBasisPoints: number, intervalDays: 1 | 7, payout: string): IdDraft;

    /** `VALIDATOR_REGISTER` with the proved `consensus` and `node` keys; `name` is the name to register with it, or `undefined` for an account that holds one. Node build only. */
    validatorRegister(name: string | undefined, consensus: ProvenKey, node: ProvenKey): IdDraft;

    /** `VALIDATOR_UPDATE`: the key of `slot` becomes `key`, proved for the slot's role. Node build only. */
    validatorUpdate(slot: "consensus" | "node", key: ProvenKey): IdDraft;

    /**
     * `VALIDATOR_RESIGN`: the sender, a validator, resigns for a time (`"temporary"`), for good
     * (`"permanent"`), or takes back a temporary resignation (`"revoke"`). The fee is 0. Node build
     * only: a phone or browser wallet does not offer it.
     */
    validatorResign(kind: IdResignKind): IdDraft;
  }
}

/** What the builders need of the builder they are installed on: its private `draft`. */
interface Host {
  draft(make: (builder: IdBuilderHandle) => IdDraftHandle): IdDraft;
}

/** The module's builder of the Node build, which has the validator's builders. */
function nodeBuilder(builder: IdBuilderHandle): NodeIdBuilder {
  return builder as unknown as NodeIdBuilder;
}

/**
 * Puts the validator's builders on the prototype of `IdBuilder`.
 *
 * @internal
 */
export function installValidatorBuilders(prototype: object): void {
  const methods = {
    shareDeclare(this: Host, shareBasisPoints: number, intervalDays: 1 | 7, payout: string): IdDraft {
      const basisPoints = uint(shareBasisPoints, U16, "the share");
      const days = uint(intervalDays, U8, "the interval");
      return this.draft((builder) => nodeBuilder(builder).shareDeclare(basisPoints, days, payout) as IdDraftHandle);
    },
    validatorRegister(this: Host, name: string | undefined, consensus: ProvenKey, node: ProvenKey): IdDraft {
      const keys = [wire(consensus), wire(node)] as const;
      return this.draft((builder) => nodeBuilder(builder).validatorRegister(name, keys[0], keys[1]) as IdDraftHandle);
    },
    validatorUpdate(this: Host, slot: "consensus" | "node", key: ProvenKey): IdDraft {
      const text = wire(key);
      return this.draft((builder) => nodeBuilder(builder).validatorUpdate(slot, text) as IdDraftHandle);
    },
    validatorResign(this: Host, kind: IdResignKind): IdDraft {
      return this.draft((builder) => nodeBuilder(builder).validatorResign(kind) as IdDraftHandle);
    },
  };
  for (const [name, value] of Object.entries(methods)) {
    // Like the methods of a class: not enumerable, and writable and configurable.
    Object.defineProperty(prototype, name, { value, writable: true, configurable: true, enumerable: false });
  }
}
