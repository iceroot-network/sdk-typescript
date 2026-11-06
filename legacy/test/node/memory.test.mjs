// No copy of a Solar key is left in the legacy module's WebAssembly memory once a key is released.
//
// The module's stack lives in its memory, and the frames that hashing and signing use keep copies of
// secrets after they return, so the wrapper overwrites the stack after every call. This test
// searches the whole memory of the test build (which exposes it) for the key itself.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import * as testLegacy from "../../build/test/dist/node/index.js";

const encode = (text) => new TextEncoder().encode(text);

/** How many times `needle` occurs in the legacy module's memory. */
function occurrences(needle, entry = testLegacy) {
  const memory = new Uint8Array(entry.testing.wasmMemory().buffer);
  let count = 0;
  let from = memory.indexOf(needle[0]);
  while (from !== -1 && from + needle.length <= memory.length) {
    let match = true;
    for (let i = 1; i < needle.length; i += 1) {
      if (memory[from + i] !== needle[i]) {
        match = false;
        break;
      }
    }
    if (match) count += 1;
    from = memory.indexOf(needle[0], from + 1);
  }
  return count;
}

test("the published build has no memory seam", async () => {
  const published = await import("../../dist/node/index.js");
  assert.equal(published.testing, undefined);
});

test("a released Solar key leaves no copy of the key", () => {
  const passphrase = "a solar passphrase for proofs 8e41";
  const secret = createHash("sha256").update(passphrase).digest();
  const key = testLegacy.SolarKey.fromPassphrase(encode(passphrase));
  assert.equal(occurrences(secret, testLegacy), 1, "held once, in its handle");
  const message = testLegacy.OwnershipProof.build({
    address: key.address,
    account: "ice1q8y55x5z8dr5uepshat727uvt328lfkklzwvvmt4p42qlcrggxtsk8zw2r",
    nonce: "ab".repeat(32),
    issuedAt: Date.now(),
  });
  testLegacy.OwnershipProof.sign(key, message, Date.now());
  assert.equal(occurrences(secret, testLegacy), 1);
  key.release();
  assert.equal(occurrences(secret, testLegacy), 0);
  assert.equal(occurrences(encode(passphrase), testLegacy), 0);
});
