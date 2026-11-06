// The classic-script builds and the embedded-bytes files, run as a worker would run them: three
// classic scripts in one global scope, then initSync with the embedded bytes. No fetch exists. The
// package has a script and a global for each of its three modules: IceRootSdk (core), IceRootSdkId
// (the IceRoot chain's own formats) and IceRootSdkLegacy (the ownership proofs of Solar addresses).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

import { dist, root } from "./helpers.mjs";

function loadClassicScripts(dir, scripts = ["iceroot-sdk.js", "iceroot-sdk-bytes.js"]) {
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

test("the embedded bytes are the shipped module", async () => {
  const context = loadClassicScripts(dist);
  const embedded = Buffer.from(context.IceRootSdkWasmBytes);
  const module = readFileSync(join(dist, "iife", "iceroot-sdk_bg.wasm"));
  assert.ok(embedded.equals(module));
  const sums = readFileSync(join(dist, "SHA256SUMS"), "utf8");
  const digest = createHash("sha256").update(module).digest("hex");
  assert.match(sums, new RegExp(`^${digest}  iife/iceroot-sdk_bg.wasm$`, "m"));
});

test("the classic-script build adds one global, with the vote library and the keystore, and loads synchronously from the bytes", async () => {
  const context = loadClassicScripts(dist);
  const sdk = context.IceRootSdk;
  assert.equal(typeof sdk.initSync, "function");
  assert.equal("wasm_bindgen" in context, false);
  assert.equal(sdk.isInitialized(), false);
  sdk.initSync(context.IceRootSdkWasmBytes);
  assert.equal(typeof sdk.vote.select, "function");
  assert.equal(typeof sdk.keystore.decrypt, "function");
  assert.equal(sdk.Mnemonic.check(sdk.Mnemonic.generate()).ok, true);
  assert.equal("ownership" in sdk, false);
});

// ---- the ID module's script ------------------------------------------------------------------

const ID_SCRIPTS = ["iceroot-sdk-id.js", "iceroot-sdk-id-bytes.js"];

test("the embedded bytes of the ID module are the shipped ID module", () => {
  const context = loadClassicScripts(dist, ID_SCRIPTS);
  const embedded = Buffer.from(context.IceRootSdkIdWasmBytes);
  const module = readFileSync(join(dist, "iife", "iceroot-sdk-id_bg.wasm"));
  assert.ok(embedded.equals(module));
  assert.ok(!embedded.equals(readFileSync(join(dist, "iife", "iceroot-sdk_bg.wasm"))));
  const digest = createHash("sha256").update(module).digest("hex");
  assert.match(readFileSync(join(dist, "SHA256SUMS"), "utf8"), new RegExp(`^${digest}  iife/iceroot-sdk-id_bg.wasm$`, "m"));
});

test("the core script has no ID surface and the ID script adds only its own global", () => {
  const core = loadClassicScripts(dist);
  assert.equal(typeof core.IceRootSdk, "object");
  assert.equal("id" in core.IceRootSdk, false);
  assert.equal("initId" in core.IceRootSdk, false);
  assert.equal("IceRootSdkId" in core, false);
  assert.equal("IceRootSdkIdWasmBytes" in core, false);

  const idOnly = loadClassicScripts(dist, ID_SCRIPTS);
  assert.equal(typeof idOnly.IceRootSdkId.initIdSync, "function");
  assert.equal("IceRootSdk" in idOnly, false);
  assert.equal("wasm_bindgen" in idOnly, false);
  assert.equal("init" in idOnly.IceRootSdkId, false);
});

test("the ID script loads its module synchronously from the bytes, and not before", () => {
  const context = loadClassicScripts(dist, ID_SCRIPTS);
  const id = context.IceRootSdkId;
  assert.equal(id.isIdInitialized(), false);
  assert.throws(() => id.FeeSchedule.firstMilestone(), (error) => error.code === "SdkNotInitialized" && error.message.includes("initId"));
  id.initIdSync(context.IceRootSdkIdWasmBytes);
  id.initIdSync(context.IceRootSdkIdWasmBytes);
  assert.equal(id.isIdInitialized(), true);
  assert.ok(id.FeeSchedule.firstMilestone().toJSON().minFee.length > 0);
});

test("both scripts in one scope run the ID checks, each module in its own memory", async () => {
  const context = loadClassicScripts(dist, ["iceroot-sdk.js", "iceroot-sdk-bytes.js", ...ID_SCRIPTS]);
  context.IceRootSdk.initSync(context.IceRootSdkWasmBytes);
  context.IceRootSdkId.initIdSync(context.IceRootSdkIdWasmBytes);
  vm.runInContext(readFileSync(join(root, "test", "shared", "id-checks.js"), "utf8"), context, { filename: "id-checks.js" });
  const vectorsDir = join(root, "test", "vectors");
  const text = (file) => readFileSync(join(vectorsDir, "id", file), "utf8");
  const files = { phrase: text("devnet-fixtures/devnet-phrase.txt"), seeds: text("devnet-fixtures/devnet-seeds.json"), native: readFileSync(join(vectorsDir, "wasm-native-id.json"), "utf8") };
  for (const name of ["I01", "I02", "I03", "I07", "I09", "I10", "I14"]) {
    files[name] = text(`${name}.jsonl`);
  }
  const report = await context.IceRootIdChecks.run({ sdk: context.IceRootSdk, id: context.IceRootSdkId, files });
  assert.equal(report.failures.length, 0, JSON.stringify(report.failures.slice(0, 3)));
  assert.equal(report.ok, true);
});

// ---- the legacy module's script ---------------------------------------------------------------

const LEGACY_SCRIPTS = ["iceroot-sdk-legacy.js", "iceroot-sdk-legacy-bytes.js"];

test("the embedded bytes of the legacy module are the shipped legacy module", () => {
  const context = loadClassicScripts(dist, LEGACY_SCRIPTS);
  const embedded = Buffer.from(context.IceRootSdkLegacyWasmBytes);
  const module = readFileSync(join(dist, "iife", "iceroot-sdk-legacy_bg.wasm"));
  assert.ok(embedded.equals(module));
  assert.ok(!embedded.equals(readFileSync(join(dist, "iife", "iceroot-sdk_bg.wasm"))));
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
