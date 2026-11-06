// The legacy package's browser build under the page policy script-src 'self' 'wasm-unsafe-eval':
// the pages are served from the legacy/ directory, after `npm run build` and `npm run build:test`
// there (or `npm --prefix legacy run build` and `build:test`).

import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { serve } from "../../../test/browser/static-server.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
let server: { url: string; close: () => Promise<void> };

test.beforeAll(async () => {
  server = await serve(ROOT);
});

test.afterAll(async () => {
  await server.close();
});

/** Opens `path` and returns the page's report; `wasm` collects the paths of the `.wasm` files it asked for. */
async function report(page: Page, path: string, wasm: string[]): Promise<Record<string, unknown>> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith(".wasm")) {
      wasm.push(pathname);
    }
  });
  await page.goto(`${server.url}${path}`);
  const output = page.locator("#report[data-done]");
  await expect(output).toBeAttached();
  const text = await output.textContent();
  expect(errors).toEqual([]);
  return JSON.parse(text ?? "{}") as Record<string, unknown>;
}

const LEGACY_MODULE = "iceroot_sdk_legacy_bg.wasm";
const LEGACY_PATH = `/dist/web/${LEGACY_MODULE}`;
const TEST_LEGACY_PATH = `/build/test/dist/web/${LEGACY_MODULE}`;

test("every legacy ownership proof vector runs in the browser", async ({ page }) => {
  // sdk-rust's vectors, from the checkout next to the repository that holds this package.
  const vectors = readFileSync(new URL("../../../../sdk-rust/vectors/sdk/S08-ownership-proofs.jsonl", import.meta.url), "utf8");
  await page.route("**/vectors/S08-ownership-proofs.jsonl", (route) => route.fulfill({ body: vectors, contentType: "text/plain" }));
  const wasm: string[] = [];
  const result = await report(page, "/test/contexts/chromium/legacy.html", wasm);
  // The page starts the published build and the test build, each from its own URL: two legacy
  // modules, and no module of the main package.
  expect([...wasm].sort()).toEqual([TEST_LEGACY_PATH, LEGACY_PATH]);
  expect(result["failures"]).toEqual([]);
  expect(result["records"]).toBe(119);
  // 112 records match; 7 are the documented cases where the SDK is stricter than the Legacy Signer.
  expect(result["tally"]).toEqual({ matched: 112, divergent: 7 });
});
