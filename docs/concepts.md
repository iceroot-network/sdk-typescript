# Concepts

The whole package in one page. Names are the TypeScript ones; the Rust crates use the same names in snake case.

## The modules

The package holds two WebAssembly modules, loaded separately (the ownership proofs of Solar addresses are a package of their own, below). An application that never imports an entry never fetches its module.

| Entry | Module | Holds |
|---|---|---|
| `@iceroot-network/sdk` (with `/vote` and `/keystore`) | core | The profile, recovery phrases, the keystore and the vote library |
| `@iceroot-network/sdk/id` | ID | The IceRoot chain's own formats and its node API: [the ID page](id.md) |

The modules share no memory and no state; a profile crosses between them as a plain object.

The ownership proofs of Solar addresses are the separate package `@iceroot-network/sdk-legacy`, with a WebAssembly module of its own and the only secp256k1 code: [the legacy page](legacy.md). `@iceroot-network/sdk` holds none of it.

## Loading a module

The SDK is WebAssembly. Each module is loaded once before any call into it.

<!-- sample: verified 0.1.0 -->
```ts
import { init, initSync } from "@iceroot-network/sdk";

await init();                 // browsers and bundlers: fetches the .wasm next to the module
await init(wasmUrl);          // or from a URL, a Response or the bytes, if you serve the file elsewhere
initSync(bytes);              // synchronous, from the bytes: workers and classic scripts
```

- `init` and `initSync` are idempotent; calling them again does nothing. The ID entry has `initId` and `initIdSync`, and the legacy package `initLegacy` and `initLegacySync`, with the same rules.
- In Node the package loads each module itself when its entry is imported. Calling `await init()` there is harmless, so shared code can always call it.
- `init` rejects with `WasmLoadFailed` when the module cannot be fetched or compiled, most often because the page's Content Security Policy lacks `'wasm-unsafe-eval'`.
- Any call before loading throws `SdkNotInitialized`.

## Profiles

A profile names one chain and how to reach it. It is a plain, frozen object, so it can be stored, compared and passed to a worker.

<!-- sample: verified 0.1.0 -->
```ts
import { capabilitiesOf, profiles } from "@iceroot-network/sdk";

const devnet = profiles.idDevnet({ relays: [relay] });   // relays include the API base path, for example http://127.0.0.1:4003/api
capabilitiesOf(devnet).has("transfer");                   // true: what the network offers, by name
```

`profiles.idTestnet()` is the public testnet, `profiles.idDevnet()` the public development network, and `profiles.idDevnet({ relays, chainId?, genesisHash? })` a network of your own, whose chain id and genesis hash are pinned at first contact unless given. A relay that serves another chain is refused. `profiles.idMainnet()` throws `InvalidProfile` until mainnet is live.

## Recovery phrases

<!-- sample: verified 0.1.0 -->
```ts
import { Mnemonic } from "@iceroot-network/sdk";

const phrase = Mnemonic.generate();       // 24 words from crypto.getRandomValues: show once, never store unencrypted
const check = Mnemonic.check(userInput);  // { ok, words, reason?, position? }, for feedback while the holder types
```

New accounts come from 24-word phrases; imports accept 18, 21 or 24 words. The keys made from a phrase are the chain's own: [the ID page](id.md). A phrase is stored only encrypted: [the keystore](keystore.md).

The SDK refuses unpaired surrogates in recovery phrases used for keys or encryption, passphrases, new keystore passwords and messages to sign, but still accepts an existing keystore's password when opening it or changing the password.

## Errors

Every SDK error is an `IceRootError` with a stable `code`, a readable `message` and structured `details`. Subclasses exist for `instanceof` checks. The codes are part of the API.

A message is the SDK's own text, never a node's: `Refused` names the HTTP status and keeps the node's text, escaped and cut to 200 characters, in `details.message`; `NotFound` does the same; `BadResponse` says what was wrong in `details.detail` for the IceRoot chain (`@iceroot-network/sdk/id`) and in `details.reason` elsewhere.

| Group | Codes |
|---|---|
| Phrases and input | `InvalidPhrase`, `PhraseTooShort`, `InvalidPath`, `InvalidAmount`, `InvalidSignIn`, `InvalidProfile`, `InvalidArgument` |
| Network | `NodeUnavailable`, `RateLimited`, `Timeout`, `BadResponse`, `NotFound`, `Refused` |
| Support | `UnsupportedOnNetwork` (with `capability`), `SdkNotInitialized`, `WasmLoadFailed` |
| Crypto | `RandomnessUnavailable`, `SigningFailed`, `KeyReleased` |
| The chain's formats | The codes and classes of `@iceroot-network/sdk/id`, listed on [the ID page](id.md#errors) |
| Vote selection | `InvalidPickCount`, `ValidatorCannotVote`, `InvalidSnapshot`, `NotEnoughValidators`, `DoesNotFit`, `BreaksRules`; classes in `@iceroot-network/sdk/vote` ([Vote selection](vote.md#errors)) |
| Ownership proofs | `InvalidProof` (with `reason`); class in `@iceroot-network/sdk-legacy` ([the legacy page](legacy.md#errors)) |
| Keystore | `WrongPasswordOrCorrupt`, `Malformed`, `UnsupportedVersion`, `UnsupportedKdf`, `UnsupportedPayload`, `ParamsOutOfRange`, `InvalidPayload`, `InvalidPassword`, `OutOfMemory`; classes in `@iceroot-network/sdk/keystore` ([Keystore](keystore.md#errors)) |
| Tauri plugin wallet | `NotSent`, `WrongToken`, `ChainNotPinned`, `PreviewMismatch`, `NonceExhausted`, `AlreadyShown`; classes in `@iceroot-network/sdk/tauri` (`WrongToken` and `PreviewMismatch` also in `@iceroot-network/sdk/id`; [Tauri quickstart](quickstart/tauri.md#errors)) |

<!-- sample: verified 0.1.0 -->
```ts
import { IceRootError, Mnemonic } from "@iceroot-network/sdk";

try {
  void Mnemonic.check(userInput);
} catch (error) {
  if (error instanceof IceRootError && error.code === "SdkNotInitialized") {
    showRetry("The SDK is not loaded yet.");
  } else {
    throw error;
  }
}
```

## Names these pages depend on

Every SDK name a sample uses is listed in the sample's `needs`. `node scripts/check-docs.mjs --needs` prints the full list with the pages that use each name, which is the list to check against the generated API reference of a release.
