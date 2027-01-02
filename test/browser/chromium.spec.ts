// The browser build under the page policy script-src 'self' 'wasm-unsafe-eval'.

import { expect, test, type Page } from "@playwright/test";

import { serve } from "./static-server.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
let server: { url: string; close: () => Promise<void> };

test.beforeAll(async () => {
  server = await serve(ROOT);
});

test.afterAll(async () => {
  await server.close();
});

/** What a page asked the server for: its `.wasm` files, its ID-module files and every path. */
interface Requests {
  /** The full path of every request whose last segment ends in `.wasm`. */
  wasm: string[];
  /** The full path of every request for a file of the ID module (its glue or its module). */
  idFiles: string[];
  /** The full path of every request. */
  all: string[];
}

/**
 * Opens `path` and returns the page's report. The requests the page made are recorded in
 * `requests`, to check which of the package's modules a page loads.
 */
async function report(
  page: Page,
  path: string,
  requests: Requests = { wasm: [], idFiles: [], all: [] },
): Promise<Record<string, unknown>> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    requests.all.push(pathname);
    if (pathname.endsWith(".wasm")) {
      requests.wasm.push(pathname);
    }
    if (pathname.includes("iceroot_sdk_id") || pathname.includes("iceroot-sdk-id")) {
      requests.idFiles.push(pathname);
    }
  });
  await page.goto(`${server.url}${path}`);
  const output = page.locator("#report[data-done]");
  await expect(output).toBeAttached();
  const text = await output.textContent();
  expect(errors).toEqual([]);
  return JSON.parse(text ?? "{}") as Record<string, unknown>;
}

function newRequests(): Requests {
  return { wasm: [], idFiles: [], all: [] };
}

// The file names of the modules, as the page reports them, and their paths in the web build.
const CORE_MODULE = "iceroot_sdk_bg.wasm";
const ID_MODULE = "iceroot_sdk_id_bg.wasm";
const CORE_PATH = `/dist/web/${CORE_MODULE}`;
const ID_PATH = `/dist/web/${ID_MODULE}`;

test("the published browser build loads the core module alone and uses it", async ({ page }) => {
  const requests = newRequests();
  const result = await report(page, "/test/contexts/chromium/core.html", requests);
  // A page that does not use the IceRoot chain's formats asks for the core module only: neither
  // the ID module nor its glue is requested.
  expect(requests.wasm).toEqual([CORE_PATH]);
  expect(requests.idFiles).toEqual([]);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  expect(result["words"]).toBe(24);
});

test("every vector of the IceRoot chain's formats and the three transactions run in the browser", async ({ page }) => {
  const requests = newRequests();
  const result = await report(page, "/test/contexts/chromium/id.html", requests);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  // This page calls init() and initId(): both modules, each fetched once, and no other.
  expect([...requests.wasm].sort()).toEqual([CORE_PATH, ID_PATH]);
  expect(result["wasm"]).toEqual([CORE_MODULE, ID_MODULE]);
  // The browser's module has no validator builder: the 9 transactions of a validator in the stored
  // vectors (share declarations, registrations, key updates) are not built here, and the proofs of
  // a validator's keys are not made (the Node build has all of them: 26, 22 and 7).
  expect(result["tally"]).toMatchObject({
    "I02 transactions": 17,
    "I03 signing payloads": 13,
    "I01 records": 111,
    "I07 records": 78,
    "I09 records": 80,
    "I10 records": 15,
    "I14 records": 68,
    "transactions signed and decoded": 3,
    "generated keys signed": 1,
    "proofs": 3,
    "authorization checks": 3,
    "chain.parseAddress": 12,
    "fee schedule round trips": 1,
  });
});

test("a page that imports only the id entry loads the ID module and not the core module", async ({ page }) => {
  const requests = newRequests();
  const result = await report(page, "/test/contexts/chromium/id-only.html", requests);
  expect(result["ok"]).toBe(true);
  expect(result["before"]).toBe(false);
  expect(requests.wasm).toEqual([ID_PATH]);
  // Neither the core glue nor the core module is requested.
  expect(requests.all.filter((path) => path.endsWith("/iceroot_sdk.js") || path.endsWith("/iceroot_sdk_bg.wasm"))).toEqual([]);
  expect(result["wasm"]).toEqual([ID_MODULE]);
});

test("the finality surface runs in the browser from the ID entry alone, and the wait loop runs on a real Response", async ({ page }) => {
  const requests = newRequests();
  const result = await report(page, "/test/contexts/chromium/finality.html", requests);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  // Only the ID module is fetched: the page never imports the root entry.
  expect(requests.wasm).toEqual([ID_PATH]);
  expect(result["wasm"]).toEqual([ID_MODULE]);
  expect(requests.all.filter((path) => path.endsWith("/iceroot_sdk.js") || path.endsWith("/iceroot_sdk_bg.wasm"))).toEqual([]);
  expect(result["tally"]).toMatchObject({ routes: 5, answers: 16, "typed views": 7, "finality members": 8, "relay-only operations refused": 5, "wait steps": 26 });
  expect(result["loop"]).toEqual({
    final: true,
    block: { index: 2, hash: "a6e1edb0c522f458fa609ad9d1c8afbc3690da80b37ff91f383bbfbf6d48ccbe" },
    finalizedHeight: 2,
    slept: [2000, 2000, 2000],
    requests: [
      "POST /network/list",
      "POST /network/configuration",
      "POST /block/transaction",
      "POST /network/status",
      "POST /finality/stall",
      "POST /network/status",
      "POST /block/transaction",
    ],
  });
});

test("the indexer client runs in the browser from the ID entry alone, and reads the event stream as a web stream", async ({ page }) => {
  const requests = newRequests();
  const result = await report(page, "/test/contexts/chromium/indexer.html", requests);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  // Only the ID module is fetched: the page never imports the root entry.
  expect(requests.wasm).toEqual([ID_PATH]);
  expect(result["wasm"]).toEqual([ID_MODULE]);
  expect(requests.all.filter((path) => path.endsWith("/iceroot_sdk.js") || path.endsWith("/iceroot_sdk_bg.wasm"))).toEqual([]);
  expect(result["tally"]).toMatchObject({
    routes: 14,
    "corrected examples": 2,
    "stream events": 11,
    cuttings: 7,
    resumptions: 4,
    "stream errors as values": 4,
    "declaration round trips": 5,
    "vote snapshot": 12,
    "error classes": 7,
  });
  // The transport: the stream was read one byte at a time from a web stream, dropped in the middle
  // of the frame of event 6 and resumed with Last-Event-ID 5; every event arrived once.
  const transport = result["transport"] as Record<string, unknown>;
  expect(transport["configuredNetwork"]).toBe("iceroot-devnet");
  expect(transport["declarationsTotal"]).toBe(1);
  expect(transport["ids"]).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  expect(transport["partialDropped"]).toBe(true);
  expect(transport["delayMs"]).toBe(3000);
  expect(transport["resumedCursor"]).toEqual({ lastId: "5", epoch: "0123456789abcdef" });
  const seen = transport["requests"] as { path: string; search: string; method: string; lastEventId?: string; accept?: string }[];
  const streams = seen.filter((request) => request.path === "/events");
  expect(streams.map((request) => [request.method, request.search, request.lastEventId, request.accept])).toEqual([
    ["GET", "?epoch=", undefined, "text/event-stream"],
    ["GET", "?after=5&epoch=0123456789abcdef", "5", "text/event-stream"],
  ]);
  expect(seen.filter((request) => request.path !== "/events").every((request) => request.method === "POST")).toBe(true);
});

test("without 'wasm-unsafe-eval' init() fails with WasmLoadFailed", async ({ page }) => {
  const result = await report(page, "/no-wasm-eval/test/contexts/chromium/core.html");
  expect(result["ok"]).toBe(false);
  expect(result["initError"]).toBe("WasmLoadFailed");
});
