# Vendor notes: the Rust SDK this package is built from

The WebAssembly modules of this package are compiled from the Rust SDK, [sdk-rust](https://github.com/iceroot-network/sdk-rust). It is not copied into this repository: `wasm/Cargo.toml` reads it by path from a checkout next to this one (`../sdk-rust`), and `Cargo.lock` records the versions of the crates it brings in. These notes name the exact checkout the current code was written and tested against.

## The asset release (testnet launch, 11 December 2026)

| | |
|---|---|
| Repository | `iceroot-network/sdk-rust` |
| Branch | `all-tx-types-1210` |
| Commit | `6b7d6db20fb293431bf6e33f800bd6c3795036d4` |
| What it adds | the builders, the offer file and the readers for native assets, time locks, hash locks, swaps and the key operations; the named refusal codes of the builders; the confirmed maker nonce of an offer; the burn minimum; the cargo feature `validator-builders` that keeps the validator's builders out of the browser's module; the Tauri plugin's commands for them, and the validator's own commands for desktop builds only |

To reproduce a build of this package from that commit:

<!-- sample: plain -->
```sh
git clone https://github.com/iceroot-network/sdk-rust.git ../sdk-rust
git -C ../sdk-rust checkout 6b7d6db20fb293431bf6e33f800bd6c3795036d4
npm ci && npm run build
```

CI checks sdk-rust out at the branch a pull request targets (`dev`), so this change passes CI only once the sdk-rust branch above is merged into `dev`. Release builds use the sdk-rust tag that matches the package version.

## What this package adds over the Rust SDK

- `wasm/src/id.rs` exposes the builders, `IdOffer`, `IdSignedOffer` and `decodeUnder` of the asset release, and the milestone facts of a checked relay. It writes no cryptography: every key, proof, signature and hash is the Rust SDK's.
- The module does not verify the signatures of a swap offer. Native ML-DSA verification costs about 530,000 bytes gzipped in WebAssembly, which no client of this package needs: the node judges the offer's signatures when the swap is submitted. The Rust SDK verifies it natively.
- The bindings name every refusal of the builders (`details.problem`, one name for each rule). `src/id-errors.ts` types them: `BuildRefused.problem` and `BuildRefused.refusal`.
- The browser's ID module is built without the cargo feature `validator-builders` (`wasm/Cargo.toml`): the web and classic-script builds have no validator builder, the Node build has them. `scripts/build.mjs` builds the module twice and checks the export names of each glue file; `scripts/check-size.mjs` looks for them in every file of the browser's builds.
- Values the bindings coerce are range-checked here first: expiry heights and unlock slots are `u32`, the decimals `u8`.

## Size

The ID module is budgeted at 580 KiB (593,920 bytes) gzipped for each of its two builds, down from the 600 KiB of the first version of this change. Measured with `scripts/check-size.mjs` (zlib, level 9): the browser's build is 588,522 bytes and the Node build, which adds the validator's builders, 591,321. Before the asset release the module took 533,779, so the release adds 54,743 bytes to the browser's build; the swap offer's signature verification, which would add 530,000, is left out. wasm-opt -O1 gives the smallest gzip payload of the levels measured (-O2 658,579, -Os 656,158, -Oz 657,512, -O3 660,935).
