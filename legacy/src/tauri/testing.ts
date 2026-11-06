// Entry of the test build of the Tauri entry only: the published package never contains this
// file. It carries the ownership proofs and the seam of the plugin's test build
// (`tauri-plugin-iceroot` with the feature `test-seams`): proofs with fixed auxiliary bytes.

import { InvalidArgument } from "../errors.js";
import { hex, invoke } from "./invoke.js";
import { proofOf } from "../internal/args.js";
import type { OwnershipProof, SolarKey } from "./index.js";
import { solarKeyOf } from "./keys.js";

export * from "./index.js";

/** Test-only functions, through the plugin's test seams. */
export const testing = {
  /** Whether the plugin is its test build. */
  async hasFixedAux(): Promise<boolean> {
    return (await invoke<{ testSeams: boolean }>("version")).testSeams;
  },

  /** An ownership proof of `message` signed with `key` and these 32 auxiliary bytes, at `nowMs`. */
  async signProofWithAux(key: SolarKey, message: string, nowMs: number, aux: Uint8Array): Promise<OwnershipProof> {
    const json = await invoke<string>("seam_proof_key_sign_with_aux", {
      key: solarKeyOf(key),
      message,
      nowMs,
      aux: hex(aux, "the auxiliary bytes"),
    });
    return proofOf(json);
  },

  /** The module's memory: there is none with the plugin. */
  wasmMemory(): never {
    throw new InvalidArgument("the Tauri entry has no WebAssembly memory");
  },
} as const;
