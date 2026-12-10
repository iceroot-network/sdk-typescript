import assert from "node:assert/strict";
import { test } from "node:test";
import { IdWallet } from "../../dist/tauri/index.js";

test("the wallet routes every draft and signature through the native plugin", async () => {
  const calls = [];
  const draft = { draft: 3, preview: "{}" };
  const authorization = '{"name":"alice"}';
  const signed = { signed: 4, id: "transaction", summary: "{}" };
  const original = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      const name = command.replace(/^plugin:iceroot\|/, "");
      calls.push([name, args]);
      if (name === "id_name_authorization_sign") return { authorization };
      if (name === "id_draft_sign") return signed;
      return draft;
    },
  };
  try {
    const outputs = [{ address: "first", amount: 2n }, { address: "second", amount: 3n }];
    const entries = [{ validator: "alice", basisPoints: 10000 }];
    const asset = "bd".repeat(32);
    assert.deepEqual(await IdWallet.draftTransfer(1, 2, outputs, "memo"), draft);
    assert.deepEqual(await IdWallet.draftAssetTransfer(1, 2, asset, outputs), draft);
    assert.deepEqual(await IdWallet.draftBurn(1, 2, 5n), draft);
    assert.deepEqual(await IdWallet.draftVote(1, 2, entries), draft);
    assert.deepEqual(await IdWallet.draftNameRegister(1, 2, "alice"), draft);
    assert.deepEqual(await IdWallet.draftNameAuthorization(1, 2, "alice", "second", 25), draft);
    assert.equal(await IdWallet.signNameAuthorization(draft.draft), authorization);
    assert.deepEqual(await IdWallet.draftNameClaim(1, 2, authorization), draft);
    assert.deepEqual(await IdWallet.sign(draft.draft), signed);

    const serializedOutputs = JSON.stringify([{ address: "first", amount: "2" }, { address: "second", amount: "3" }]);
    assert.deepEqual(calls, [
      ["id_draft_transfer", { link: 1, key: 2, outputs: serializedOutputs, memo: "memo" }],
      ["id_draft_asset_transfer", { link: 1, key: 2, asset, outputs: serializedOutputs, memo: undefined }],
      ["id_draft_burn", { link: 1, key: 2, amount: "5", memo: undefined }],
      ["id_draft_vote", { link: 1, key: 2, entries: JSON.stringify(entries), memo: undefined }],
      ["id_draft_name_register", { link: 1, key: 2, name: "alice", memo: undefined }],
      ["id_draft_name_authorization", { link: 1, key: 2, name: "alice", claimant: "second", expiry: 25 }],
      ["id_name_authorization_sign", { draft: 3 }],
      ["id_draft_name_claim", { link: 1, key: 2, authorization, memo: undefined }],
      ["id_draft_sign", { draft: 3 }],
    ]);
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});

test("a burn of ROOT by asset name goes through the ROOT burn command, a native asset through its own", async () => {
  const calls = [];
  const original = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command.replace(/^plugin:iceroot\|/, ""), args]);
      return { draft: 3, preview: "{}" };
    },
  };
  try {
    const asset = "bd".repeat(32);
    await IdWallet.draftBurnAsset(1, 2, "ROOT", 7n, "memo");
    await IdWallet.draftBurnAsset(1, 2, asset, 8n);
    assert.deepEqual(calls, [
      ["id_draft_burn", { link: 1, key: 2, amount: "7", memo: "memo" }],
      ["id_draft_burn_asset", { link: 1, key: 2, asset, amount: "8", memo: undefined }],
    ]);
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});
