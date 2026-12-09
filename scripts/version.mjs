// The version of this repository: how to read it, compare it and set it.
//
// The version lives in several files that are edited by hand (package.json and its lock file, the legacy
// package, the example, the bindings' wasm/Cargo.toml and wasm/Cargo.lock). Every one of them must hold
// the same Semantic Versioning 2.0.0 version, and versions are compared by number, part by part, never as
// text: 0.1.9 < 0.1.10 < 0.1.11 < 0.2.0, and 0.1.10-rc.1 < 0.1.10.
//
//   import { compareVersions, checkVersions } from "./version.mjs";
//
// scripts/check-version.mjs checks the files, scripts/bump.mjs sets them, scripts/release.mjs refuses a
// release that is not newer than the previous one.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The grammar of https://semver.org/ (numeric parts without leading zeros, optional prerelease and build).
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** Parses a version, or throws. The numeric parts are BigInt: no part has a width limit. */
export function parseVersion(text) {
  const match = typeof text === "string" ? SEMVER.exec(text) : null;
  if (match === null) {
    throw new Error(`${JSON.stringify(text)} is not a semantic version (major.minor.patch with an optional -prerelease)`);
  }
  const [, major, minor, patch, prerelease, build] = match;
  return {
    major: BigInt(major),
    minor: BigInt(minor),
    patch: BigInt(patch),
    prerelease: prerelease === undefined ? [] : prerelease.split("."),
    build: build ?? null,
  };
}

export function isVersion(text) {
  try {
    parseVersion(text);
    return true;
  } catch {
    return false;
  }
}

const NUMERIC = /^\d+$/;

function compareBig(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePrerelease(a, b) {
  // A version with a prerelease is lower than the same version without one.
  if (a.length === 0 || b.length === 0) {
    return a.length === 0 ? (b.length === 0 ? 0 : 1) : -1;
  }
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    const xNumeric = NUMERIC.test(x);
    const yNumeric = NUMERIC.test(y);
    if (xNumeric && yNumeric) {
      const order = compareBig(BigInt(x), BigInt(y));
      if (order !== 0) return order;
    } else if (xNumeric !== yNumeric) {
      // Numeric identifiers are lower than alphanumeric ones.
      return xNumeric ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  // All shared identifiers are equal: the longer set is higher.
  return compareBig(BigInt(a.length), BigInt(b.length));
}

/** -1, 0 or 1: the order of two versions by Semantic Versioning precedence (build metadata is ignored). */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  return (
    compareBig(a.major, b.major) ||
    compareBig(a.minor, b.minor) ||
    compareBig(a.patch, b.patch) ||
    comparePrerelease(a.prerelease, b.prerelease)
  );
}

// The places ---------------------------------------------------------------------------------

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The `version` of the package `name` in a Cargo.lock, or null. */
export function lockedCrateVersion(lockText, name) {
  return new RegExp(`\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`).exec(lockText)?.[1] ?? null;
}

/** The version in the `[package]` table of a Cargo.toml, or null. */
export function cargoPackageVersion(text) {
  return /^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms.exec(text)?.[1] ?? null;
}

/** The version in the `[workspace.package]` table of a Cargo.toml, or null. */
export function cargoWorkspaceVersion(text) {
  return /^\[workspace\.package\][^[]*?^version\s*=\s*"([^"]+)"/ms.exec(text)?.[1] ?? null;
}

/**
 * Every place that holds the version of this repository: `{ where, version }`, in a fixed order, the first
 * being package.json, the source of VERSION. Files that do not exist are left out.
 */
export function readVersions(root) {
  const places = [];
  const add = (where, read) => {
    const file = join(root, where.split(" ")[0]);
    if (!existsSync(file)) return;
    places.push({ where, version: read(file) ?? null });
  };
  add("package.json", (f) => readJson(f).version);
  add("package-lock.json", (f) => readJson(f).version);
  add("package-lock.json (packages[\"\"])", (f) => readJson(f).packages?.[""]?.version);
  add("legacy/package.json", (f) => readJson(f).version);
  add("legacy/package-lock.json", (f) => readJson(f).version);
  add("examples/vite-react-wallet/package.json", (f) => readJson(f).version);
  add("wasm/Cargo.toml", (f) => cargoPackageVersion(readFileSync(f, "utf8")));
  add("wasm/Cargo.lock (iceroot-sdk-wasm)", (f) => lockedCrateVersion(readFileSync(f, "utf8"), "iceroot-sdk-wasm"));
  return places;
}

/**
 * The problems with the version of the repository at `root`: a list of messages, empty when every place
 * holds one and the same valid semantic version. wasm/Cargo.toml feeds bindingsVersion() and package.json
 * feeds VERSION: a release must never ship the two apart.
 */
export function checkVersions(root) {
  const places = readVersions(root);
  const problems = [];
  const main = places.find((place) => place.where === "package.json");
  if (main === undefined || main.version === null) {
    return ["package.json has no version"];
  }
  if (!isVersion(main.version)) {
    problems.push(`package.json: ${JSON.stringify(main.version)} is not a semantic version`);
  }
  for (const place of places) {
    if (place.version === null) {
      problems.push(`${place.where}: no version found`);
    } else if (place.version !== main.version) {
      problems.push(`${place.where} is ${place.version} and package.json ${main.version}: the repository has one version`);
    }
  }
  if (!places.some((place) => place.where === "wasm/Cargo.toml")) {
    problems.push("wasm/Cargo.toml is missing");
  }
  return problems;
}
