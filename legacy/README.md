# IceRoot SDK legacy proofs for TypeScript

`@iceroot-network/sdk-legacy` makes, signs, checks and reads the ownership proofs of Solar addresses, in WebAssembly built from the IceRoot SDK's Rust crate `iceroot-sdk-legacy`. A proof shows that a holder controls a Solar mainnet address and names the IceRoot account its holding should be bound to, without any transaction. The format is exactly the one the IceRoot Legacy Signer signs (version 1).

This package is only for proofs made before the IceRoot chain. It pins the classical release of Heartwood Core, `crypto-v0.1.0`, which the proofs made so far were made with, and it does not follow the IceRoot chain's formats. It is the only IceRoot package with secp256k1 and C code (libsecp256k1, compiled into its WebAssembly module); the main package, `@iceroot-network/sdk`, holds none of it. An IceRoot wallet does not need this package.

## Install

No release is available yet: the repository has no `v0.1.0` tag and no release tarball, so the download below does not work until the first release is published. Until then, build the package from source. With [sdk-rust](https://github.com/iceroot-network/sdk-rust) cloned next to this repository (see [Development](../docs/development.md#building-from-source) for the build prerequisites):

<!-- sample: plain -->
```sh
npm install
npm run pack:legacy
# In your application, install the generated tarball:
npm install ../sdk-typescript/legacy/build/pack/iceroot-network-sdk-legacy-0.1.0.tgz
```

Once the packages are published to a registry, the tarball attached to a GitHub release of [sdk-typescript](https://github.com/iceroot-network/sdk-typescript/releases) is the install, with no registry account or token. Each release has two tarballs; take `iceroot-network-sdk-legacy-<version>.tgz`:

<!-- sample: pending; needs: release-tarball -->
```sh
npm install https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/iceroot-network-sdk-legacy-0.1.0.tgz
```

The package has the version of `@iceroot-network/sdk` of the same release. It needs Node 22 or a browser with WebAssembly; a page that loads the module needs `'wasm-unsafe-eval'` in its content security policy.

## Use

<!-- sample: plain -->
```ts
import { initLegacy, OwnershipProof } from "@iceroot-network/sdk-legacy";

await initLegacy();   // browsers and bundlers; the Node build loads the module when imported
const fields = OwnershipProof.verify(pastedProof, new Date());
```

The entries:

| Import | Use it for |
|---|---|
| `@iceroot-network/sdk-legacy` | The proofs and the errors; `initLegacy()` and `initLegacySync(bytes)` load the module |
| `@iceroot-network/sdk-legacy/tauri` | The same interface through the Tauri plugin, which holds the Solar key |
| `@iceroot-network/sdk-legacy/iife`, `@iceroot-network/sdk-legacy/iife/bytes` | A classic script (global `IceRootSdkLegacy`) and its module as bytes (global `IceRootSdkLegacyWasmBytes`) |
| `@iceroot-network/sdk-legacy/wasm` | The `.wasm` file, for hosts that serve it from their own location |

The package carries its own copies of the SDK's common error classes, so an application that uses it with `@iceroot-network/sdk` tells their errors by `error.code`.

The full description, with the message format, signing, Ledger keys, the checks and the errors, is in the [legacy page](../docs/legacy.md) of the documentation.

## Build and test

The package is built from this repository by the same script as the main package, from the same Rust crate with only the `legacy` feature (see [Development](../docs/development.md)).

<!-- sample: plain -->
```sh
npm run build:legacy        # legacy/dist/
npm run build:legacy:test   # legacy/build/test/dist/, with reproducible signatures, for tests only
npm --prefix legacy run check   # types (TypeScript 7.0 and 5.7) and the 112 KiB size budget
npm --prefix legacy run test:node
npm --prefix legacy run test:browser
```

## Licence

Licensed under [Apache-2.0](LICENSE). The licence of every path of the repository is in [REUSE.toml](../REUSE.toml). [NOTICE](NOTICE) lists the third-party credits and the standalone Heartwood Core crate that the module carries. The IceRoot name and logos are all rights reserved. See [TRADEMARK.md](../TRADEMARK.md).
