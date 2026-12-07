/**
 * Recovery phrases.
 *
 * New accounts come from 24-word recovery phrases ({@link Mnemonic.generate}); imports accept 18,
 * 21 or 24 words. The keys made from a phrase are the IceRoot chain's own (ML-DSA-65, at
 * `m/44'/1'/account'/0'/index'` on devnets and the public testnet): see `@iceroot-network/sdk/id`.
 *
 * @module
 */

import { call, parse } from "./internal/bindings.js";

/** Where an account sits in a recovery phrase. */
export interface AccountOptions {
  /** The account number, from 0 to 2^31 − 1; 0 by default. */
  readonly account?: number;
  /** The address index within the account, from 0 to 2^31 − 1; 0 by default. */
  readonly index?: number;
  /** The optional BIP39 passphrase. A different passphrase gives unrelated keys. */
  readonly passphrase?: string;
}

/** Why a recovery phrase cannot give keys yet. */
export type PhraseProblem = "empty" | "not-text" | "unknown-word" | "word-count" | "too-short" | "checksum";

/** The result of {@link Mnemonic.check}, for feedback while a phrase is typed. */
export interface PhraseCheck {
  /** Whether keys can be made from the phrase. */
  readonly ok: boolean;
  /** The words typed so far. */
  readonly words: number;
  /** The first problem. */
  readonly reason?: PhraseProblem;
  /** The 1-based position of an unknown word. */
  readonly position?: number;
}

/** Recovery phrases. */
export const Mnemonic = {
  /**
   * A new 24-word recovery phrase from 256 bits of `crypto.getRandomValues`. Show it to the holder
   * only to write it down; never store it unencrypted.
   */
  generate(): string {
    return call((module) => module.generatePhrase());
  },

  /**
   * What is wrong with `text` as a recovery phrase for keys. No word of the phrase is ever
   * repeated in the result.
   */
  check(text: string): PhraseCheck {
    return Object.freeze(parse<PhraseCheck>(call((module) => module.checkPhrase(text))));
  },
} as const;
