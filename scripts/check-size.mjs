#!/usr/bin/env node
// Checks the size budgets of the built package. It ships two WebAssembly modules, each with its own
// budget, measured gzipped at compression level 9: the core module (450 KiB, 460,800 bytes) and the
// ID module (the IceRoot chain's own formats), in its two builds (the browser's, without the
// validator's builders, and Node's). The legacy package (legacy/) has its own check,
// legacy/scripts/check-size.mjs.
//
//   node scripts/check-size.mjs [dist directory]
//
// Also checks that the builds that share a module ship the same bytes of it, that the browser's build
// of the ID module is not the Node build (it has no validator builders), and prints the size of every
// file.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Maximum gzip size of each WebAssembly module, measured at compression level 9.
const CORE_BUDGET_GZIP_BYTES = 450 * 1024;
// Both ID builds include the transaction builders, the node and indexer clients and history v1.
// The browser omits the validator builders. With wasm-opt --reorder-functions-by-name -O1 --dae
// --converge --strip-debug, the browser module measures 584,821 bytes gzipped and Node measures
// 586,451. Keep both below 580 KiB.
const ID_BUDGET_GZIP_BYTES = 580 * 1024;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, process.argv[2] ?? "dist");

const modules = [
  {
    name: "core",
    budget: CORE_BUDGET_GZIP_BYTES,
    files: ["web/iceroot_sdk_bg.wasm", "node/iceroot_sdk_bg.wasm", "iife/iceroot-sdk_bg.wasm"],
  },
  // The browser's build of the ID module, which the web entry and the classic script share.
  {
    name: "id (browser)",
    budget: ID_BUDGET_GZIP_BYTES,
    files: ["web/iceroot_sdk_id_bg.wasm", "iife/iceroot-sdk-id_bg.wasm"],
  },
  // The Node build of the ID module: the same, with the validator's builders.
  {
    name: "id (node)",
    budget: ID_BUDGET_GZIP_BYTES,
    files: ["node/iceroot_sdk_id_bg.wasm"],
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

// The browser's build has no validator function: none of the validator's builders is in any file of
// the web entry (JavaScript, WebAssembly, declarations) or the classic scripts, and the Node build
// of the ID module has them. The Tauri entry is the desktop wallet's and has them (its plugin does).
// (The module's strings name the operations it reads in a history, `validatorRegistration` and the
// like; only the exports of the builders are looked for in it.)
const VALIDATOR_BUILDERS = /validatorRegister\b|validatorUpdate\b|validatorResign\b|shareDeclare\b/;
const VALIDATOR_EXPORTS = /idbuilder_(?:validatorRegister|validatorUpdate|validatorResign|shareDeclare)/;
const holdsValidatorBuilders = (file) =>
  (file.endsWith(".wasm") ? VALIDATOR_EXPORTS : VALIDATOR_BUILDERS).test(readFileSync(join(dist, file)).toString("latin1"));
const browserFiles = list(dist).filter((file) => !file.startsWith("node/") && !file.includes("tauri/") && !file.startsWith("tauri"));
for (const file of browserFiles) {
  if (holdsValidatorBuilders(file)) {
    console.error(`check-size: ${file} holds a validator builder: a browser build has none`);
    failed = true;
  }
}
for (const file of ["node/iceroot_sdk_id.js", "node/iceroot_sdk_id_bg.wasm"]) {
  if (!holdsValidatorBuilders(file)) {
    console.error(`check-size: ${file} lacks the validator's builders that the Node build has`);
    failed = true;
  }
}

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
