// Every error code the package raises has an exported IceRootError subclass, and the Tauri plugin
// and ID entries construct instances of those classes instead of plain base-class errors.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import * as id from "../../dist/node/id.js";
import * as sdk from "../../dist/node/index.js";
import * as keystore from "../../dist/node/keystore.js";
import * as vote from "../../dist/node/vote.js";
import * as tauri from "../../dist/tauri/index.js";
import { root } from "./helpers.mjs";

const PLUGIN_CASES = [
  [
    "NotSent",
    "the relay did not take the transaction: it was not sent",
    { reason: "fee_below_floor", refusal: "fee_below_floor" },
  ],
  [
    "WrongToken",
    "the relay does not report ROOT with 18 decimals: this retry was not sent, but an earlier send of the transaction got no answer, so look at the activity before sending again",
    { maybeSent: true },
  ],
  [
    "ChainNotPinned",
    "the network's chain is not pinned: connect to it and confirm its chain first",
    {},
  ],
  [
    "PreviewMismatch",
    "the signed transaction is not the one that was shown: it was not sent",
    {},
  ],
  [
    "NonceExhausted",
    "the account has no nonce left",
    {},
  ],
  [
    "AlreadyShown",
    "the words of this phrase were shown once, and are not shown again",
    {},
  ],
];

async function refusing(refusal, use) {
  const saved = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = { invoke: async () => Promise.reject(refusal) };
  try {
    return await use();
  } finally {
    globalThis.__TAURI_INTERNALS__ = saved;
  }
}

test("each of the six Tauri plugin error codes is exported and constructed as its subclass", async () => {
  const {
    AlreadyShown,
    ChainNotPinned,
    IceRootError,
    NonceExhausted,
    NotSent,
    PreviewMismatch,
    WrongToken,
  } = tauri;
  const classes = {
    NotSent,
    WrongToken,
    ChainNotPinned,
    PreviewMismatch,
    NonceExhausted,
    AlreadyShown,
  };

  for (const [code, message, details] of PLUGIN_CASES) {
    const ErrorClass = classes[code];
    assert.equal(typeof ErrorClass, "function", `@iceroot-network/sdk/tauri exports ${code}`);
    assert.ok(ErrorClass.prototype instanceof IceRootError, `${code} extends IceRootError`);

    await refusing({ code, message, details }, () =>
      assert.rejects(
        () => tauri.IdWallet.submit(1),
        (error) => {
          assert.ok(error instanceof ErrorClass, `${code}: expected instance of ${code}, got ${error?.constructor?.name}`);
          assert.ok(error instanceof IceRootError, `${code}: expected instance of IceRootError`);
          assert.equal(error.code, code);
          assert.equal(error.name, code);
          assert.equal(error.message, message);
          assert.deepEqual(error.details, details);
          return true;
        },
      ),
    );
  }
});

test("plugin error messages and string details for the six classes are bounded like other SDK errors", async () => {
  const longMessage = "a".repeat(600);
  const controlDetail = "bad\u202ereason";
  await refusing(
    { code: "NotSent", message: longMessage, details: { reason: controlDetail } },
    () =>
      assert.rejects(
        () => tauri.IdWallet.submit(2),
        (error) => {
          assert.ok(error instanceof tauri.NotSent, `got ${error?.constructor?.name}`);
          assert.equal(error.message.length, 501);
          assert.ok(error.message.endsWith("…"));
          assert.equal(error.details.reason, "bad\\u{202e}reason");
          return true;
        },
      ),
  );
});

test("WrongToken and PreviewMismatch from the ID entry become instances of their classes", () => {
  assert.equal(typeof id.WrongToken, "function", "@iceroot-network/sdk/id exports WrongToken");
  assert.equal(typeof id.PreviewMismatch, "function", "@iceroot-network/sdk/id exports PreviewMismatch");

  // WrongToken from IdSession.acceptConfiguration when the relay's token is not ROOT with 18 decimals.
  const cfg = JSON.parse(readFileSync(join(root, "test", "fixtures", "v2", "network-configuration.answer.json"), "utf8"));
  cfg.token = { symbol: "COIN", decimals: 18 };
  const profile = sdk.profiles.idDevnet({
    relays: ["http://127.0.0.1:4003/api"],
    chainId: "27668",
    genesisHash: cfg.genesis_hash,
  });
  const session = new id.IdSession(profile, "iceroot-devnet");
  assert.throws(
    () => session.acceptConfiguration({ status: 200, headers: [], body: JSON.stringify(cfg) }),
    (error) => {
      assert.ok(error instanceof id.WrongToken, `expected WrongToken, got ${error?.constructor?.name}`);
      assert.ok(error instanceof sdk.IceRootError, "expected IceRootError");
      assert.equal(error.code, "WrongToken");
      assert.equal(error.name, "WrongToken");
      assert.match(error.message, /ROOT/);
      assert.deepEqual(error.details, {});
      return true;
    },
  );

  // PreviewMismatch from IdDraft.preview when a nonce-1 draft cannot be read back with a mismatched key.
  const native = JSON.parse(readFileSync(join(root, "test", "vectors", "wasm-native-id.json"), "utf8"));
  const chain = id.IdChain.load(sdk.profiles.idDevnet(), native.network);
  const senderKey = id.IdKey.generate();
  const otherKey = id.IdKey.generate();
  try {
    const sender = senderKey.address("tice");
    const draft = id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender, 1n).transfer([
      { address: sender, amount: 1n },
    ]);
    assert.throws(
      () => draft.preview("tice", otherKey),
      (error) => {
        assert.ok(error instanceof id.PreviewMismatch, `expected PreviewMismatch, got ${error?.constructor?.name}`);
        assert.ok(error instanceof sdk.IceRootError, "expected IceRootError");
        assert.equal(error.code, "PreviewMismatch");
        assert.equal(error.name, "PreviewMismatch");
        assert.ok(error.message.length > 0);
        assert.deepEqual(error.details, {});
        return true;
      },
    );
  } finally {
    senderKey.release();
    otherKey.release();
  }
});

// Codes in ErrorCode that this package intentionally does not export a class for, with the reason.
const EXCEPTIONS = new Map([
  ["InvalidProof", "raised by the separate package for ownership proofs (legacy/), which exports its own InvalidProof class"],
  ["InvalidLink", "kept in ErrorCode for compatibility after account links were removed; no longer raised and has no class"],
]);

// Classes whose constructors take arguments other than (message, details).
function instantiate(name, ErrorClass) {
  switch (name) {
    case "InvalidAddress":
      return new ErrorClass("format", "bad address");
    case "TxRejected":
      return new ErrorClass("invalid", "rejected");
    case "UnsupportedOnNetwork":
      return new ErrorClass("transfer", "unsupported");
    case "WasmLoadFailed":
      return new ErrorClass("load failed", new Error("cause"));
    default:
      return new ErrorClass("message", {});
  }
}

function isIceRootSubclass(value, base) {
  return typeof value === "function" && value !== base && value.prototype instanceof base;
}

test("every code in ErrorCode has an exported IceRootError subclass or a documented exception", () => {
  const source = readFileSync(join(root, "src", "errors.ts"), "utf8").replace(/\/\/[^\n]*/g, "");
  const match = /export type ErrorCode =([\s\S]*?);/.exec(source);
  assert.ok(match, "ErrorCode union exists in src/errors.ts");
  const codes = [...match[1].matchAll(/\|\s*"([^"]+)"/g)].map((entry) => entry[1]);
  assert.ok(codes.length >= 70, `expected full ErrorCode union, found ${codes.length}`);

  const exportedByCode = new Map();
  const entries = [
    ["@iceroot-network/sdk", sdk, sdk.IceRootError],
    ["@iceroot-network/sdk/vote", vote, sdk.IceRootError],
    ["@iceroot-network/sdk/keystore", keystore, sdk.IceRootError],
    ["@iceroot-network/sdk/id", id, sdk.IceRootError],
    ["@iceroot-network/sdk/tauri", tauri, tauri.IceRootError],
  ];

  for (const [entryName, mod, Base] of entries) {
    for (const [exportName, value] of Object.entries(mod)) {
      if (!isIceRootSubclass(value, Base)) continue;
      const sample = instantiate(exportName, value);
      assert.equal(sample.name, sample.code, `${entryName}.${exportName}: name equals code`);
      if (!exportedByCode.has(sample.code)) {
        exportedByCode.set(sample.code, `${entryName}.${exportName}`);
      }
    }
  }

  const missing = [];
  for (const code of codes) {
    if (exportedByCode.has(code)) {
      assert.equal(
        EXCEPTIONS.has(code),
        false,
        `${code} is exported (${exportedByCode.get(code)}) and should not be in EXCEPTIONS`,
      );
      continue;
    }
    const reason = EXCEPTIONS.get(code);
    if (typeof reason !== "string" || reason.trim().length === 0) {
      missing.push(code);
    }
  }
  assert.deepEqual(missing, [], `ErrorCode entries with no exported class or exception: ${missing.join(", ")}`);

  for (const [code] of EXCEPTIONS) {
    assert.ok(codes.includes(code), `stale exception ${code} is no longer in ErrorCode`);
  }
});
