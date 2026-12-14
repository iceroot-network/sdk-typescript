#!/usr/bin/env node
// Checks that every file holding the version of this repository holds the same valid semantic version
// (see scripts/version.mjs), so that VERSION (from package.json) and bindingsVersion() (from
// wasm/Cargo.toml) cannot differ in a release.
//
//   node scripts/check-version.mjs

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkVersions, readVersions } from "./version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const problems = checkVersions(root);
if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`check-version: ${problem}\n`);
  process.exit(1);
}
const places = readVersions(root);
process.stdout.write(`check-version: ${places[0].version} in ${places.length} places\n`);
