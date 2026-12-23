// Checks the submit-verdict classifier of the live asset-release script (test/live/asset-release.mjs)
// against the same outcome rule as the quickstarts: already_in_pool and already_confirmed naming the
// transaction count as sent, excess and matching refusals are refused, and anything ambiguous is unknown.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { root } from "./helpers.mjs";

const TX = "ab".repeat(32);
const OTHER = "cd".repeat(32);

test("test/live/asset-release.mjs classifies submit outcomes without misreporting known or ambiguous answers", async () => {
  const { submitVerdict } = await import("../live/asset-release.mjs");
  assert.equal(typeof submitVerdict, "function");

  assert.deepEqual(
    submitVerdict({ accepted: [{ hash: TX }], broadcast: [{ hash: TX }], excess: [], invalid: [] }, TX),
    { kind: "sent" },
  );
  for (const refusal of ["already_in_pool", "already_confirmed"]) {
    assert.deepEqual(
      submitVerdict(
        {
          accepted: [],
          broadcast: [],
          excess: [],
          invalid: [{ index: 0, transaction_identifier: { hash: TX }, error: { code: 3000, message: "transaction_refused", retriable: false, details: { refusal } } }],
        },
        TX,
      ),
      { kind: "sent" },
    );
  }

  const excess = submitVerdict(
    { accepted: [], broadcast: [], excess: [{ transaction_identifier: { hash: TX }, reason: "pool_full" }], invalid: [] },
    TX,
  );
  assert.equal(excess.kind, "refused");
  assert.match(excess.detail, /pool_full/);

  const refused = submitVerdict(
    {
      accepted: [],
      broadcast: [],
      excess: [],
      invalid: [{ index: 0, transaction_identifier: { hash: TX }, error: { code: 3000, message: "transaction_refused", retriable: false, details: { refusal: "fee_too_low" } } }],
    },
    TX,
  );
  assert.equal(refused.kind, "refused");
  assert.match(refused.detail, /fee_too_low/);

  // Missing transaction_identifier on already_in_pool, or a verdict naming another hash, stays unknown.
  for (const answer of [
    {
      accepted: [],
      broadcast: [],
      excess: [],
      invalid: [{ index: 0, error: { code: 3000, message: "transaction_refused", retriable: false, details: { refusal: "already_in_pool" } } }],
    },
    { accepted: [{ hash: OTHER }], broadcast: [{ hash: OTHER }], excess: [], invalid: [] },
    { accepted: [], broadcast: [], excess: [{ transaction_identifier: { hash: OTHER }, reason: "pool_full" }], invalid: [] },
  ]) {
    const verdict = submitVerdict(answer, TX);
    assert.equal(verdict.kind, "unknown", JSON.stringify(answer));
  }
});

test("test/live/asset-release.mjs still exits 2 with its usage message when run directly without ICEROOT_LIVE_GENESIS_HASH", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "ICEROOT_LIVE_GENESIS_HASH"));
  const run = spawnSync(process.execPath, [join(root, "test", "live", "asset-release.mjs")], { encoding: "utf8", env });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /ICEROOT_LIVE_GENESIS_HASH/);
});
