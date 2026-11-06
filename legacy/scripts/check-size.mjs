#!/usr/bin/env node
// Checks the size budget of the built legacy package (legacy/dist). It ships one WebAssembly module,
// the legacy module (the ownership proofs of Solar addresses), measured gzipped at compression level 9.
//
//   node scripts/check-size.mjs [dist directory]
//
// Also checks that the three builds (web, Node, classic script) ship the same bytes of the module, and
// prints the size of every file.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Maximum gzip size of the module, measured at compression level 9. The legacy module carries the
// classical secp256k1 code for the ownership proofs of Solar addresses and nothing else. Measured
// need: 101,080 bytes gzipped; budget 112 KiB (114,688 bytes), a margin of 13.5 %.
const LEGACY_BUDGET_GZIP_BYTES = 112 * 1024;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, process.argv[2] ?? "dist");

const modules = [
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
