// The browser build under the page policy script-src 'self' 'wasm-unsafe-eval'.

import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { serve } from "./static-server.mjs";

const vectors = (await import("../vectors/wasm-native.json", { with: { type: "json" } })).default;
const transactions = vectors.transactions.cases.length;

const ROOT = new URL("../..", import.meta.url).pathname;
let server: { url: string; close: () => Promise<void> };

test.beforeAll(async () => {
  server = await serve(ROOT);
});

test.afterAll(async () => {
  await server.close();
});

/**
 * Opens `path` and returns the page's report. The `.wasm` and ID-module files the page asked the
 * server for are noted in `requested`, to check which of the package's two modules a page loads.
 */
async function report(page: Page, path: string, requested: string[] = []): Promise<Record<string, unknown>> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const name = new URL(request.url()).pathname.split("/").pop() ?? "";
    if (name.endsWith(".wasm") || name.includes("iceroot_sdk_id")) {
      requested.push(name);
    }
  });
  await page.goto(`${server.url}${path}`);
  const output = page.locator("#report[data-done]");
  await expect(output).toBeAttached();
  const text = await output.textContent();
  expect(errors).toEqual([]);
  return JSON.parse(text ?? "{}") as Record<string, unknown>;
}

const selections = vectors.vote.selections.length;

const CORE_MODULE = "iceroot_sdk_bg.wasm";
const ID_MODULE = "iceroot_sdk_id_bg.wasm";

test("the published browser build matches native Rust", async ({ page }) => {
  const requested: string[] = [];
  const result = await report(page, "/test/contexts/chromium/index.html", requested);
  // A page that does not use the IceRoot chain's formats asks for the core module only: neither
  // the ID module nor its glue is requested.
  expect(requested).toEqual([CORE_MODULE]);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  expect(result["voteSelections"]).toBe(selections);
  expect(result["keystoresOpened"]).toBe(1);
  expect(result["hasFixedAux"]).toBe(false);
  expect(result["verifiedSignatures"]).toBe(25);
  expect(result["verifiedTransactions"]).toBe(transactions);
  expect(result["freshTransactions"]).toBe(transactions);
  expect(result["fixedAuxTransactions"]).toBe(0);
});

test("the test browser build signs byte for byte as native Rust", async ({ page }) => {
  const result = await report(page, "/test/contexts/chromium/index.html?build=test");
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  expect(result["voteSelections"]).toBe(selections);
  expect(result["keystoresOpened"]).toBe(1);
  expect(result["fixedAuxSignatures"]).toBe(25);
  expect(result["fixedAuxTransactions"]).toBe(transactions);
});

test("every ownership proof vector runs in the browser", async ({ page }) => {
  // sdk-rust's vectors, from the checkout next to this repository.
  const vectors = readFileSync(new URL("../../../sdk-rust/vectors/sdk/S08-ownership-proofs.jsonl", import.meta.url), "utf8");
  await page.route("**/vectors/S08-ownership-proofs.jsonl", (route) => route.fulfill({ body: vectors, contentType: "text/plain" }));
  const requested: string[] = [];
  const result = await report(page, "/test/contexts/chromium/ownership.html", requested);
  expect(requested).toEqual([CORE_MODULE]);
  expect(result["failures"]).toEqual([]);
  expect(result["records"]).toBe(119);
  // 112 records match; 7 are the documented cases where the SDK is stricter than the Legacy Signer.
  expect(result["tally"]).toEqual({ matched: 112, divergent: 7 });
});

test("every vector of the IceRoot chain's formats and the three transactions run in the browser", async ({ page }) => {
  const requested: string[] = [];
  const result = await report(page, "/test/contexts/chromium/id.html", requested);
  expect(result["failures"]).toEqual([]);
  expect(result["ok"]).toBe(true);
  // This page calls init() and initId(): both modules, each fetched once, and no other.
  expect([...requested].sort()).toEqual([CORE_MODULE, ID_MODULE]);
  expect(result["wasm"]).toEqual([CORE_MODULE, ID_MODULE]);
  expect(result["tally"]).toMatchObject({
    "I02 transactions": 26,
    "I03 signing payloads": 22,
    "I01 records": 111,
    "I07 records": 78,
    "I09 records": 80,
    "I10 records": 15,
    "I14 records": 68,
    "transactions signed and decoded": 3,
    "generated keys signed": 1,
    "proofs": 7,
    "authorization checks": 3,
    "chain.parseAddress": 12,
    "fee schedule round trips": 1,
  });
});

test("a page that imports only the id entry loads the ID module and not the core module", async ({ page }) => {
  const requested: string[] = [];
  const result = await report(page, "/test/contexts/chromium/id-only.html", requested);
  expect(result["ok"]).toBe(true);
  expect(result["before"]).toBe(false);
  expect(requested).toEqual([ID_MODULE]);
  expect(result["wasm"]).toEqual([ID_MODULE]);
});

test("without 'wasm-unsafe-eval' init() fails with WasmLoadFailed", async ({ page }) => {
  const result = await report(page, "/no-wasm-eval/test/contexts/chromium/index.html");
  expect(result["ok"]).toBe(false);
  expect(result["initError"]).toBe("WasmLoadFailed");
});
