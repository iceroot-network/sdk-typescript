#!/usr/bin/env node
// Checks the size budgets of the built package. It ships two WebAssembly modules, each with its own
// budget, measured gzipped at compression level 9: the core module (450 KiB, 460,800 bytes) and
// the ID module (the IceRoot chain's own formats).
//
//   node scripts/check-size.mjs [dist directory]
//
// Also checks that the three builds ship the same bytes of each module, and prints the size of
// every file.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Maximum gzip size of each WebAssembly module, measured at compression level 9.
const CORE_BUDGET_GZIP_BYTES = 450 * 1024;
// The id module carries the IceRoot chain's own formats: ML-DSA-65 signing, the version 2 node API
// client and the transaction builders (serde_json, the API client and the builders are most of its
// code; the signature crates are a small part). Measured need: 446,029 bytes gzipped. The budget is
// 480 KiB (491,520 bytes), a margin of 45,491 bytes (10 %), because the surface is still growing.
// A client that does not import the id entry never loads this module. Provisional: the final
// shrink revisits this budget and the core module's.
const ID_BUDGET_GZIP_BYTES = 480 * 1024;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, process.argv[2] ?? "dist");

const modules = [
  {
    name: "core",
    budget: CORE_BUDGET_GZIP_BYTES,
    files: ["web/iceroot_sdk_bg.wasm", "node/iceroot_sdk_bg.wasm", "iife/iceroot-sdk_bg.wasm"],
  },
  {
    name: "id",
    budget: ID_BUDGET_GZIP_BYTES,
    files: ["web/iceroot_sdk_id_bg.wasm", "node/iceroot_sdk_id_bg.wasm", "iife/iceroot-sdk-id_bg.wasm"],
  },
];
let failed = false;
let totalGzipped = 0;

for (const module of modules) {
  const [first, ...others] = module.files;
  const reference = read(first);
  for (const file of others) {
    if (!read(file).equals(reference)) {
      console.error(`check-size: ${file} differs from ${first}`);
      failed = true;
    }
  }
  const gzipped = gzipSync(reference, { level: 9 }).length;
  totalGzipped += gzipped;
  console.log(`${module.name} module: ${reference.length} bytes, ${gzipped} bytes gzipped (budget ${module.budget})`);
  if (gzipped > module.budget) {
    console.error(`check-size: the ${module.name} module is over budget by ${gzipped - module.budget} bytes`);
    failed = true;
  }
}
console.log(`both modules: ${totalGzipped} bytes gzipped`);

for (const file of list(dist)) {
  const bytes = readFileSync(join(dist, file));
  console.log(`${String(bytes.length).padStart(9)} ${String(gzipSync(bytes, { level: 9 }).length).padStart(9)}  ${file}`);
}

process.exit(failed ? 1 : 0);

function read(file) {
  return readFileSync(join(dist, file));
}

function list(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current).sort()) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else {
        files.push(relative(dir, path));
      }
    }
  };
  walk(dir);
  return files;
}
