// Entry of the test build of the ID module only: the published package never contains this file.
//
// The test build of the ID module is compiled with the seam that exposes its linear memory, so the
// memory tests can check that no copy of a seed or a phrase is left in it. The entry carries the
// whole ID interface and the seam as `testing`.

import { InvalidArgument } from "./errors.js";
import { idCall } from "./internal/id-bindings.js";

export * from "./id.js";

/** The ID module's test seams. */
interface IdTestSeams {
  wasmMemory?(): WebAssembly.Memory;
}

/** Test-only functions of the ID module. */
export const testing = {
  /** The ID module's memory, for checking that no copy of a secret is left in it. */
  wasmMemory(): WebAssembly.Memory {
    const module = idCall((bindings) => bindings) as unknown as IdTestSeams;
    if (module.wasmMemory === undefined) {
      throw new InvalidArgument("this build has no test seam");
    }
    return module.wasmMemory();
  },
} as const;
