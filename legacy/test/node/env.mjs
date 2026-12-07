// The environment of the test suite (test/suites) in Node, through the WebAssembly builds of the
// legacy package: the published Node build, its test build, Node's assertions, and the files the
// suite reads.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as ownership from "../../dist/node/index.js";
import * as testLegacy from "../../build/test/dist/node/index.js";
import { root } from "./helpers.mjs";

// sdk-rust, next to the repository that holds this package.
const SDK_RUST = join(root, "..", "..", "sdk-rust");

/** The text of a file of sdk-rust next to the repository (`rs/...`). */
function read(path) {
  if (!path.startsWith("rs/")) {
    throw new Error(`a suite's file is rs/...: ${path}`);
  }
  return readFileSync(join(SDK_RUST, path.slice(3)), "utf8");
}

/** The environment of the suite through the WebAssembly builds. */
export async function nodeEnv() {
  return {
    kind: "wasm",
    ownership,
    testLegacy,
    assert,
    read: async (path) => read(path),
    wasm: true,
  };
}
