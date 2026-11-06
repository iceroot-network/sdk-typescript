// The environment of the test suites (test/suites) in Node, through the WebAssembly builds: the
// published Node build, the test builds of the core module and the legacy module, the browser
// build as a second module instance, Node's assertions, and the files the suites read.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

import * as sdk from "../../dist/node/index.js";
import * as vote from "../../dist/node/vote.js";
import * as keystore from "../../dist/node/keystore.js";
import * as ownership from "../../dist/node/legacy.js";
import * as testSdk from "../../build/test/dist/node/index.js";
import * as testLegacy from "../../build/test/dist/node/legacy.js";
import * as webSdk from "../../dist/web/index.js";
import { dist, root } from "./helpers.mjs";

const SDK_RUST = join(root, "..", "sdk-rust");

/** The text of a file of this repository (`ts/...`) or of sdk-rust next to it (`rs/...`). */
function read(path) {
  const [base, rest] = [path.slice(0, 3), path.slice(3)];
  const dir = base === "ts/" ? root : base === "rs/" ? SDK_RUST : undefined;
  if (dir === undefined) {
    throw new Error(`a suite's file is ts/... or rs/...: ${path}`);
  }
  return readFileSync(join(dir, rest), "utf8");
}

/** The environment of the suites through the WebAssembly builds. */
export async function nodeEnv() {
  await webSdk.init(readFileSync(join(dist, "web", "iceroot_sdk_bg.wasm")));
  return {
    kind: "wasm",
    sdk,
    vote,
    keystore,
    ownership,
    testSdk,
    testLegacy,
    // A second module instance of the core module.
    otherSdk: webSdk,
    assert,
    read: async (path) => read(path),
    // An independent implementation of the recovery phrase the suites check the SDK against.
    scure: { entropyToMnemonic, mnemonicToEntropy, wordlist },
    // What only the WebAssembly entry has: loading the module, its memory.
    wasm: true,
  };
}
