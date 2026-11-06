# IceRoot SDK (TypeScript)

The IceRoot SDK for TypeScript and JavaScript is the SDK's Rust crates compiled to WebAssembly with a typed wrapper, for the IceRoot network's own chain. It runs in browsers, Next.js, Vite and React, Tauri webviews, Manifest V3 extensions and Node.

## Status

> Pre-release. Only the IceRoot network's own chain (the devnet profile) is supported today. The API may change before 1.0. The package is not published to npm, and no release is available yet. A release tarball will be attached to the first GitHub release.

## Install

Build from source today. First install the tools listed in [Development](docs/development.md#building-from-source), including Rust, wasm-bindgen and a wasm32-capable clang. Check out both repositories beside each other:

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

The release install line will follow the first release. The v0.1.0 download URL is not available yet. See [Installation](docs/installation.md) for package layouts and download verification.

## Quickstart

Create a recovery phrase, derive an account from it and write its address. Keep the recovery phrase safe and out of logs.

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

## Entry points

| Entry | Build | How it loads |
|---|---|---|
| `@iceroot-network/sdk` in Node 22 | `dist/node` | Synchronously, when imported |
| `@iceroot-network/sdk` in browsers and bundlers | `dist/web` | `await init()` fetches `iceroot_sdk_bg.wasm` next to the build; `init(source)` takes a URL, a `Response` or bytes instead |
| `@iceroot-network/sdk/vote`, `@iceroot-network/sdk/keystore`, `@iceroot-network/sdk/id`, `@iceroot-network/sdk/legacy` | `dist/node`, `dist/web` | The vote library and the keystore load the core module; the ID entry loads the ID module (`initId()`); the legacy entry loads the legacy module (`initLegacy()`) |
| `@iceroot-network/sdk/iife` | `dist/iife/iceroot-sdk.js` | A classic script that defines one global, `IceRootSdk`, with the vote library and the keystore as `IceRootSdk.vote` and `IceRootSdk.keystore` |
| `@iceroot-network/sdk/iife/bytes` | `dist/iife/iceroot-sdk-bytes.js` | A classic script that defines `IceRootSdkWasmBytes`, the module as bytes, for `IceRootSdk.initSync(IceRootSdkWasmBytes)` where fetching is not possible |
| `@iceroot-network/sdk/iife/id`, `@iceroot-network/sdk/iife/id-bytes` | `dist/iife/iceroot-sdk-id.js`, `dist/iife/iceroot-sdk-id-bytes.js` | The classic script of the IceRoot chain's formats, which defines the global `IceRootSdkId` (`IceRootSdkId.initId()` fetches `iceroot-sdk-id_bg.wasm` next to the script), and its module as bytes (`IceRootSdkIdWasmBytes`) |
| `@iceroot-network/sdk/iife/legacy`, `@iceroot-network/sdk/iife/legacy-bytes` | `dist/iife/iceroot-sdk-legacy.js`, `dist/iife/iceroot-sdk-legacy-bytes.js` | The classic script of the legacy module (global `IceRootSdkLegacy`) and its bytes (global `IceRootSdkLegacyWasmBytes`) |
| `@iceroot-network/sdk/wasm`, `@iceroot-network/sdk/wasm/id`, `@iceroot-network/sdk/wasm/legacy` | `dist/web/iceroot_sdk_bg.wasm`, `dist/web/iceroot_sdk_id_bg.wasm`, `dist/web/iceroot_sdk_legacy_bg.wasm` | The modules themselves, for hosts that serve them elsewhere |
| `@iceroot-network/sdk/tauri`, `/tauri/vote`, `/tauri/keystore`, `/tauri/legacy` | `dist/tauri` | No module: every call goes to the Tauri plugin through Tauri's IPC; `await init()` checks that the plugin is registered and allowed |

Each WebAssembly module is the same in all the builds (web, Node, classic script); `dist/SHA256SUMS` lists every file.

The size check limits the core WebAssembly module to 450 KiB gzipped and the ID and legacy modules to budgets of their own, set in `scripts/check-size.mjs`.

## Documentation

Read the [SDK documentation](https://docs.iceroot.com/developers/sdk) or browse the repository's [docs folder](docs/README.md). Start with [Concepts](docs/concepts.md), then [the IceRoot chain's formats](docs/id.md).

## Security

Report vulnerabilities using the [security policy](https://github.com/iceroot-network/.github/blob/prod/SECURITY.md). Do not open public issues for vulnerabilities.

## Contributing

See [Contributing](https://github.com/iceroot-network/.github/blob/prod/CONTRIBUTING.md). Pull requests go against `dev`. Build, test and release instructions are in [Development](docs/development.md).

## Licence

Licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party notices.
