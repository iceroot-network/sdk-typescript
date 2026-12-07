/**
 * Recovery phrases through the plugin.
 *
 * The phrase is made and checked in the plugin, in Rust. New accounts come from 24-word recovery
 * phrases; the keys made from a phrase are the IceRoot chain's own, see `@iceroot-network/sdk/id`.
 *
 * @module
 */

import { InvalidArgument } from "../errors.js";
import { isBytes } from "../internal/keystore-args.js";
import type { PhraseCheck } from "../keys.js";
import type { KeystoreData } from "../keystore.js";
import { hex, invoke, withSecrets } from "./invoke.js";

export type { AccountOptions, PhraseCheck, PhraseProblem } from "../keys.js";

/**
 * A keystore's bytes as hex, its text form read by the plugin.
 *
 * @internal
 */
export async function keystoreHex(keystore: KeystoreData): Promise<string> {
  if (typeof keystore === "string") {
    return invoke<string>("keystore_dearmor", { text: keystore });
  }
  if (!isBytes(keystore)) {
    throw new InvalidArgument("a keystore is a Uint8Array or its text form");
  }
  return hex(keystore, "a keystore");
}

/** Recovery phrases. */
export const Mnemonic = {
  /**
   * A new 24-word recovery phrase from 256 bits of the platform's random generator, made in the
   * plugin. Show it to the holder only to write it down; never store it unencrypted.
   */
  generate(): Promise<string> {
    return invoke<string>("phrase_generate");
  },

  /** What is wrong with `text` as a recovery phrase for keys. No word of the phrase is ever repeated in the result. */
  async check(text: string): Promise<PhraseCheck> {
    if (typeof text !== "string") {
      throw new InvalidArgument("a phrase to check is a string");
    }
    return withSecrets([text], "a phrase", async ([bytes]) =>
      Object.freeze(JSON.parse(await invoke<string>("phrase_check", { text: bytes })) as PhraseCheck),
    );
  },
} as const;
