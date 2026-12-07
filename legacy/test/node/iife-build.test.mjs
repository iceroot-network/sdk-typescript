// The classic-script build of the legacy package and its embedded-bytes file, run as a worker would
// run them: two classic scripts in one global scope, then initLegacySync with the embedded bytes. No
// fetch exists. The package has one script and one global, IceRootSdkLegacy.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

import { dist } from "./helpers.mjs";

function loadClassicScripts(dir, scripts) {
  const context = vm.createContext({
    atob,
    URL,
    TextEncoder,
    TextDecoder,
    WebAssembly,
    FinalizationRegistry,
    crypto: globalThis.crypto,
    console,
  });
  context.globalThis = context;
  context.self = context;
  for (const file of scripts.map((script) => join(dir, "iife", script))) {
    vm.runInContext(readFileSync(file, "utf8"), context, { filename: file });
  }
  return context;
}

const LEGACY_SCRIPTS = ["iceroot-sdk-legacy.js", "iceroot-sdk-legacy-bytes.js"];

test("the embedded bytes of the legacy module are the shipped legacy module", () => {
  const context = loadClassicScripts(dist, LEGACY_SCRIPTS);
  const embedded = Buffer.from(context.IceRootSdkLegacyWasmBytes);
  const module = readFileSync(join(dist, "iife", "iceroot-sdk-legacy_bg.wasm"));
  assert.ok(embedded.equals(module));
  const digest = createHash("sha256").update(module).digest("hex");
  assert.match(readFileSync(join(dist, "SHA256SUMS"), "utf8"), new RegExp(`^${digest}  iife/iceroot-sdk-legacy_bg.wasm$`, "m"));
});

test("the legacy script adds only its own global, and loads its module synchronously from the bytes, and not before", () => {
  const context = loadClassicScripts(dist, LEGACY_SCRIPTS);
  const legacy = context.IceRootSdkLegacy;
  assert.equal("IceRootSdk" in context, false);
  assert.equal("IceRootSdkId" in context, false);
  assert.equal("wasm_bindgen" in context, false);
  assert.equal(legacy.isLegacyInitialized(), false);
  assert.throws(() => legacy.IceRootAccount.parse("ice1x"), (error) => error.code === "SdkNotInitialized" && error.message.includes("initLegacy"));
  legacy.initLegacySync(context.IceRootSdkLegacyWasmBytes);
  legacy.initLegacySync(context.IceRootSdkLegacyWasmBytes);
  assert.equal(legacy.isLegacyInitialized(), true);
  const account = legacy.IceRootAccount.parse("ice1q8y55x5z8dr5uepshat727uvt328lfkklzwvvmt4p42qlcrggxtsk8zw2r");
  assert.equal(account.network, "mainnet");
});
