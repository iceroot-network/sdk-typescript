// The example wallet (examples/vite-react-wallet) is built the way an app builds it: the packed package
// installed into it, its sources type-checked with TypeScript 7 and 5.7, and Vite's production build run.
// It needs no chain: the wallet connects when it is opened in a browser.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { root } from "./helpers.mjs";

const EXAMPLE = join(root, "examples", "vite-react-wallet");

test("the example wallet type-checks and builds, and its build carries both WebAssembly modules and a page policy", { timeout: 300_000 }, () => {
  rmSync(join(EXAMPLE, "dist"), { recursive: true, force: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT"));
  const run = spawnSync(process.execPath, ["scripts/example.mjs", "build", "--relay", "http://127.0.0.1:27669/api"], { cwd: root, encoding: "utf8", env });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const assets = readdirSync(join(EXAMPLE, "dist", "assets"));
  assert.ok(assets.some((name) => /^iceroot_sdk_bg-.*\.wasm$/.test(name)), "the core module");
  assert.ok(assets.some((name) => /^iceroot_sdk_id_bg-.*\.wasm$/.test(name)), "the module of the chain's formats");
  assert.ok(existsSync(join(EXAMPLE, "dist", "index.html")));
  const page = readFileSync(join(EXAMPLE, "dist", "index.html"), "utf8");
  assert.match(page, /wasm-unsafe-eval/);
  assert.match(page, /connect-src &#39;self&#39; http:\/\/127\.0\.0\.1:27669/);
});
