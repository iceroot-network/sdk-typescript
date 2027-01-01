// Regression test for #115: readBody must copy each chunk as it arrives so a transport
// that reuses one buffer cannot overwrite earlier chunks or the returned body.

import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function loadHttp() {
  const built = await esbuild.build({
    entryPoints: [join(root, "src", "internal", "http.ts")],
    bundle: true,
    write: false,
    format: "esm",
    plugins: [
      {
        name: "mock-bindings",
        setup(build) {
          build.onResolve({ filter: /\/bindings\.js$/ }, () => ({
            path: "mock-bindings",
            namespace: "mock",
          }));
          build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: `
              export function call(fn) {
                return fn({
                  checkRelay(r) { return r; },
                  decode() { return null; },
                  RequestBudgetHandle: class {
                    acquire() { return 0; }
                    recordStatus() {}
                    recordDelay() {}
                    recordResponse() {}
                    canStart() { return true; }
                    waitMs() { return 0; }
                    free() {}
                  },
                  wipeStack() {},
                });
              }
            `,
            loader: "js",
          }));
        },
      },
    ],
  });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`;
  return import(dataUrl);
}

test("Relays.send copies reused transport chunk buffers across multi-chunk and single-chunk bodies", async () => {
  const { Relays } = await loadHttp();

  // Case 1: Two chunks yielded from the same reused Uint8Array buffer
  const sharedMulti = new Uint8Array(6);
  const multiTransport = async () => ({
    status: 200,
    type: "basic",
    headers: new Headers(),
    body: {
      async *[Symbol.asyncIterator]() {
        sharedMulti.set(Buffer.from("hello "));
        yield sharedMulti;
        sharedMulti.set(Buffer.from("world!"));
        yield sharedMulti;
      },
    },
  });

  const relaysMulti = new Relays(["http://127.0.0.1:4003/api"], multiTransport, 5000, [], false);
  const resMulti = await relaysMulti.send({ method: "GET", target: "/status", headers: "[]" }, (a) => a);
  assert.equal(Buffer.from(resMulti.body).toString("utf8"), "hello world!");

  // Case 2: Single chunk mutated by transport after yielding
  const sharedSingle = new Uint8Array(Buffer.from('{"ok":true}'));
  const singleTransport = async () => ({
    status: 200,
    type: "basic",
    headers: new Headers(),
    body: {
      async *[Symbol.asyncIterator]() {
        yield sharedSingle;
      },
    },
  });

  const relaysSingle = new Relays(["http://127.0.0.1:4003/api"], singleTransport, 5000, [], false);
  const resSingle = await relaysSingle.send({ method: "GET", target: "/status", headers: "[]" }, (a) => a);
  sharedSingle.fill(0x58); // 'X'
  assert.equal(Buffer.from(resSingle.body).toString("utf8"), '{"ok":true}');
});
