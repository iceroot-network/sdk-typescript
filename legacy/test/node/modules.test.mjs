// The legacy package loads its one module and nothing of @iceroot-network/sdk: importing its entry
// in Node reads and compiles the legacy module alone, and works without the main package's files.
// Each case runs a program in a child process with the recorder of the main package's tests
// (test/node/modules/record.mjs), which notes every module compiled, every `.wasm` file read and
// every fetch.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { dist, root } from "./helpers.mjs";

const RECORDER = join(root, "..", "test", "node", "modules", "record.mjs");
const size = (build, file) => statSync(join(dist, build, file)).size;
const LEGACY_BYTES = size("node", "iceroot_sdk_legacy_bg.wasm");
const href = (build, file) => pathToFileURL(join(dist, build, file)).href;

/** The sizes of the package's module among the modules a process compiled (Node compiles modules of its own). */
const packageModules = (record) => record.compiled.map((entry) => entry.bytes).filter((bytes) => bytes === LEGACY_BYTES);

/** Runs `program` (an ES module) with the recorder; returns what the process did and printed. */
function run(program) {
  const stdout = execFileSync(process.execPath, ["--import", RECORDER, "--input-type=module", "-e", program], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const at = stdout.lastIndexOf("@@RECORD@@");
  assert.ok(at >= 0, stdout);
  return { record: JSON.parse(stdout.slice(at + "@@RECORD@@".length)), output: stdout.slice(0, at).trim() };
}

test("importing the legacy entry in Node reads and compiles the legacy module only, and works alone", () => {
  const { record, output } = run(`
    const legacy = await import(${JSON.stringify(href("node", "index.js"))});
    await legacy.initLegacy();
    const account = legacy.IceRootAccount.parse("ice1q8y55x5z8dr5uepshat727uvt328lfkklzwvvmt4p42qlcrggxtsk8zw2r");
    console.log(legacy.isLegacyInitialized(), account.network);
  `);
  assert.equal(output, "true mainnet");
  assert.deepEqual(packageModules(record), [LEGACY_BYTES]);
  assert.deepEqual(record.read, ["iceroot_sdk_legacy_bg.wasm"]);
  assert.deepEqual(record.fetched, []);
});

test("the web build of the legacy entry loads the legacy module on initLegacy and not before", () => {
  const { record, output } = run(`
    import { readFileSync } from "node:fs";
    const legacy = await import(${JSON.stringify(href("web", "index.js"))});
    const before = legacy.isLegacyInitialized();
    let refusal;
    try {
      legacy.IceRootAccount.parse("ice1x");
    } catch (error) {
      refusal = [error.code, error.message.includes("initLegacy")].join(" ");
    }
    await legacy.initLegacy(readFileSync(${JSON.stringify(join(dist, "web", "iceroot_sdk_legacy_bg.wasm"))}));
    await legacy.initLegacy();
    console.log(before, refusal, legacy.isLegacyInitialized());
  `);
  assert.equal(output, "false SdkNotInitialized true true");
  assert.deepEqual(packageModules(record), [LEGACY_BYTES]);
  assert.deepEqual(record.fetched, []);
});

test("the web build of the legacy entry reaches the legacy module's files and none of the other modules'", async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(join(dist, "web", "index.js"), "utf8");
  assert.ok(text.includes("./iceroot_sdk_legacy.js"));
  assert.ok(!text.includes("./iceroot_sdk.js") && !text.includes("iceroot_sdk_bg.wasm") && !text.includes("iceroot_sdk_id"));
  // Neither the entry nor a chunk it imports names a file of the main package.
  for (const match of text.matchAll(/from\s*"\.\/([^"]+\.js)"/g)) {
    const chunk = readFileSync(join(dist, "web", match[1]), "utf8");
    assert.ok(!/iceroot[_-]sdk[_-]id|iceroot_sdk\.js|iceroot_sdk_bg\.wasm/.test(chunk), `${match[1]} names a file of the main package`);
  }
});
