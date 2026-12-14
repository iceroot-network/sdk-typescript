// The Node build (the package's "node" condition).

import assert from "node:assert/strict";
import { test } from "node:test";

import * as sdk from "../../dist/node/index.js";
import * as keystore from "../../dist/node/keystore.js";
import * as vote from "../../dist/node/vote.js";
import * as testSdk from "../../build/test/dist/node/index.js";
import { packageVersion } from "./helpers.mjs";

test("the Node build loads on import", async () => {
  assert.equal(sdk.isInitialized(), true);
  await sdk.init();
  sdk.initSync(new Uint8Array(0));
  // VERSION comes from package.json and bindingsVersion() from wasm/Cargo.toml: both are the same one.
  assert.equal(sdk.VERSION, packageVersion);
  assert.equal(sdk.bindingsVersion(), packageVersion);
});

test("the published Node build makes and checks recovery phrases", async () => {
  const phrase = sdk.Mnemonic.generate();
  assert.equal(phrase.split(" ").length, 24);
  assert.equal(sdk.Mnemonic.check(phrase).ok, true);
  assert.equal(sdk.Mnemonic.check("abandon abandon").ok, false);
  assert.equal(typeof vote.select, "function");
  assert.equal(typeof keystore.encrypt, "function");
});

test("the published build has no keystore seam and no vote test helpers", async () => {
  assert.equal("vote" in sdk, false);
  assert.equal("keystore" in sdk, false);
  assert.equal(testSdk.testing.hasKeystoreSeam(), true);
});

test("the published build has no test seams", async () => {
  assert.equal("testing" in sdk, false);
});

test("the retired classical interface is gone from the root entry", async () => {
  for (const name of ["Account", "Keys", "Address", "Amount", "Chain", "Draft", "Messages", "SignIn", "Network", "connect"]) {
    assert.equal(name in sdk, false, name);
  }
  assert.equal("devnet" in sdk.profiles, false);
  assert.equal(typeof sdk.profiles.idDevnet, "function");
});
