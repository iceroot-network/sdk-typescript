![IceRoot SDK for TypeScript](banner.png)

# IceRoot SDK for TypeScript

TypeScript and JavaScript SDK for **IceRoot**, a post-quantum Layer 1 blockchain for digital asset continuity using **ML-DSA-65 (FIPS 204)** signatures, **Bech32m** (`ice` / `tice`) addresses, **QDPoS** validator voting, and **Seedbed** fixed-supply native assets.

Built by compiling the [IceRoot Rust SDK](https://github.com/iceroot-network/sdk-rust) to WebAssembly with a strict TypeScript wrapper. Runs across browsers, Next.js, Vite and React, Tauri webviews, Manifest V3 extensions, and Node 22.

[Website](https://iceroot.com) · [Docs](https://docs.iceroot.com) · [Explorer](https://scan.iceroot.com) · [Downloads](https://iceroot.com/downloads) · [Whitepaper](https://docs.iceroot.com/reference/whitepaper/) · [Telegram](https://t.me/monolabs_org) · [Support](https://iceroot.com/support)

**Guides:** [SDK docs](https://docs.iceroot.com/developers/sdk/) · [Concepts](docs/concepts.md) · [Chain formats](docs/id.md) · [Installation](docs/installation.md) · [Development](docs/development.md)

> **Status:** The API may change before 1.0. The package is not published to npm yet. A verified tarball will accompany the first GitHub release.
>
> The public testnet is live. See the [current block height](https://scan.iceroot.com/?net=testnet) and the latest [Heartwood Core release, v0.2.3-testnet.1](https://github.com/iceroot-network/heartwood-core/releases/tag/v0.2.3-testnet.1).
>
> Use `profiles.idTestnet()` for testnet (`chain_id: 17668`, `tice`) at `https://api-testnet.iceroot.com/api` or `profiles.idDevnet()` for public devnet (`chain_id: 27668`, `tice`) at `https://api-devnet.iceroot.com/api`. Mainnet remains inactive until launch.
>
> Presets do not pin a genesis hash. To pin the testnet hash explicitly, pass `genesisHash: "355df584875be7a1f2d5c581afc3e6cb161e70fc9ea114922336139c16a9f454"` alongside `relays: ["https://api-testnet.iceroot.com/api"]` and `chainId: "17668"` to `profiles.idDevnet(...)`.

---

## Install (From Source)

Install the build prerequisites listed in [Development](docs/development.md#building-from-source) (Rust, `wasm-bindgen`, and a `wasm32`-capable `clang`), then clone both repositories beside each other and pack a local tarball:

<!-- sample: plain -->
```sh
git clone --branch prod https://github.com/iceroot-network/sdk-rust.git
git clone --branch prod https://github.com/iceroot-network/sdk-typescript.git
cd sdk-typescript
npm install
npm run pack
# In your application, install the generated tarball:
npm install ../sdk-typescript/build/pack/iceroot-network-sdk-0.1.0.tgz
```

The release install command will follow the first tagged release; no `v0.1.0` download URL exists yet. See [Installation](docs/installation.md) for package layouts and download verification.

---

## Quickstart

Generate a recovery phrase, derive an ML-DSA-65 account key, print its Bech32m `tice` address, and release native memory. Keep the recovery phrase safe and out of logs.

<!-- sample: verified 0.1.0 -->
```ts
import { init, Mnemonic, profiles } from "@iceroot-network/sdk";
import { IdKey, initId } from "@iceroot-network/sdk/id";

await init();
await initId();
const profile = profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });
const phrase = Mnemonic.generate();
const key = IdKey.fromPhrase(phrase, profile, { account: 0, index: 0 });
try {
  console.log(key.address("tice"));
} finally {
  key.release();
}
```

---

## Package Entry Points

| Entry Point | Build | Loading Behavior |
| --- | --- | --- |
| `@iceroot-network/sdk` (Node 22) | `dist/node` | Loads synchronously on import |
| `@iceroot-network/sdk` (browsers & bundlers) | `dist/web` | `await init()` fetches `iceroot_sdk_bg.wasm` alongside the build (`init(source)` accepts a URL, `Response`, or bytes) |
| `@iceroot-network/sdk/vote`, `/keystore`, `/id` | `dist/node`, `dist/web` | Vote library and keystore load the core module; `/id` loads the IceRoot chain module (`initId()`) |
| `@iceroot-network/sdk/iife` | `dist/iife/iceroot-sdk.js` | Classic script exposing global `IceRootSdk` (with `IceRootSdk.vote` and `IceRootSdk.keystore`) |
| `@iceroot-network/sdk/iife/bytes` | `dist/iife/iceroot-sdk-bytes.js` | Classic script exposing `IceRootSdkWasmBytes` for `IceRootSdk.initSync(IceRootSdkWasmBytes)` when fetching is unavailable |
| `@iceroot-network/sdk/iife/id`, `/iife/id-bytes` | `dist/iife/iceroot-sdk-id.js`, `iceroot-sdk-id-bytes.js` | Classic script exposing global `IceRootSdkId` (`IceRootSdkId.initId()`) and embedded bytes (`IceRootSdkIdWasmBytes`) |
| `@iceroot-network/sdk/wasm`, `/wasm/id` | `dist/web/iceroot_sdk_bg.wasm`, `iceroot_sdk_id_bg.wasm` | Raw WebAssembly binaries for custom hosting |
| `@iceroot-network/sdk/tauri`, `/tauri/vote`, `/tauri/keystore` | `dist/tauri` | Calls the native Rust Tauri plugin over IPC (`await init()` checks plugin access; `IdWallet` drafts and signs natively) |

The web and classic-script builds share identical WebAssembly modules, and so does the Node build for the core module; the Node build of the ID module is the browser's plus the validator's builders (`dist/SHA256SUMS` records every file). The size guard (`scripts/check-size.mjs`) enforces a 450 KiB gzipped ceiling on the core WebAssembly module and a 600 KiB ceiling on each build of the ID module (the browser's, which has no validator builder, and Node's).

---

## Development Checks

| Command | Purpose |
| --- | --- |
| `npm run build` | Build WebAssembly and TypeScript entry points |
| `npm run check` | Verify docs, TypeScript samples, declarations, bundle sizes, vectors, differential parity, signatures, and notices |
| `npm test` | Run Rust, Node, Chromium browser, and legacy package tests |

---

## Isolated Legacy Proof Package

Ownership proofs for Solar addresses (made prior to the IceRoot chain) live strictly in a separate package, [`@iceroot-network/sdk-legacy`](legacy/README.md), built from `legacy/`. It is the only IceRoot package containing classical curve and C code; `@iceroot-network/sdk` contains none of it. Read [the legacy guide](docs/legacy.md) before installing it.

---

## IceRoot Ecosystem

| Repository | Description |
| --- | --- |
| [heartwood-core](https://github.com/iceroot-network/heartwood-core) | Rust node implementation for IceRoot |
| [desktop-wallet](https://github.com/iceroot-network/desktop-wallet) | Non-custodial post-quantum desktop wallet with native Rust ML-DSA-65 signing |
| [sdk-rust](https://github.com/iceroot-network/sdk-rust) | Rust SDK core (source of the WebAssembly core) |
| [sdk-typescript](https://github.com/iceroot-network/sdk-typescript) | TypeScript / JavaScript WebAssembly SDK (this repository) |
| [sdk-go](https://github.com/iceroot-network/sdk-go) | Pure-Go SDK embedding the Rust WebAssembly core |
| [programs](https://github.com/iceroot-network/programs) | Public community programs, security bounty record, monthly statements, and payout bindings |

---

## Documentation, Security & License

- **Documentation:** [SDK documentation](https://docs.iceroot.com/developers/sdk/) · [Repository docs](docs/README.md) · [Concepts](docs/concepts.md) · [Chain formats](docs/id.md) · [Telegram](https://t.me/monolabs_org)
- **Security:** Report vulnerabilities privately via [SECURITY.md](https://github.com/iceroot-network/.github/blob/prod/SECURITY.md). Do not open public issues for security bugs.
- **Contributing:** See [CONTRIBUTING.md](https://github.com/iceroot-network/.github/blob/prod/CONTRIBUTING.md) and [Development](docs/development.md).
- **License:** [Apache-2.0](LICENSE). See the License section below.

## Contributing

Sign the IceRoot [Contributor License Agreement](https://github.com/iceroot-network/.github/blob/prod/CLA.md) once, on your first pull request, by commenting with the sentence the CLA check asks for. You keep your copyright. If you contribute for an employer, read section 8 of the agreement first.

Issues are welcome. Please open one for a bug, a question or an idea. Private security reports are welcome too. Send them as the [security policy](https://github.com/iceroot-network/.github/blob/prod/SECURITY.md) describes. Do not put exploit details in a public issue.

## License

The code is licensed under the [Apache License, Version 2.0](LICENSE)
(Apache-2.0). [REUSE.toml](REUSE.toml) lists every path.

The Heartwood Core crate that this SDK carries is a standalone cryptographic crate. It is Apache-2.0 too. [NOTICE](NOTICE) lists it and the
third-party credits.

The IceRoot name, the logos and the other brand assets are all rights reserved
and are not covered by this licence. See [TRADEMARK.md](TRADEMARK.md). Copyright
notices are in [COPYRIGHT.md](COPYRIGHT.md).
