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
  assert.match(tauriDoc, /not-sent[\s\S]*draft is spent[\s\S]*new draft/i);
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

test("the Tauri quickstart sender treats NotSent, RateLimited, WrongChain, WrongToken, 4xx Node, node_syncing and not_supported without maybeSent as clear answers", async () => {
  const { createTransferSender } = await loadSender();
  const cases = [
    { code: "NotSent", message: "the relay did not take the transaction: it was not sent", details: { reason: "fee_below_floor", refusal: "fee_below_floor" } },
    { code: "RateLimited", message: "rate limited by the node", details: {} },
    { code: "WrongChain", message: "the relay is not on the chain the profile pins: nothing was sent", details: {} },
    { code: "WrongToken", message: "the relay's token is not ROOT with 18 decimals", details: {} },
    { code: "Node", message: "the node answered with error 1000", details: { status: 400, code: 1000, retriable: false } },
    { code: "Node", message: "the node answered with error 4000", details: { status: 503, code: 4000, message: "node_syncing", retriable: true } },
    { code: "Node", message: "the node answered with error 5003", details: { status: 501, code: 5003, message: "not_supported", retriable: false } },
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

test("the Tauri quickstart sender keeps maybeSent outcomes for retry, stays open on retry errors, and handles lock or later BadResponse refusals safely", async () => {
  const { createTransferSender } = await loadSender();
  const saved = globalThis.__TAURI_INTERNALS__;
  try {
    for (const firstError of [
      { code: "NodeUnavailable", message: "the relay gave no answer: the transaction may not have been received; send the same signed transaction again, it cannot be applied twice", details: { maybeSent: true } },
      { code: "Timeout", message: "the relay gave no answer: the transaction may not have been received; send the same signed transaction again, it cannot be applied twice", details: { maybeSent: true } },
      { code: "NodeUnavailable", message: "the relay did not finish: it may have received the transaction; send the same signed transaction again, it cannot be applied twice", details: { maybeSent: true, status: 503, code: 6001, message: "unavailable", retriable: true } },
      { code: "NodeUnavailable", message: "the relay did not finish: it may have received the transaction; send the same signed transaction again, it cannot be applied twice", details: { maybeSent: true, status: 500, code: 6000, message: "internal_error", retriable: false } },
      { code: "BadResponse", message: "the relay's answer could not be read: it may have received the transaction; send the same signed transaction again, it cannot be applied twice", details: { maybeSent: true, status: 502, detail: "the answer is not a node error" } },
      { code: "BadResponse", message: "the relay's answer did not say what became of the transaction: it may have been received, so look at the activity before sending again", details: { maybeSent: true } },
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
            if (attempt === 2) {
              throw {
                code: "NodeUnavailable",
                message: "the relay did not take the retry, but an earlier send of the transaction got no answer: it may have been received, so look at the activity before sending again",
                details: { maybeSent: true, retryAfterSeconds: 90 },
              };
            }
            if (attempt === 3) {
              throw {
                code: "WrongChain",
                message: "the relay is not on the chain the profile pins: this retry was not sent, but an earlier send of the transaction got no answer, so look at the activity before sending again",
                details: { maybeSent: true },
              };
            }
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
      // A retry error (wrapped as NodeUnavailable with maybeSent: true) or recheck mismatch
      // (WrongChain with maybeSent: true) keeps the send open and unknown.
      const r2 = await sender.confirm(31);
      assert.equal(r2.kind, "unknown", `${firstError.code} then retry 429`);
      assert.equal(sender.isOpen(), true);
      const r3 = await sender.confirm(31);
      assert.equal(r3.kind, "unknown", `${firstError.code} then retry WrongChain`);
      assert.equal(sender.isOpen(), true);
      // Next retry succeeds with broadcast: false (already_in_pool / already_confirmed).
      const r4 = await sender.confirm(31);
      assert.equal(r4.kind, "sent");
      assert.equal(sender.isOpen(), false);
      assert.equal(calls.filter(([name]) => name === "id_draft_sign").length, 1, "only signed once; retries resend handle 55");
      assert.deepEqual(
        calls.filter(([name]) => name === "id_signed_submit").map(([, args]) => args.signed),
        [55, 55, 55, 55],
      );
    }

    // WrongChain or WrongToken carrying maybeSent: true is never treated as clearly not sent.
    for (const code of ["WrongChain", "WrongToken"]) {
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 65, id: "33".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") throw { code, message: "retry recheck failed", details: { maybeSent: true } };
          if (name === "id_signed_release") {
            released.push(args.signed);
            return undefined;
          }
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      const outcome = await sender.confirm(35);
      assert.equal(outcome.kind, "unknown", `${code} with maybeSent: true`);
      assert.equal(sender.isOpen(), true);
      assert.deepEqual(released, []);
    }

    // A refusal (invalid or excess) after an earlier unclear answer comes back as BadResponse with
    // maybeSent: true and details.reason (never NotSent), and warns to check activity before sending again.
    for (const refusalDetails of [
      { maybeSent: true, reason: "bad_nonce", refusal: "bad_nonce" },
      { maybeSent: true, reason: "pool_full" },
    ]) {
      let attempt = 0;
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 70, id: "11".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw { code: "NodeUnavailable", message: "no answer", details: { maybeSent: true } };
            throw {
              code: "BadResponse",
              message: "the relay refuses the transaction now, but an earlier send of it got no answer: it may have been received, so look at the activity before sending again",
              details: refusalDetails,
            };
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
      assert.equal(later.kind, "check-activity", refusalDetails.reason);
      assert.equal(sender.isOpen(), false);
      assert.deepEqual(released, [70]);
    }

    // Lock or handle release while the relay answers (KeyReleased with details.maybeSent === true)
    // warns to check activity.
    {
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 71, id: "22".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            throw {
              code: "KeyReleased",
              message: "the signed transaction was released while the relay answered: it may have been received, so look at the activity before sending again",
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

    // Lock between retries after an earlier maybeSent outcome still warns to check activity, even
    // when KeyReleased carries no maybeSent detail.
    {
      let attempt = 0;
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 72, id: "44".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw { code: "NodeUnavailable", message: "no answer", details: { maybeSent: true } };
            throw { code: "KeyReleased", message: "the key was released", details: {} };
          }
          if (name === "id_signed_release") return undefined;
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      assert.equal((await sender.confirm(42)).kind, "unknown");
      assert.equal(sender.isOpen(), true);
      const locked = await sender.confirm(42);
      assert.equal(locked.kind, "check-activity");
      assert.equal(sender.isOpen(), false);
    }

    // Even if a retry answers NotSent without maybeSent after an earlier maybeSent outcome, the
    // sender still warns to check activity instead of reporting not-sent.
    {
      let attempt = 0;
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 73, id: "45".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw { code: "NodeUnavailable", message: "no answer", details: { maybeSent: true } };
            throw { code: "NotSent", message: "refused", details: { reason: "bad_nonce", refusal: "bad_nonce" } };
          }
          if (name === "id_signed_release") {
            released.push(args.signed);
            return undefined;
          }
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      assert.equal((await sender.confirm(43)).kind, "unknown");
      assert.equal(sender.isOpen(), true);
      const later = await sender.confirm(43);
      assert.equal(later.kind, "check-activity");
      assert.equal(sender.isOpen(), false);
      assert.deepEqual(released, [73]);
    }
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});

test("the Tauri quickstart sender repeats its final answer when the same draft is confirmed again", async () => {
  const { createTransferSender } = await loadSender();
  const saved = globalThis.__TAURI_INTERNALS__;
  const refusal = (code, details = {}) => ({ code, message: code, details, retryable: false });
  let submit;
  let signs;
  let refuseSigning = false;
  const spent = new Set();
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      const name = command.replace(/^plugin:iceroot\|/, "");
      if (name === "id_draft_sign") {
        if (refuseSigning) throw refusal("InvalidArgument");
        // The plugin spends a draft when it signs it, and does not know its handle after that.
        if (spent.has(args.draft)) throw refusal("KeyReleased");
        spent.add(args.draft);
        signs += 1;
        return { signed: 41, id: "ab".repeat(32), summary: "{}" };
      }
      if (name === "id_signed_submit") return submit();
      if (name === "id_signed_release") return undefined;
      throw new Error(`unexpected command: ${name}`);
    },
  };
  const taken = () => ({ id: "ab".repeat(32), broadcast: true });
  const fail = (code, details) => () => {
    throw refusal(code, details);
  };
  try {
    for (const [kind, answer] of [
      ["sent", taken],
      ["not-sent", fail("NotSent")],
      ["check-activity", fail("KeyReleased", { maybeSent: true })],
    ]) {
      const sender = createTransferSender();
      signs = 0;
      spent.clear();
      submit = answer;
      const first = await sender.confirm(10);
      assert.equal(first.kind, kind);
      submit = taken;
      assert.deepEqual(await sender.confirm(10), first, `${kind}, pressed again`);
      assert.equal(signs, 1, kind);
      // A new draft is a new transfer.
      assert.equal((await sender.confirm(11)).kind, "sent", `${kind}, then a new draft`);
      assert.deepEqual(await sender.confirm(10), first, `${kind}, the old draft after the new one`);
    }
    // A draft whose signing was refused is not spent: it can still be sent.
    const sender = createTransferSender();
    spent.clear();
    refuseSigning = true;
    assert.equal((await sender.confirm(12)).kind, "not-sent");
    refuseSigning = false;
    assert.equal((await sender.confirm(12)).kind, "sent");
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});

test("the Tauri quickstart sender does not stay stuck open after a pre-submit recheck failure without maybeSent", async () => {
  const { createTransferSender } = await loadSender();
  const recheckFailures = [
    { label: "offline", error: { code: "NodeUnavailable", message: "the relay did not answer", details: {} } },
    { label: "timeout", error: { code: "Timeout", message: "the relay did not answer", details: {} } },
    { label: "proxy 502", error: { code: "BadResponse", message: "the relay's answer could not be read", details: { status: 502, detail: "the answer is not a node error" } } },
    { label: "node 503", error: { code: "Node", message: "the node answered with error 6001", details: { status: 503, code: 6001, message: "unavailable", retriable: true } } },
  ];
  const saved = globalThis.__TAURI_INTERNALS__;
  try {
    for (const { label, error: recheckError } of recheckFailures) {
      let nextSigned = 200;
      let attempt = 0;
      const released = [];
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") {
            const signed = nextSigned++;
            return { signed, id: "55".repeat(32), summary: "{}" };
          }
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw recheckError;
            if (attempt === 2) {
              throw {
                code: "NotSent",
                message: "the relay did not take the transaction: it was not sent",
                details: { reason: "fee_below_floor", refusal: "fee_below_floor" },
              };
            }
            return { id: "55".repeat(32), broadcast: true };
          }
          if (name === "id_signed_release") {
            released.push(args.signed);
            return undefined;
          }
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      const first = await sender.confirm(50);
      assert.equal(first.kind, "not-sent", `${label}: pre-submit recheck failure must not claim unknown`);
      assert.equal(sender.isOpen(), false, `${label}: pre-submit recheck failure leaves the sender free`);

      // A later clear refusal is shown as a refusal, never as "No clear answer".
      const refusal = await sender.confirm(51);
      assert.equal(refusal.kind, "not-sent", `${label} then NotSent: ${JSON.stringify(refusal)}`);
      assert.doesNotMatch(refusal.message, /no clear answer/i);
      assert.equal(sender.isOpen(), false, `${label} then NotSent leaves the sender free`);
      assert.deepEqual(released, [200, 201], `${label}: unsent handles are released`);

      // A subsequent transfer still succeeds cleanly.
      const sent = await sender.confirm(52);
      assert.equal(sent.kind, "sent", `${label} then accepted`);
      assert.equal(sender.isOpen(), false);
    }

    // After a pre-submit recheck failure, a later KeyReleased without maybeSent is not-sent, not check-activity.
    {
      let attempt = 0;
      globalThis.__TAURI_INTERNALS__ = {
        async invoke(command) {
          const name = command.replace(/^plugin:iceroot\|/, "");
          if (name === "id_draft_sign") return { signed: 300, id: "66".repeat(32), summary: "{}" };
          if (name === "id_signed_submit") {
            attempt += 1;
            if (attempt === 1) throw { code: "NodeUnavailable", message: "the relay did not answer", details: {} };
            throw { code: "KeyReleased", message: "the key was released", details: {} };
          }
          if (name === "id_signed_release") return undefined;
          throw new Error(`unexpected command: ${name}`);
        },
      };
      const sender = createTransferSender();
      assert.equal((await sender.confirm(60)).kind, "not-sent");
      const locked = await sender.confirm(61);
      assert.equal(locked.kind, "not-sent");
      assert.equal(sender.isOpen(), false);
    }
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
});
