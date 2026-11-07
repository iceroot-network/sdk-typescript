// The end-to-end run in Chromium (page.js), through the browser build of the package. Run by the
// Makefile's sdk-3b-e2e target, which has built the package and chosen the artifacts directory:
//
//   ICEROOT_E2E_ENV_FILE=... ICEROOT_E2E_ARTIFACTS=... npx playwright test -c playwright.e2e.config.ts
//
// The test passes when the page ran and its report was written; the verdict on the cases is
// summary.mjs's. Chromium does not run on every machine this repository is built on: the run is made
// where Playwright's Chromium works.

import { spawnSync } from "node:child_process";

import { expect, test, type ConsoleMessage } from "@playwright/test";

import { ConsoleCheck } from "./console-check.mjs";
import { EnvironmentError, settingsFromProcess, ROOT } from "./environment.mjs";
import { writeResults } from "./results.mjs";
import { ENDPOINT_MAX_BODY, serveE2e } from "./server.mjs";

test("the end-to-end run in Chromium", async ({ page }) => {
  let settings;
  try {
    settings = settingsFromProcess();
  } catch (error) {
    if (error instanceof EnvironmentError) {
      throw new Error(`e2e: ${error.message}`);
    }
    throw error;
  }
  if (settings.artifacts === undefined) {
    throw new Error("e2e: ICEROOT_E2E_ARTIFACTS is not set");
  }
  const bound = settings.rounds * settings.slotsPerRound * settings.slotSeconds * 1000;
  test.setTimeout(2 * bound + 10 * 60_000);

  const services: Record<string, { url: string; token?: string; maxBody?: number }> = {};
  if (settings.live) {
    services["relay"] = { url: settings.relay as string };
    settings.otherRelays.forEach((url: string, index: number) => {
      services[`relay${index + 1}`] = { url };
    });
    services["indexer"] = { url: settings.indexer as string };
  }
  if (settings.endpoint !== undefined) {
    services["endpoint"] = { url: settings.endpoint, token: settings.endpointToken, maxBody: ENDPOINT_MAX_BODY };
  }
  const server = await serveE2e(ROOT, {
    services,
    config: {
      live: settings.live,
      chainId: settings.chainId,
      genesisHash: settings.genesisHash,
      phrase: settings.phrase,
      funderIndex: settings.funders.chromium,
      validatorIndex: settings.validators.chromium,
      otherRelays: settings.otherRelays.length,
      hasEndpoint: settings.endpoint !== undefined,
      pollMs: settings.pollMs,
      txTimeoutMs: settings.txTimeoutMs,
      indexerWaitMs: settings.indexerWaitMs,
      maxHeight: settings.maxHeight,
    },
  });
  try {
    // The page's console: every error fails "the page raised no error" except the refusals the table in
    // console-check.mjs lists for the case and step that expects them. The signing worker's probe fetch is
    // refused by the worker's policy, and the browser may report that refusal as a console error: that one
    // message, from that worker, is the probe working, not a page error.
    const check = new ConsoleCheck({
      probe: (message: ConsoleMessage) => {
        const from = message.worker()?.url() ?? "";
        // The report names the probed address, or only the policy that refused it.
        const aboutProbe = `${message.text()} ${message.location().url}`.includes("/relay/network/list") || /Content Security Policy|ERR_BLOCKED_BY_CSP/i.test(message.text());
        return from.endsWith("/sandboxed/test/e2e/signer-worker.js") && aboutProbe;
      },
    });
    page.on("pageerror", (error) => check.pageError(error));
    page.on("console", (message) => {
      check.message(message);
      console.log(`chromium: ${message.text()}`);
    });
    await page.goto(`${server.url}/test/e2e/page.html`);
    const output = page.locator("#report[data-done]");
    await expect(output).toBeAttached({ timeout: 2 * bound + 5 * 60_000 });
    const report = JSON.parse((await output.textContent()) ?? "{}");
    if (report.cases !== undefined && report.error === undefined) {
      report.cases["1"].steps.push(check.step());
      if (check.probes.length > 0) {
        report.cases["13"].steps.push({ name: "the browser reported the signing worker's probe as refused by the worker's policy", status: "PASS", detail: `${check.probes.length} report` });
      }
      // Case 15: the legacy package's own browser tests, which replay the stored Solar proofs.
      const started = Date.now();
      const legacy = spawnSync("npx", ["playwright", "test", "-c", "legacy/playwright.config.ts", "--project=chromium"], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, ICEROOT_E2E_ENV_FILE: "", ICEROOT_E2E_ARTIFACTS: "" },
      });
      const text = `${legacy.stdout}\n${legacy.stderr}`;
      const passed = Number((/(\d+) passed/.exec(text) ?? [])[1] ?? "NaN");
      const failed = Number((/(\d+) failed/.exec(text) ?? [])[1] ?? "0");
      report.cases["15"].steps.push({
        name: "the legacy package's Chromium tests replay the stored Solar proofs",
        status: legacy.status === 0 && failed === 0 && passed > 0 ? "PASS" : "FAIL",
        detail: `${passed} passed, ${failed} failed (status ${legacy.status})`,
        ms: Date.now() - started,
      });
      const counts = { PASS: 0, FAIL: 0, "NOT RUN": 0 } as Record<string, number>;
      for (const entry of Object.values(report.cases) as { steps: { status: string }[]; status?: string; ran?: number }[]) {
        entry.status = entry.steps.some((s) => s.status === "FAIL") ? "FAIL" : entry.steps.some((s) => s.status === "NOT RUN") || entry.steps.length === 0 ? "NOT RUN" : "PASS";
        entry.ran = entry.steps.filter((s) => s.status !== "NOT RUN").length;
        counts[entry.status] += 1;
      }
      report.counts = counts;
    }
    writeResults(settings.artifacts, report, settings.runId);
    expect(report.error, "the page stopped before its cases").toBeUndefined();
  } finally {
    await server.close();
  }
});
