// Entry of the test build of the legacy module only: the published package never contains this file.
//
// The test build of the legacy module is compiled with the seam that exposes its linear memory, so
// the memory tests can check that no copy of a passphrase is left in it, and with fixed auxiliary
// randomness for the proofs, so the ownership vectors' signatures can be reproduced. The entry
// carries the whole legacy interface and the seams as `testing`.

import { InvalidArgument, KeyReleased } from "./errors.js";
import { legacyCall, type SolarKeyHandle } from "./internal/legacy-bindings.js";
import { solarKeyHandles } from "./internal/legacy-keys.js";
import type { OwnershipProof, SolarKey } from "./legacy.js";

export * from "./legacy.js";

/** The legacy module's test seams. */
interface LegacyTestSeams {
  wasmMemory?(): WebAssembly.Memory;
}

type TestSolarKeyHandle = SolarKeyHandle & {
  signProofWithAux?(message: string, nowMs: number, aux: Uint8Array): string;
};

function seam(): never {
  throw new InvalidArgument("this build has no test seam");
}

/** Test-only functions of the legacy module. */
export const testing = {
  /** Whether the loaded module has the reproducible-signature seam. */
  hasFixedAux(): boolean {
    const bindings = legacyCall((module) => module);
    return typeof (bindings.SolarKeyHandle.prototype as TestSolarKeyHandle).signProofWithAux === "function";
  },

  /** An ownership proof of `message` signed with `key` and these 32 auxiliary bytes instead of random ones, at `nowMs`. */
  signProofWithAux(key: SolarKey, message: string, nowMs: number, aux: Uint8Array): OwnershipProof {
    const handle = solarKeyHandles.get(key) as TestSolarKeyHandle | undefined;
    if (handle === undefined) {
      throw new KeyReleased();
    }
    const sign = handle.signProofWithAux ?? seam;
    const { address, publicKey, message: signed, signature } = JSON.parse(
      legacyCall(() => sign.call(handle, message, nowMs, aux)),
    ) as OwnershipProof;
    return { address, publicKey, message: signed, signature };
  },

  /** The legacy module's memory, for checking that no copy of a secret is left in it. */
  wasmMemory(): WebAssembly.Memory {
    const module = legacyCall((bindings) => bindings) as unknown as LegacyTestSeams;
    if (module.wasmMemory === undefined) {
      throw new InvalidArgument("this build has no test seam");
    }
    return module.wasmMemory();
  },
} as const;
