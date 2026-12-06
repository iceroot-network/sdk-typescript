// A plugin answer that should be hex of bytes but is not is a BadResponse, not an empty byte array
// that a keystore or other caller would take for a result.

import assert from "node:assert/strict";
import { test } from "node:test";

import * as keystore from "../../dist/tauri/keystore.js";
import * as sdk from "../../dist/tauri/index.js";

async function answering(answer, use) {
  const saved = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = { invoke: async () => answer };
  try {
    return await use();
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
}

test("the plugin's hex is read as bytes, and an empty answer is empty bytes", async () => {
  assert.deepEqual(await answering("0aff", () => keystore.dearmor("text")), new Uint8Array([0x0a, 0xff]));
  assert.deepEqual(await answering("", () => keystore.dearmor("text")), new Uint8Array(0));
});

test("an answer that is not hex of whole bytes is a BadResponse", async () => {
  for (const answer of ["zz", "abc", "0g"]) {
    await answering(answer, () =>
      assert.rejects(keystore.dearmor("text"), (error) => {
        assert.ok(error instanceof sdk.BadResponse, String(error));
        assert.equal(error.code, "BadResponse");
        return true;
      }),
    );
  }
});
