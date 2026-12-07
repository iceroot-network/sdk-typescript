// The main package holds nothing of the legacy proofs: no legacy module, entry or file, no
// secp256k1 and no C code, and its manifest exports no legacy entry. The legacy proofs are the
// separate package in legacy/ (its own tests check the other direction).

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { dist, root } from "./helpers.mjs";

function files(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const FORBIDDEN = [/secp256k1/i, /iceroot[_-]sdk[_-]legacy/, /sdk-legacy/, /\bIceRootSdkLegacy/];

test("the manifest exports no legacy entry and lists no legacy file", () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const exported = JSON.stringify(manifest.exports);
  assert.ok(!/legacy/i.test(exported), exported);
  assert.deepEqual(manifest.files, ["dist", "NOTICE"]);
  assert.ok(!/secp256k1/i.test(JSON.stringify(manifest.dependencies ?? {})));
});

test("no file of the published build is named legacy, names the legacy package or holds secp256k1", () => {
  const all = files(dist);
  assert.ok(all.length > 50, `only ${all.length} files in dist`);
  for (const file of all) {
    const name = relative(dist, file);
    assert.ok(!/legacy/i.test(name), `${name} is a legacy file`);
    if (name === "SHA256SUMS") continue;
    const text = readFileSync(file).toString("latin1");
    for (const pattern of FORBIDDEN) {
      assert.ok(!pattern.test(text), `${name} matches ${pattern}`);
    }
  }
});

test("the module of the published build has no libsecp256k1 symbol", () => {
  for (const module of ["iceroot_sdk_bg.wasm", "iceroot_sdk_id_bg.wasm"]) {
    const text = readFileSync(join(dist, "web", module)).toString("latin1");
    assert.ok(!text.includes("secp256k1"), `${module} holds secp256k1`);
  }
});

test("the notice and the readme of the main package say nothing of the curve code it does not hold", () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.ok(manifest.files.includes("NOTICE"));
  for (const name of ["NOTICE", "README.md"]) {
    const text = readFileSync(join(root, name), "utf8");
    assert.ok(!/secp256k1/i.test(text), `${name} names the curve code`);
  }
});
