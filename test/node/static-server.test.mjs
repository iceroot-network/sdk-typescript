// The static file server of the browser tests serves files under its directory only: a sibling
// directory whose name starts with the served directory's name is outside it.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { serve } from "../browser/static-server.mjs";

/** The status of a GET of `path`, sent as written (no dot-segment is resolved by the client). */
function status(base, path) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method: "GET" }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    })
      .on("error", reject)
      .end();
  });
}

test("a sibling directory that shares the served directory's name prefix is not served", async () => {
  const parent = mkdtempSync(join(tmpdir(), "static-server-"));
  const served = join(parent, "site");
  const sibling = join(parent, "site-evil");
  mkdirSync(served);
  mkdirSync(sibling);
  writeFileSync(join(served, "index.html"), "<p>inside</p>");
  writeFileSync(join(sibling, "secret.txt"), "outside");
  const server = await serve(served);
  try {
    assert.equal(await status(server.url, "/index.html"), 200);
    assert.equal(await status(server.url, "/..%2fsite-evil/secret.txt"), 404);
    assert.equal(await status(server.url, "/..%2f..%2f"), 404);
  } finally {
    await server.close();
    rmSync(parent, { recursive: true, force: true });
  }
});
