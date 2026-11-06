#!/usr/bin/env node
// Checks the size budgets of the built package. It ships three WebAssembly modules, each with its own
// budget, measured gzipped at compression level 9: the core module (450 KiB, 460,800 bytes), the
// ID module (the IceRoot chain's own formats) and the legacy module (the ownership proofs of Solar
// addresses).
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
// client, the transaction builders and the indexer client (the typed readers of the indexer's 14
// routes, the event-stream state machine, the declaration memo and the vote snapshot of its pages;
// serde_json, the API client and the bindings are most of its code). Measured need: 563,809 bytes
// gzipped (the indexer surface added 117,332 bytes to the 446,477 of the module without it). The
// budget is 576 KiB (589,824 bytes), a margin of 26,015 bytes (4.6 %). A client that does not import
// the id entry never loads this module. Provisional: the final shrink revisits this budget and the
// core module's.
const ID_BUDGET_GZIP_BYTES = 576 * 1024;
// The legacy module carries the classical secp256k1 code for the ownership proofs of Solar
// addresses and nothing else. Measured need: 101,080 bytes gzipped; budget 112 KiB
// (114,688 bytes), a margin of 13.5 %.
const LEGACY_BUDGET_GZIP_BYTES = 112 * 1024;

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
  {
    name: "legacy",
    budget: LEGACY_BUDGET_GZIP_BYTES,
    files: ["web/iceroot_sdk_legacy_bg.wasm", "node/iceroot_sdk_legacy_bg.wasm", "iife/iceroot-sdk-legacy_bg.wasm"],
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
console.log(`all modules: ${totalGzipped} bytes gzipped`);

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
