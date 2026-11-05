// Sign-in version 2 and message signatures on the chain's own format (`IdSignIn`, `IdMessages` of
// `@iceroot-network/sdk/id`) through the Node build: the checked path accepts a well-formed
// message and refuses one that breaks a stated rule, the plain path refuses sign-in text of both
// versions, and the message equals the one the Rust SDK builds for the same inputs (the digest
// below is the Rust test's, tests/signin.rs of iceroot-sdk-id). Every refusal here is a
// well-formed message that breaks a rule. The module does not verify ML-DSA-65 signatures:
// scripts/check-id-signatures.mjs hands the signatures made here to native Rust, which verifies them
// as a server does and refuses a valid signature by another key and one made on another chain.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import * as sdk from "../../dist/node/index.js";
import * as id from "../../dist/node/id.js";

const ORIGIN = "https://validators.example";
const NONCE = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const ISSUED = 1_790_426_096;
const EXPIRES = ISSUED + 300;
const NOW = new Date((ISSUED + 1) * 1000);
const GENESIS = "5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5";
const OTHER_GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
// The values of the Rust SDK's test for the same key, network, origin, nonce and times.
const GOLDEN_ADDRESS = "tice1x4wtj2svtzrx027rvg5xse8t3036xwl5y04aghkx87n3fhsa2daskdh2t5";
const GOLDEN_DIGEST = "8a17f2c25e0c509110e5b9aa45b2fd34a84662753fc2377d666d19180969c6c4";
const PLAIN_REFUSED = "a sign-in message is signed only for the page that asks for it, never as a plain message";

const profile = sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
const chainOf = (name, genesisHash = GENESIS) =>
  id.IdChain.load(profile, {
    name,
    chainId: 27668,
    hrp: "tice",
    genesisHash,
    epoch: "2026-01-01T00:00:00Z",
    token: { symbol: "ROOT", decimals: 18 },
    slip44: 1,
  });
const keyOf = (label) =>
  id.IdKey.fromSeed(new Uint8Array(createHash("sha256").update(label).digest()));
const request = (key, over = {}) => ({
  origin: ORIGIN,
  publicKey: key.publicKey,
  nonce: NONCE,
  issuedAt: new Date(ISSUED * 1000),
  expiresAt: new Date(EXPIRES * 1000),
  ...over,
});
const expectedOf = (key, chain, over = {}) => ({
  origin: ORIGIN,
  publicKey: key.publicKey,
  address: key.address(chain.hrp),
  now: NOW,
  ...over,
});
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const rfc3339 = (seconds) => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

// The thirteen lines composed here from the definition, apart from the SDK's builder.
const composed = (key, chain) =>
  [
    "IceRoot Validator Portal sign-in",
    "Version: 2",
    `Origin: ${ORIGIN}`,
    `URI: ${ORIGIN}/login`,
    `Network: ${chain.summary.name}`,
    "Algorithm: ml-dsa-65",
    `Public key: ${key.publicKey}`,
    `Address: ${key.address(chain.hrp)}`,
    `Nonce: ${NONCE}`,
    `Issued at: ${rfc3339(ISSUED)}`,
    `Expires at: ${rfc3339(EXPIRES)}`,
    "Intent: Sign in to manage your validator proposal and contributions.",
    "No transaction or transfer is authorized.",
  ].join("\n");

test("the message equals the Rust SDK's for the same inputs", () => {
  const chain = chainOf("iceroot-devnet");
  const key = keyOf("heartwood vector seed/signin");
  try {
    assert.equal(key.address("tice"), GOLDEN_ADDRESS);
    const message = id.IdSignIn.build(chain, request(key));
    assert.equal(sha256(message), GOLDEN_DIGEST);
    assert.equal(message, composed(key, chain));
    assert.equal(message.split("\n").length, 13);
    assert.ok(!message.includes("\r") && !message.endsWith("\n"));
  } finally {
    key.release();
  }
});

test("a wallet signs the checked message the server built", () => {
  const chain = chainOf("iceroot-devnet");
  const key = keyOf("signer");
  try {
    const message = id.IdSignIn.build(chain, request(key));
    const fields = id.IdSignIn.parse(chain, message, expectedOf(key, chain));
    assert.equal(fields.network, "iceroot-devnet");
    assert.equal(fields.nonce, NONCE);
    assert.equal(fields.address, key.address("tice"));
    assert.equal(fields.uri, `${ORIGIN}/login`);
    assert.equal(fields.issuedAt.getTime(), ISSUED * 1000);
    assert.equal(fields.expiresAt.getTime(), EXPIRES * 1000);

    const signed = id.IdSignIn.sign(key, chain, message, { origin: ORIGIN, now: NOW });
    assert.ok(Object.isFrozen(signed));
    assert.equal(signed.algorithm, "ml-dsa-65");
    assert.equal(signed.network, "iceroot-devnet");
    assert.equal(signed.publicKey, key.publicKey);
    assert.equal(signed.signature.length, 2 * 3309);
  } finally {
    key.release();
  }
});

test("the checked path refuses a well-formed message that breaks a rule, with the reason", () => {
  const chain = chainOf("iceroot-devnet");
  const key = keyOf("signer");
  const other = keyOf("another");
  try {
    const message = id.IdSignIn.build(chain, request(key));
    const elsewhere = id.IdSignIn.build(chainOf("iceroot-testnet"), request(key));
    const issuedAfter = new Date(NOW.getTime() + 400_000);
    for (const [signer, text, signing, reason] of [
      [key, message, { origin: "https://other.example", now: NOW }, "mismatch"],
      [key, message, { origin: ORIGIN, now: issuedAfter }, "expired"],
      [key, message, { origin: ORIGIN, now: new Date((ISSUED - 3600) * 1000) }, "expired"],
      [other, message, { origin: ORIGIN, now: NOW }, "mismatch"],
      [key, elsewhere, { origin: ORIGIN, now: NOW }, "network"],
      [key, "Sign in to validators.example", { origin: ORIGIN, now: NOW }, "format"],
    ]) {
      assert.throws(
        () => id.IdSignIn.sign(signer, chain, text, signing),
        (error) => {
          assert.ok(error instanceof sdk.InvalidSignIn, String(error));
          assert.equal(error.code, "InvalidSignIn");
          assert.equal(error.details.reason, reason);
          return true;
        },
      );
    }
    // A version 1 message is no message of the chain's own format.
    assert.throws(
      () => id.IdSignIn.sign(key, chain, message.replace("Version: 2", "Version: 1"), { origin: ORIGIN, now: NOW }),
      sdk.InvalidSignIn,
    );
    // The server's side refuses the same.
    assert.throws(() => id.IdSignIn.parse(chain, message, expectedOf(other, chain)), sdk.InvalidSignIn);
    assert.throws(() => id.IdSignIn.parse(chain, message, expectedOf(key, chain, { now: issuedAfter })), sdk.InvalidSignIn);
    assert.throws(() => id.IdSignIn.parse(chain, elsewhere, expectedOf(key, chain)), sdk.InvalidSignIn);
    // The origin, the expected identity and the time are always given, and a key signs no more once released.
    assert.throws(() => id.IdSignIn.sign(key, chain, message, { now: NOW }), sdk.InvalidArgument);
    assert.throws(() => id.IdSignIn.sign(key, chain, message, { origin: ORIGIN, now: new Date(Number.NaN) }), sdk.InvalidArgument);
    for (const field of ["origin", "address", "publicKey"]) {
      const { [field]: _left, ...partial } = expectedOf(key, chain);
      assert.throws(() => id.IdSignIn.parse(chain, message, partial), (error) => error instanceof sdk.InvalidArgument && error.details.field === field);
    }
    other.release();
    assert.throws(() => id.IdSignIn.sign(other, chain, message, { origin: ORIGIN, now: NOW }), sdk.KeyReleased);
    assert.throws(() => id.IdMessages.sign(other, chain, "hello"), sdk.KeyReleased);
  } finally {
    key.release();
  }
});

test("the plain path refuses sign-in text of version 2 and of version 1, and signs other text", async () => {
  const chain = chainOf("iceroot-devnet");
  const key = keyOf("signer");
  // A sign-in message of version 1, built as the Solar-compatible profile's sign-in builds it.
  const solar = sdk.profiles.devnet({ relays: ["http://127.0.0.1:4003/api"] });
  const wallet = await sdk.Keys.fromLegacyPassphrase("probe passphrase", solar);
  try {
    const message = id.IdSignIn.build(chain, request(key));
    const version1 = [ORIGIN, "https://other.example"].map((origin) =>
      sdk.SignIn.build(
        {
          origin,
          publicKey: wallet.publicKey,
          nonce: NONCE,
          issuedAt: new Date("2026-09-27T10:00:00Z"),
          expiresAt: new Date("2026-09-27T10:05:00Z"),
        },
        solar,
      ),
    );
    const texts = [
      ...(await Promise.all(version1)),
      message,
      id.IdSignIn.build(chain, request(key, { origin: "https://other.example" })),
      id.IdSignIn.build(chainOf("iceroot-testnet"), request(key)),
      id.IdSignIn.build(chain, request(keyOf("another"))),
      id.IdSignIn.build(chain, request(key, { issuedAt: new Date(0), expiresAt: new Date(300_000) })),
    ];
    for (const text of texts) {
      for (const input of [text, new TextEncoder().encode(text)]) {
        assert.throws(
          () => id.IdMessages.sign(key, chain, input),
          (error) => error instanceof sdk.InvalidArgument && error.details.reason === PLAIN_REFUSED,
        );
      }
    }
    // Text that only mentions sign-in, and text with an extra line, are not sign-in messages.
    for (const text of ["This text only mentions sign-in.", `${message}\n`, `${message}\nExtra line`, "hello"]) {
      const signed = id.IdMessages.sign(key, chain, text);
      assert.equal(signed.algorithm, "ml-dsa-65");
      assert.equal(signed.network, "iceroot-devnet");
      assert.equal(signed.publicKey, key.publicKey);
      assert.equal(signed.signature.length, 2 * 3309);
    }
    // Bytes that are not UTF-8 text are no message: they could be a transaction's.
    assert.throws(() => id.IdMessages.sign(key, chain, new Uint8Array([0xff, 0x03, 0x5a, 0x01])), sdk.InvalidArgument);
  } finally {
    await wallet.release();
    key.release();
  }
});

test("the plain path of the Solar-compatible profile refuses a version 2 message as well", async () => {
  const chain = chainOf("iceroot-devnet");
  const key = keyOf("signer");
  const solar = sdk.profiles.devnet({ relays: ["http://127.0.0.1:4003/api"] });
  const account = await sdk.Keys.fromLegacyPassphrase("probe passphrase", solar);
  try {
    const v2 = id.IdSignIn.build(chain, request(key));
    const v1 = await sdk.SignIn.build(
      {
        origin: ORIGIN,
        publicKey: account.publicKey,
        nonce: NONCE,
        issuedAt: new Date("2026-09-27T10:00:00Z"),
        expiresAt: new Date("2026-09-27T10:05:00Z"),
      },
      solar,
    );
    for (const text of [v1, v2]) {
      for (const input of [text, new TextEncoder().encode(text)]) {
        await assert.rejects(
          async () => sdk.Messages.sign(account, input),
          (error) => error instanceof sdk.InvalidArgument && error.details.reason === PLAIN_REFUSED,
        );
      }
    }
    // The Solar-compatible checked path is version 1 only: a version 2 message is no message of it.
    await assert.rejects(
      async () => sdk.SignIn.sign(account, v2, { origin: ORIGIN, now: NOW }),
      sdk.InvalidSignIn,
    );
    const signed = await sdk.Messages.sign(account, "hello");
    assert.equal(await sdk.Messages.verify({ ...signed, message: "hello" }, solar), true);
  } finally {
    await account.release();
    key.release();
  }
});
