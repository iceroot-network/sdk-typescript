# Installation

The first release will be on GitHub. No release is available yet. Each release will have a git tag (`v0.1.0`, `v0.2.0`, ...) with these assets attached:

| Asset | What it is |
|---|---|
| `iceroot-network-sdk-<version>.tgz` | The npm package, with the WebAssembly module already built |
| `iceroot_sdk_bg.wasm`, `iceroot-sdk-bytes.js` | The core WebAssembly module, and the same module as an embedded byte array, on their own for hosts that serve them separately |
| `iceroot_sdk_id_bg.wasm`, `iceroot-sdk-id-bytes.js` | The ID WebAssembly module (the IceRoot chain's own formats), and the same module as an embedded byte array, on their own for hosts that serve them separately |
| `SHA256SUMS` | SHA-256 of each asset above |
| Release notes | The `heartwood-crypto` version the release contains, the profiles and backends it supports, and the changes |

Nothing is published to the npm registry or to crates.io yet. Installing needs no account, token or registry configuration, and no Rust toolchain: the tarball contains the compiled module.

## TypeScript and JavaScript

Requirements: Node.js 22 or later for tooling and Node use; TypeScript 5.7 or later (7.0 works) if you type check. The package has no runtime npm dependencies.

No release is available yet. Build from source as described in [Development](development.md#building-from-source). The following installation samples remain pending until the first release. Then install by its tarball URL:

<!-- sample: pending; needs: release-tarball -->
```sh
npm install https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/iceroot-network-sdk-0.1.0.tgz
```

npm records the dependency in `package.json` under the package's name, with the URL as its version:

<!-- sample: pending; needs: release-tarball -->
```json
{
  "dependencies": {
    "@iceroot-network/sdk": "https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/iceroot-network-sdk-0.1.0.tgz"
  }
}
```

Imports use the package name, exactly as they will after the package reaches the npm registry, so moving to the registry later changes only this one line:

<!-- sample: verified 0.1.0 -->
```ts
import { init, profiles } from "@iceroot-network/sdk";
```

### Check what you installed

`package-lock.json` records an `integrity` hash for the tarball, and `npm ci` refuses a download that does not match it. Commit the lockfile. To check a release by hand against its published sums before you add it:

<!-- sample: pending; needs: release-tarball -->
```sh
curl -fsSLO https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/iceroot-network-sdk-0.1.0.tgz
curl -fsSLO https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
```

On macOS use `shasum -a 256 --check --ignore-missing SHA256SUMS`.

### Upgrade

Replace the version in both places of the URL and run `npm install` again. Read the release notes first: `0.x` releases may change the API, and the notes say how.

### Package entry points

| Import | Use it for |
|---|---|
| `@iceroot-network/sdk` | The profile, recovery phrases and the errors. Node picks the Node build through the `node` export condition; browsers and bundlers get the web build |
| `@iceroot-network/sdk/vote` | The vote selection library: the four vote modes, `check`, `split` and `validateVote` ([Vote selection](vote.md)) |
| `@iceroot-network/sdk/keystore` | The keystore: a recovery phrase encrypted under a password ([Keystore](keystore.md)) |
| `@iceroot-network/sdk/legacy` | The legacy proof package: ownership proofs of Solar addresses, for the Legacy Signer and the services that check its proofs ([The legacy proof package](legacy.md)). It has its own WebAssembly module, loaded by `initLegacy()`; an application that never imports this entry never fetches it |
| `@iceroot-network/sdk/id` | The IceRoot chain's own formats: ML-DSA-65 keys, Bech32m addresses, ROOT amounts, its transactions and the node API of version 2 ([The IceRoot chain's formats](id.md)). It has its own WebAssembly module, loaded by `initId()` in browsers and bundlers and not by the root's `init()`; an application that does not import it never fetches it |
| `@iceroot-network/sdk/iife` | A classic script for pages without a bundler. It defines the global `IceRootSdk`, with the vote library and the keystore as its namespaces `vote` and `keystore` |
| `@iceroot-network/sdk/iife/bytes` | The core WebAssembly module as an embedded byte array (global `IceRootSdkWasmBytes`), for contexts that cannot fetch a file: a Manifest V3 sandbox page or service worker |
| `@iceroot-network/sdk/iife/id`, `@iceroot-network/sdk/iife/id-bytes` | The classic script of the IceRoot chain's formats (global `IceRootSdkId`, loaded by `IceRootSdkId.initId()`) and its WebAssembly module as an embedded byte array (global `IceRootSdkIdWasmBytes`) |
| `@iceroot-network/sdk/iife/legacy`, `@iceroot-network/sdk/iife/legacy-bytes` | The classic script of the legacy module (global `IceRootSdkLegacy`, loaded by `IceRootSdkLegacy.initLegacy()`) and its WebAssembly module as an embedded byte array (global `IceRootSdkLegacyWasmBytes`) |
| `@iceroot-network/sdk/wasm`, `@iceroot-network/sdk/wasm/id`, `@iceroot-network/sdk/wasm/legacy` | The `.wasm` files of the core, ID and legacy modules, for hosts that serve them from their own location and pass their URLs to `init`, `initId` and `initLegacy` |
| `@iceroot-network/sdk/tauri` | The same interface backed by the native Tauri plugin, `tauri-plugin-iceroot` of sdk-rust, for Tauri apps: the recovery phrase, the keystore, the vote library (`/tauri/vote`, `/tauri/keystore`) and the legacy proofs (`/tauri/legacy`) in Rust; the calls that compute return promises |

Files in the tarball, for tools that copy them into an app (some wallets do):

<!-- sample: verified 0.1.0 -->
```text
package/dist/web/index.js              ES module for browsers and bundlers
package/dist/web/iceroot_sdk_bg.wasm   its WebAssembly module (the core module)
package/dist/web/id.js                 the entry of the IceRoot chain's formats; it loads iceroot_sdk_id_bg.wasm (the ID module) on initId()
package/dist/web/vote.js               the vote library's entry (keystore.js likewise); they share chunks/ with index.js
package/dist/node/index.js             Node build
package/dist/iife/iceroot-sdk.js       classic script (global IceRootSdk)
package/dist/iife/iceroot-sdk_bg.wasm  its WebAssembly module (the core module, the same as in dist/web and dist/node)
package/dist/iife/iceroot-sdk-bytes.js the same module as a byte array (global IceRootSdkWasmBytes)
package/dist/iife/iceroot-sdk-id.js    classic script of the IceRoot chain's formats (global IceRootSdkId)
package/dist/iife/iceroot-sdk-id_bg.wasm  its WebAssembly module (the ID module)
package/dist/iife/iceroot-sdk-id-bytes.js the same module as a byte array (global IceRootSdkIdWasmBytes)
package/dist/tauri/index.js            the Tauri entry (vote.js, keystore.js, legacy.js likewise): no WebAssembly
```

How each environment loads a module, and the settings it needs, is in [Concepts](concepts.md#loading-a-module).

## Rust

Rust backends use the Rust SDK directly. It is a git dependency on a tag of [sdk-rust](https://github.com/iceroot-network/sdk-rust):

<!-- sample: pending; needs: rust-release-tag -->
```toml
[dependencies]
iceroot-sdk = { git = "https://github.com/iceroot-network/sdk-rust.git", tag = "v0.1.0", features = ["http"] }
```

- **Rust version.** The SDK needs Rust 1.98 or later (the same as Heartwood). Raise `rust-version` and any pinned toolchain or Docker image to match.
- **heartwood-core access.** The Rust SDK fetches `heartwood-crypto` from the public `https://github.com/iceroot-network/heartwood-core.git` repository without a key or token. Once fetched, builds work offline.
- **Docker builds.** Build with `RUN cargo build --release --locked`; no dependency credentials are needed.
- **Features.** `http` adds an async HTTP client (reqwest). Without it the crate is sans-IO: it builds requests and parses responses, and your code performs the HTTP calls. `serde` adds `Serialize` and `Deserialize` to the client's request values and answers, in the same JSON form the TypeScript package reads (camel-case fields, 64-bit and wider integers as decimal strings), for a backend that passes the records on to a web page.

The TypeScript package needs none of this: it ships the compiled module.
