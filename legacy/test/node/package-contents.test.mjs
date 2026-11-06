// The legacy package holds the legacy module and names none of the main package's modules,
// scripts or globals, and its manifest has the entries the documentation lists.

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

const MAIN_FILES = [
  /iceroot[_-]sdk[_-]id\b/,
  /\biceroot[_-]sdk(?:_bg\.wasm|\.js|-bytes)/,
  /\biceroot-sdk(?:_bg\.wasm|\.js|-bytes\.js)/,
  /\bIceRootSdk(?:Id)?(?:WasmBytes)?\b/,
];

test("the manifest names the package and has the entries of the documentation", () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const main = JSON.parse(readFileSync(join(root, "..", "package.json"), "utf8"));
  assert.equal(manifest.name, "@iceroot-network/sdk-legacy");
  assert.equal(manifest.version, main.version);
  assert.equal(manifest.license, main.license);
  assert.deepEqual(Object.keys(manifest.exports), [".", "./tauri", "./iife", "./iife/bytes", "./wasm", "./package.json"]);
  assert.deepEqual(manifest.files, ["dist", "NOTICE"]);
});

test("no file of the legacy build names a file, module or global of the main package", () => {
  const all = files(dist);
  assert.ok(all.length > 10, `only ${all.length} files in dist`);
  for (const file of all) {
    const name = relative(dist, file);
    if (name === "SHA256SUMS") continue;
    const text = readFileSync(file).toString("latin1");
    for (const pattern of MAIN_FILES) {
      assert.ok(!pattern.test(text), `${name} matches ${pattern}`);
    }
  }
});

test("the three builds ship one legacy module", () => {
  const web = readFileSync(join(dist, "web", "iceroot_sdk_legacy_bg.wasm"));
  assert.ok(web.equals(readFileSync(join(dist, "node", "iceroot_sdk_legacy_bg.wasm"))));
  assert.ok(web.equals(readFileSync(join(dist, "iife", "iceroot-sdk-legacy_bg.wasm"))));
  assert.ok(web.toString("latin1").includes("secp256k1"));
});
