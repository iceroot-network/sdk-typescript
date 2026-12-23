// The Tauri quickstart's native send sample (docs/quickstart/tauri.md) is extracted from the page's
// text, stripped of TypeScript types with esbuild, and run against the built Tauri entry with a
// mock IPC bridge so the page and its send-outcome rules cannot drift apart.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as esbuild from "esbuild";

import * as tauriSdk from "../../dist/tauri/index.js";
import { root } from "./helpers.mjs";

function extractSample(firstLine) {
  const page = readFileSync(join(root, "docs", "quickstart", "tauri.md"), "utf8");
  const start = page.indexOf(firstLine);
  assert.ok(start > 0, `${firstLine} is in docs/quickstart/tauri.md`);
  const end = page.indexOf("\n```", start);
  return page.slice(start, end);
}

function loadSender() {
  const ts = extractSample("// src/send.ts");
  const js = esbuild.transformSync(ts, { loader: "ts", format: "cjs", target: "es2022" }).code;
  const module = { exports: {} };
  const load = new Function("require", "module", "exports", js);
  load((specifier) => {
    assert.equal(specifier, "@iceroot-network/sdk/tauri");
    return tauriSdk;
  }, module, module.exports);
  return module.exports;
}

test("the Tauri quickstart and docs index reflect native IdWallet support", () => {
  const tauriDoc = readFileSync(join(root, "docs", "quickstart", "tauri.md"), "utf8");
  const docsIndex = readFileSync(join(root, "docs", "README.md"), "utf8");
  assert.doesNotMatch(tauriDoc, /not in the plugin yet|not available yet/i);
  assert.doesNotMatch(docsIndex, /not in the plugin yet/i);
});

test("the Tauri quickstart sender counts broadcast: false as sent and guards double presses", async () => {
  const { createTransferSender } = await loadSender();
  const calls = [];
  let release;
  const saved = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      const name = command.replace(/^plugin:iceroot\|/, "");
      calls.push([name, args]);
      if (name === "id_draft_sign") return { signed: 41, id: "ab".repeat(32), summary: "{}" };
      if (name === "id_signed_submit") {
        await new Promise((resolve) => {
          release = resolve;
        });
        return { id: "ab".repeat(32), broadcast: false };
      }
      if (name === "id_signed_release") return undefined;
      throw new Error(`unexpected command: ${name}`);
    },
  };
  try {
    const sender = createTransferSender();
    const first = sender.confirm(10);
    const second = sender.confirm(10);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(calls.filter(([name]) => name === "id_draft_sign").length, 1);
    assert.equal(calls.filter(([name]) => name === "id_signed_submit").length, 1);
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.kind, "sent");
    assert.equal(a.id, "ab".repeat(32));
    assert.equal(b.kind, "busy");
    assert.equal(sender.isOpen(), false);
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});

test("the Tauri quickstart sender treats NotSent, RateLimited, WrongChain, WrongToken and 4xx Node as clear answers", async () => {
  const { createTransferSender } = await loadSender();
  const cases = [
    { code: "NotSent", message: "the relay did not take the transaction: it was not sent", details: { reason: "fee_below_floor", refusal: "fee_below_floor" } },
    { code: "RateLimited", message: "rate limited by the node", details: {} },
    { code: "WrongChain", message: "the relay is not on the chain the profile pins: nothing was sent", details: {} },
    { code: "WrongToken", message: "the relay's token is not ROOT with 18 decimals", details: {} },
    { code: "Node", message: "the node answered with error 1000", details: { status: 400, code: 1000, retriable: false } },
  ];
  const saved = globalThis.__TAURI_INTERNALS__;
  try {
    for (const [index, refusal] of cases.entries()) {
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 100 + index, id: "cd".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") throw refusal;
          if (name === "id_signed_release") {
            released.push(args.signed);
            return undefined;
          }
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      const result = await sender.confirm(20 + index);
      assert.equal(result.kind, "not-sent", `${refusal.code}: ${JSON.stringify(result)}`);
      assert.equal(sender.isOpen(), false, `${refusal.code} leaves the sender free`);
      assert.deepEqual(released, [100 + index], `${refusal.code} releases the unsent handle`);
    }
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});

test("the Tauri quickstart sender keeps open outcomes for retry, stays open on retry 429, and handles lock or later NotSent safely", async () => {
  const { createTransferSender } = await loadSender();
  const saved = globalThis.__TAURI_INTERNALS__;
  try {
    for (const firstError of [
      { code: "NodeUnavailable", message: "the relay gave no answer", details: {} },
      { code: "Timeout", message: "timed out", details: {} },
      { code: "BadResponse", message: "no verdict", details: {} },
      { code: "Node", message: "the node answered with error 6001", details: { status: 503, code: 6001, retriable: true } },
    ]) {
      const calls = [];
      let attempt = 0;
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          calls.push([name, args]);
          if (name === "id_draft_sign") return { signed: 55, id: "ef".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw firstError;
            if (attempt === 2) throw { code: "RateLimited", message: "rate limited", details: {} };
            return { id: "ef".repeat(32), broadcast: false };
          }
          if (name === "id_signed_release") return undefined;
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      const r1 = await sender.confirm(30);
      assert.equal(r1.kind, "unknown", firstError.code);
      assert.equal(sender.isOpen(), true);
      // A retry that hits RateLimited must stay open and unknown (the first send may have arrived).
      const r2 = await sender.confirm(31);
      assert.equal(r2.kind, "unknown", `${firstError.code} then 429`);
      assert.equal(sender.isOpen(), true);
      // Next retry succeeds with broadcast: false (already_in_pool / already_confirmed).
      const r3 = await sender.confirm(31);
      assert.equal(r3.kind, "sent");
      assert.equal(sender.isOpen(), false);
      assert.equal(calls.filter(([name]) => name === "id_draft_sign").length, 1, "only signed once; retries resend handle 55");
      assert.deepEqual(
        calls.filter(([name]) => name === "id_signed_submit").map(([, args]) => args.signed),
        [55, 55, 55],
      );
    }

    // NotSent after an earlier unclear answer warns to check activity before sending again.
    {
      let attempt = 0;
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 70, id: "11".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw { code: "NodeUnavailable", message: "no answer", details: {} };
            throw { code: "NotSent", message: "not sent", details: { reason: "bad_nonce", refusal: "bad_nonce" } };
          }
          if (name === "id_signed_release") {
            released.push(args.signed);
            return undefined;
          }
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      assert.equal((await sender.confirm(40)).kind, "unknown");
      const later = await sender.confirm(40);
      assert.equal(later.kind, "check-activity");
      assert.equal(sender.isOpen(), false);
      assert.deepEqual(released, [70]);
    }

    // Wallet locked while submitting (KeyReleased with details.maybeSent === true) warns to check activity.
    {
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 71, id: "22".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            throw {
              code: "KeyReleased",
              message: "the wallet was locked while the transaction was being sent: it may have reached the node, so check the activity before sending again",
              details: { maybeSent: true },
            };
          }
          if (name === "id_signed_release") return undefined;
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      const locked = await sender.confirm(41);
      assert.equal(locked.kind, "check-activity");
      assert.equal(sender.isOpen(), false);
    }
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});
