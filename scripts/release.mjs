#!/usr/bin/env node
// Publishes a GitHub release of the two packages, @iceroot-network/sdk and @iceroot-network/sdk-legacy
// (legacy/): the tarball that `npm pack` makes for each, the WebAssembly modules and their
// embedded-bytes files on their own, and one SHA256SUMS, with release notes.
//
//   node scripts/release.mjs [--tag vX.Y.Z] [--no-build] [--require-on BRANCH] [--dry-run]
//
// --tag           the release tag (default: $GITHUB_REF_NAME); it must be v<version of package.json>
//                 and point at the checked-out commit
// --no-build      use build/pack/ as `npm run pack` left it, instead of building it again
// --require-on    refuse unless the commit is on origin/BRANCH (the release workflow passes prod)
// --dry-run       print the notes and the assets, publish nothing
//
// The release workflow (.github/workflows/release.yml) runs this for every pushed v* tag, after
// the checks and tests. It needs the GitHub CLI with a token that may write releases (GH_TOKEN).
// The build is built from sdk-rust next to this repository, which the workflow checks out at the
// same tag.
//
// The notes say how to install the release, what it contains, the notes written for the version in
// release-notes/<tag>.md (what an application must know: changed or removed interfaces), the
// assets and the commits since the previous tag.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

import { cargoWorkspaceVersion, checkVersions, compareVersions, isVersion } from "./version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packDir = join(root, "build", "pack");
const legacyPackDir = join(root, "legacy", "build", "pack");
const repository = "iceroot-network/sdk-typescript";

const { values: options } = parseArgs({
  options: {
    tag: { type: "string", default: process.env.GITHUB_REF_NAME },
    "no-build": { type: "boolean", default: false },
    "require-on": { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

main();

function main() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const tag = options.tag;
  if (tag !== `v${pkg.version}`) {
    fail(`the tag ${tag ?? "(none)"} is not v${pkg.version}, the version in package.json`);
  }
  // Every file that holds the version holds this one, and it is a semantic version.
  const mismatches = checkVersions(root);
  if (mismatches.length > 0) {
    fail(`the version is not the same everywhere:\n  ${mismatches.join("\n  ")}`);
  }
  const head = git(root, "rev-parse", "HEAD");
  const tagged = gitOrNull(root, "rev-parse", `${tag}^{commit}`);
  if (tagged === null) {
    fail(`the tag ${tag} does not exist here`);
  }
  if (tagged !== head) {
    fail(`the tag ${tag} is ${tagged}, but the checkout is ${head}`);
  }
  if (git(root, "status", "--porcelain", "--untracked-files=no") !== "") {
    fail("the working tree has changes; a release is built from the tagged commit only");
  }
  if (options["require-on"] !== undefined) {
    const branch = `origin/${options["require-on"]}`;
    if (gitOrNull(root, "merge-base", "--is-ancestor", head, branch) === null) {
      fail(`${head} is not on ${branch}`);
    }
  }

  checkNewer(pkg.version, head);
  checkSdkRust(pkg.version, tag);

  if (!options["no-build"]) {
    run(process.execPath, [join(root, "scripts", "build.mjs"), "--pack"], root);
    run(process.execPath, [join(root, "scripts", "build.mjs"), "--package", "legacy", "--pack"], root);
  }
  const assets = checkAssets(pkg);
  const notes = releaseNotes(pkg, tag, head, assets);

  if (options["dry-run"]) {
    process.stdout.write(`release: ${tag} (dry run), assets:\n`);
    for (const asset of assets.files) process.stdout.write(`  ${asset}\n`);
    process.stdout.write(`\n${notes}`);
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "release-"));
  const notesFile = join(work, "notes.md");
  writeFileSync(notesFile, notes);
  // One directory holds every asset of both packages, with one SHA256SUMS.
  const upload = join(work, "assets");
  mkdirSync(upload);
  for (const file of assets.files) {
    if (file !== "SHA256SUMS") {
      copyFileSync(join(assets.directoryOf.get(file), file), join(upload, file));
    }
  }
  writeFileSync(join(upload, "SHA256SUMS"), assets.allSums);
  const args = ["release", "create", tag, ...assets.files.map((file) => join(upload, file))];
  args.push("--repo", repository, "--title", `${pkg.name} ${pkg.version}`, "--notes-file", notesFile, "--verify-tag");
  if (pkg.version.includes("-")) {
    args.push("--prerelease");
  }
  run("gh", args, root);
  process.stdout.write(`release: published ${tag}\n`);
}

// A release is higher than the previous one, by Semantic Versioning precedence: numbers per part, so
// that 0.1.10 follows 0.1.9 and 0.1.11 follows 0.1.10 (never compared as text), and a prerelease is
// lower than its release.
function checkNewer(version, head) {
  const previous = gitOrNull(root, "describe", "--tags", "--abbrev=0", "--match", "v*", `${head}^`);
  if (previous === null || !isVersion(previous.slice(1))) {
    return;
  }
  if (compareVersions(version, previous.slice(1)) <= 0) {
    fail(`version ${version} is not higher than the previous release ${previous}`);
  }
}

// The bindings build on the sdk-rust checkout next to this repository (the workflow checks it out at the
// same tag), and wasm/Cargo.lock records its crates: sdk-rust must be released first, at this version.
function checkSdkRust(version, tag) {
  const sdkRust = join(root, "..", "sdk-rust");
  const manifest = join(sdkRust, "Cargo.toml");
  const problems = [];
  if (!existsSync(manifest)) {
    problems.push(`no sdk-rust checkout at ${sdkRust}`);
  } else {
    const sdkRustVersion = cargoWorkspaceVersion(readFileSync(manifest, "utf8"));
    if (sdkRustVersion !== version) {
      problems.push(`sdk-rust is version ${sdkRustVersion ?? "(none)"}, not ${version}`);
    }
    const sdkRustTag = gitOrNull(sdkRust, "describe", "--tags", "--exact-match", "HEAD");
    if (sdkRustTag !== null && sdkRustTag !== tag) {
      problems.push(`sdk-rust is at the tag ${sdkRustTag}, not ${tag}`);
    }
  }
  if (problems.length > 0) {
    const message = `${problems.join("; ")}: release sdk-rust at the same version first`;
    if (options["dry-run"]) {
      process.stderr.write(`release: warning: ${message}\n`);
    } else {
      fail(message);
    }
  }
}

// The assets in build/pack/ (the main package) and legacy/build/pack/ (the legacy package), each
// checked against the SHA256SUMS next to it. The release has them all, with one SHA256SUMS.
function checkAssets(pkg) {
  const tarballOf = (name) => `${name.replace(/^@/, "").replace("/", "-")}-${pkg.version}.tgz`;
  const legacyName = "@iceroot-network/sdk-legacy";
  const main = checkDirectory(packDir, "build/pack/", tarballOf(pkg.name), [
    "iceroot_sdk_bg.wasm",
    "iceroot-sdk-bytes.js",
    "iceroot_sdk_id_bg.wasm",
    "iceroot-sdk-id-bytes.js",
  ]);
  const legacy = checkDirectory(legacyPackDir, "legacy/build/pack/", tarballOf(legacyName), [
    "iceroot_sdk_legacy_bg.wasm",
    "iceroot-sdk-legacy-bytes.js",
  ]);
  const [module, idModule] = ["iceroot_sdk_bg.wasm", "iceroot_sdk_id_bg.wasm"].map((file) => main.module(file));
  const [legacyModule] = ["iceroot_sdk_legacy_bg.wasm"].map((file) => legacy.module(file));
  const allSums = `${main.sums.trim()}\n${legacy.sums.trim()}\n`;
  const directoryOf = new Map([
    ...main.expected.map((file) => [file, packDir]),
    ...legacy.expected.map((file) => [file, legacyPackDir]),
  ]);
  return {
    directoryOf,
    files: [...main.expected.filter((file) => file !== "SHA256SUMS"), ...legacy.expected.filter((file) => file !== "SHA256SUMS"), "SHA256SUMS"],
    tarball: main.tarball,
    legacyTarball: legacy.tarball,
    sums: allSums,
    allSums,
    module,
    idModule,
    legacyModule,
  };
}

// One pack directory: exactly the tarball, the modules, their bytes files and SHA256SUMS, each file
// matching its checksum; `module(file)` is the module that the tarball holds, which must be the
// one attached on its own.
function checkDirectory(dir, shown, tarball, modules) {
  const expected = [tarball, ...modules, "SHA256SUMS"];
  if (!existsSync(dir)) {
    fail(`${shown} is missing: run npm run pack and npm run pack:legacy, or leave out --no-build`);
  }
  const present = readdirSync(dir).sort();
  const missing = expected.filter((file) => !present.includes(file));
  const extra = present.filter((file) => !expected.includes(file));
  if (missing.length > 0 || extra.length > 0) {
    fail(`${shown} should hold exactly ${expected.join(", ")} (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"})`);
  }
  const sums = readFileSync(join(dir, "SHA256SUMS"), "utf8");
  const listed = new Map(
    sums
      .trim()
      .split("\n")
      .map((line) => line.split(/\s+/))
      .map(([digest, file]) => [file, digest]),
  );
  for (const file of expected.filter((f) => f !== "SHA256SUMS")) {
    const digest = sha256(readFileSync(join(dir, file)));
    if (listed.get(file) !== digest) {
      fail(`${file} does not match SHA256SUMS`);
    }
  }
  return {
    expected,
    tarball,
    sums,
    // Each module in the tarball's builds is the one attached on its own.
    module(file) {
      // The ID module is larger than execFileSync's default output limit of 1 MiB.
      const inTarball = execFileSync("tar", ["-xOzf", join(dir, tarball), `package/dist/web/${file}`], { maxBuffer: 64 * 1024 * 1024 });
      const attached = readFileSync(join(dir, file));
      if (!inTarball.equals(attached)) {
        fail(`${file} attached on its own differs from the one in the tarball`);
      }
      return attached;
    },
  };
}

function releaseNotes(pkg, tag, head, assets) {
  const url = `https://github.com/${repository}/releases/download/${tag}/${assets.tarball}`;
  const sdkRust = join(root, "..", "sdk-rust");
  const sdkRustCommit = gitOrNull(sdkRust, "rev-parse", "HEAD") ?? "unknown";
  const sdkRustTag = gitOrNull(sdkRust, "describe", "--tags", "--exact-match", "HEAD");
  const heartwood = heartwoodSource();
  const profiles = builtProfiles();
  const bindgen = lockedVersion("wasm-bindgen");
  const previous = gitOrNull(root, "describe", "--tags", "--abbrev=0", "--match", "v*", `${head}^`);
  const changes = git(root, "log", "--no-merges", "--format=- %s", previous ? `${previous}..${head}` : head)
    .split("\n")
    .filter(Boolean);
  const written = versionNotes(tag);

  return `Install from this release, with no registry account or token:

\`\`\`sh
npm install ${url}
\`\`\`

The legacy proofs are the separate package \`@iceroot-network/sdk-legacy\`, for proofs made before the IceRoot chain:

\`\`\`sh
npm install ${url.replace(assets.tarball, assets.legacyTarball)}
\`\`\`

Imports use the package name, \`${pkg.name}\`, so moving to a registry later changes only the dependency line.

## Contents

- sdk-rust: ${sdkRustTag ? `${sdkRustTag} (${sdkRustCommit})` : sdkRustCommit}
- heartwood-crypto: ${heartwood}
- Profiles: ${profiles}
- WebAssembly core module: ${assets.module.length} bytes, ${gzipSync(assets.module, { level: 9 }).length} bytes gzipped; the web, Node and classic-script builds share it
- WebAssembly ID module (\`@iceroot-network/sdk/id\`): ${assets.idModule.length} bytes, ${gzipSync(assets.idModule, { level: 9 }).length} bytes gzipped; loaded only by applications that import that entry
- WebAssembly legacy module (the separate package \`@iceroot-network/sdk-legacy\`, the only one with secp256k1): ${assets.legacyModule.length} bytes, ${gzipSync(assets.legacyModule, { level: 9 }).length} bytes gzipped; \`@iceroot-network/sdk\` holds no part of it
- Built with Rust ${rustVersion()} and wasm-bindgen ${bindgen}
${written ? `\n## Notes\n\n${written}\n` : ""}
## Assets

| Asset | What it is |
|---|---|
| \`${assets.tarball}\` | The npm package, with the WebAssembly modules built |
| \`${assets.legacyTarball}\` | The legacy npm package (ownership proofs of Solar addresses), with its WebAssembly module built |
| \`iceroot_sdk_bg.wasm\` | The core WebAssembly module on its own, for hosts that serve it separately |
| \`iceroot-sdk-bytes.js\` | The same module as an embedded byte array (global \`IceRootSdkWasmBytes\`) |
| \`iceroot_sdk_id_bg.wasm\` | The ID WebAssembly module on its own, for hosts that serve it separately |
| \`iceroot-sdk-id-bytes.js\` | The same module as an embedded byte array (global \`IceRootSdkIdWasmBytes\`) |
| \`iceroot_sdk_legacy_bg.wasm\` | The legacy WebAssembly module on its own, for hosts that serve it separately |
| \`iceroot-sdk-legacy-bytes.js\` | The same module as an embedded byte array (global \`IceRootSdkLegacyWasmBytes\`) |
| \`SHA256SUMS\` | SHA-256 of each asset above except itself |

\`\`\`text
${assets.sums.trim()}
\`\`\`

Check a download with \`sha256sum --check --ignore-missing SHA256SUMS\` (on macOS, \`shasum -a 256 --check --ignore-missing SHA256SUMS\`).

## Changes${previous ? ` since ${previous}` : ""}

${changes.join("\n") || "- No changes."}
`;
}

// The notes written for this version, if any.
function versionNotes(tag) {
  const file = join(root, "release-notes", `${tag}.md`);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : null;
}

// Where heartwood-crypto comes from, as wasm/Cargo.lock records it.
function heartwoodSource() {
  const lock = readFileSync(join(root, "wasm", "Cargo.lock"), "utf8");
  const match = /\[\[package\]\]\nname = "heartwood-crypto"\nversion = "([^"]+)"\nsource = "git\+([^"]+)"/.exec(lock);
  if (match === null) {
    fail("wasm/Cargo.lock has no git source for heartwood-crypto");
  }
  const [, version, source] = match;
  const [location, commit] = source.split("#");
  const url = new URL(location.replace(/^ssh:\/\/git@[^/]+\//, "https://github.com/"));
  const pin = url.searchParams.get("tag") ?? url.searchParams.get("rev") ?? url.searchParams.get("branch");
  const repo = `${url.origin}${url.pathname.replace(/\.git$/, "")}`;
  return `${version} from ${repo}${pin ? ` at ${pin}` : ""} (commit ${commit})`;
}

function lockedVersion(name) {
  const lock = readFileSync(join(root, "wasm", "Cargo.lock"), "utf8");
  return new RegExp(`\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1] ?? "unknown";
}

function rustVersion() {
  try {
    return execFileSync("rustc", ["--version"], { cwd: join(root, "wasm"), encoding: "utf8" }).trim().split(" ")[1];
  } catch {
    return "unknown";
  }
}

// The built-in profiles of the built Node package, with their backends.
function builtProfiles() {
  const script = `
    const { profiles } = await import(${JSON.stringify(join(root, "dist", "node", "index.js"))});
    const out = [];
    for (const [name, make] of Object.entries(profiles)) {
      try {
        const p = make({ relays: ["http://127.0.0.1:1/api"] });
        out.push(p.id + " (backend " + p.backend + ", keys " + p.keyScheme + ")");
      } catch {
        out.push(name);
      }
    }
    console.log(out.join(", "));
  `;
  try {
    return execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim();
  } catch {
    fail("the built Node package could not be loaded to list its profiles");
  }
}

// Helpers ------------------------------------------------------------------------------------

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function gitOrNull(cwd, ...args) {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
}

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

function fail(message) {
  process.stderr.write(`release: ${message}\n`);
  process.exit(1);
}
