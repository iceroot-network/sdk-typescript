import assert from "node:assert/strict";
import { test } from "node:test";
import { IceRootError, IdWallet, InvalidArgument, KeyReleased, NodeUnavailable, NotSent, capabilitiesOf, profiles } from "../../dist/tauri/index.js";
import * as keystore from "../../dist/tauri/keystore.js";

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

test("Tauri requires complete characters for new secrets and keeps the old password bytes", async () => {
  const original = globalThis.__TAURI_INTERNALS__;
  const passwords = [];
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      passwords.push(args.password?.slice() ?? args.oldPassword?.slice());
      return command.endsWith("keystore_decrypt") ? [1] : "01";
    },
  };
  try {
    const stored = new Uint8Array([1]);
    const phrase = new Uint8Array([1]);
    const old = "old\ud800";
    await assert.rejects(IdWallet.keyFromPhrase("saved", old), InvalidArgument);
    await assert.rejects(keystore.encrypt(old, "pw", "web"), InvalidArgument);
    await assert.rejects(keystore.encrypt(phrase, old, "web"), InvalidArgument);
    assert.equal(phrase[0], 0);
    await assert.rejects(keystore.changePassword(stored, "pw", "\udfff", "web"), InvalidArgument);
    assert.deepEqual(passwords, []);
    await IdWallet.keyUnlock("saved", stored, old);
    await keystore.decrypt(stored, old);
    await keystore.reencrypt(stored, old, "web");
    await keystore.changePassword(stored, old, "new🔑", "web");
    assert.deepEqual(passwords, Array(4).fill([...new TextEncoder().encode("old\ufffd")]));
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});

test("the key calls refuse a path they cannot read, and do not ask for the key of account 0 instead", async () => {
  const calls = [];
  const original = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([args.account, args.index, args.maxMemoryKib]);
      return { key: 1, address: "tice1example", publicKey: "ab" };
    },
  };
  try {
    const stored = new Uint8Array([1]);
    // The plugin's calls take no passphrase, so one that is given is refused and not left out.
    for (const path of [2, "2", true, [2], [], { idx: 2 }, { index: 2, passphrase: "x" }]) {
      const phrase = new Uint8Array([1]);
      await assert.rejects(IdWallet.keyFromPhrase("saved", phrase, path), InvalidArgument, JSON.stringify(path));
      assert.equal(phrase[0], 0);
      const password = new Uint8Array([1]);
      await assert.rejects(IdWallet.keyUnlock("saved", stored, password, path), InvalidArgument, JSON.stringify(path));
      assert.equal(password[0], 0);
    }
    await assert.rejects(IdWallet.keyFromPhrase("saved", "phrase", { maxMemoryKib: 65536 }), InvalidArgument);
    assert.deepEqual(calls, []);
    await IdWallet.keyFromPhrase("saved", "phrase", { account: 1, index: 2, passphrase: undefined });
    await IdWallet.keyUnlock("saved", stored, "password", { index: 2, maxMemoryKib: 65536 });
    await IdWallet.keyUnlock("saved", stored, "password");
    assert.deepEqual(calls, [[1, 2, undefined], [0, 2, 65536], [0, 0, undefined]]);
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});

test("profile calls accept a saved profile id as well as a profile object", async () => {
  const calls = [];
  const original = globalThis.__TAURI_INTERNALS__;
  const key = { key: 1, address: "tice1example", publicKey: "ab".repeat(32) };
  const link = {
    link: 2,
    network: "devnet",
    chainId: "27668",
    genesisHash: "cd".repeat(32),
    hrp: "tice",
    token: { symbol: "ROOT", decimals: 18 },
    pinned: true,
  };
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      const name = command.replace(/^plugin:iceroot\|/, "");
      calls.push([name, args]);
      if (name === "profile_capabilities") return ["transfer", "vote"];
      if (name === "id_link_open") return link;
      if (name === "id_key_from_phrase" || name === "id_key_unlock") return key;
      throw new Error(`unexpected command: ${name}`);
    },
  };
  try {
    const devnet = profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
    const devnetJson = JSON.stringify(devnet);
    const keystore = new Uint8Array([0x01, 0x02]);

    const fromId = await capabilitiesOf("saved-devnet");
    assert.equal(fromId.has("transfer"), true);
    const fromProfile = await capabilitiesOf(devnet);
    assert.equal(fromProfile.has("vote"), true);
    await capabilitiesOf({ profile: devnet });

    assert.deepEqual(await IdWallet.linkOpen("saved-devnet"), link);
    assert.deepEqual(await IdWallet.linkOpen(devnet), link);
    assert.deepEqual(await IdWallet.linkOpen({ profile: devnet }), link);

    assert.deepEqual(await IdWallet.keyFromPhrase("saved-devnet", "phrase"), key);
    assert.deepEqual(await IdWallet.keyFromPhrase(devnet, "phrase"), key);
    assert.deepEqual(await IdWallet.keyUnlock("saved-devnet", keystore, "password"), key);
    assert.deepEqual(await IdWallet.keyUnlock({ profile: devnet }, keystore, "password"), key);

    assert.deepEqual(
      calls.map(([name, args]) => [name, args.profile]),
      [
        ["profile_capabilities", "saved-devnet"],
        ["profile_capabilities", devnetJson],
        ["profile_capabilities", devnetJson],
        ["id_link_open", "saved-devnet"],
        ["id_link_open", devnetJson],
        ["id_link_open", devnetJson],
        ["id_key_from_phrase", "saved-devnet"],
        ["id_key_from_phrase", devnetJson],
        ["id_key_unlock", "saved-devnet"],
        ["id_key_unlock", devnetJson],
      ],
    );

    const secret = new Uint8Array([1, 2, 3, 4]);
    await assert.rejects(() => IdWallet.keyFromPhrase(null, secret), InvalidArgument);
    assert.deepEqual([...secret], [0, 0, 0, 0]);
    await assert.rejects(() => capabilitiesOf(null), InvalidArgument);
    await assert.rejects(() => IdWallet.linkOpen([]), InvalidArgument);
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});

test("IdWallet.submit coalesces concurrent calls for the same handle and retries cleanly after a failure", async () => {
  const calls = [];
  let release;
  let attempt = 0;
  const original = globalThis.__TAURI_INTERNALS__;
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      const name = command.replace(/^plugin:iceroot\|/, "");
      calls.push([name, args]);
      if (name !== "id_signed_submit") throw new Error(`unexpected command: ${name}`);
      attempt += 1;
      if (attempt === 1) {
        await new Promise((resolve) => {
          release = resolve;
        });
        return { id: "aa".repeat(32), broadcast: false };
      }
      if (attempt === 2) {
        throw { code: "NodeUnavailable", message: "the relay gave no answer", details: {} };
      }
      return { id: "bb".repeat(32), broadcast: true };
    },
  };
  try {
    const first = IdWallet.submit(7);
    const second = IdWallet.submit(7);
    assert.equal(calls.length, 1, "a second press while the relay answers sends nothing more");
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual(a, { id: "aa".repeat(32), broadcast: false });
    assert.deepEqual(b, { id: "aa".repeat(32), broadcast: false });
    assert.equal(calls.length, 1);

    // After a failure, retrying the same signed handle starts a new IPC call.
    await assert.rejects(() => IdWallet.submit(8), NodeUnavailable);
    assert.deepEqual(await IdWallet.submit(8), { id: "bb".repeat(32), broadcast: true });
    assert.deepEqual(calls, [
      ["id_signed_submit", { signed: 7 }],
      ["id_signed_submit", { signed: 8 }],
      ["id_signed_submit", { signed: 8 }],
    ]);
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});

test("IdWallet.submit preserves KeyReleased maybeSent details and NotSent refusal details", async () => {
  const original = globalThis.__TAURI_INTERNALS__;
  try {
    globalThis.__TAURI_INTERNALS__ = {
      async invoke() {
        throw {
          code: "KeyReleased",
          message: "the wallet was locked while the transaction was being sent: it may have reached the node, so check the activity before sending again",
          details: { maybeSent: true },
        };
      },
    };
    await assert.rejects(
      () => IdWallet.submit(9),
      (error) => {
        assert.ok(error instanceof KeyReleased, String(error));
        assert.equal(error.details.maybeSent, true);
        return true;
      },
    );

    globalThis.__TAURI_INTERNALS__ = {
      async invoke() {
        throw {
          code: "NotSent",
          message: "the relay did not take the transaction: it was not sent",
          details: { reason: "fee_below_floor", refusal: "fee_below_floor" },
        };
      },
    };
    await assert.rejects(
      () => IdWallet.submit(10),
      (error) => {
        assert.ok(error instanceof NotSent, String(error));
        assert.ok(error instanceof IceRootError, String(error));
        assert.equal(error.code, "NotSent");
        assert.equal(error.details.reason, "fee_below_floor");
        assert.equal(error.details.refusal, "fee_below_floor");
        return true;
      },
    );

    globalThis.__TAURI_INTERNALS__ = {
      async invoke() {
        throw {
          code: "BadResponse",
          message: "the relay refuses the transaction now, but an earlier send of it got no answer: it may have been received, so look at the activity before sending again",
          details: { maybeSent: true, reason: "bad_nonce", refusal: "bad_nonce" },
        };
      },
    };
    await assert.rejects(
      () => IdWallet.submit(11),
      (error) => {
        assert.ok(error instanceof IceRootError, String(error));
        assert.equal(error.code, "BadResponse");
        assert.equal(error.details.maybeSent, true);
        assert.equal(error.details.reason, "bad_nonce");
        assert.equal(error.details.refusal, "bad_nonce");
        return true;
      },
    );
  } finally {
    globalThis.__TAURI_INTERNALS__ = original;
  }
});
