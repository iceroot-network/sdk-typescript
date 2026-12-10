# Vendor notes: the Rust SDK this package is built from

The WebAssembly modules of this package are compiled from the Rust SDK, [sdk-rust](https://github.com/iceroot-network/sdk-rust). It is not copied into this repository: `wasm/Cargo.toml` reads it by path from a checkout next to this one (`../sdk-rust`), and `Cargo.lock` records the versions of the crates it brings in. These notes name the exact checkout the current code was written and tested against.

## The asset release (testnet launch, 11 December 2026)

| | |
|---|---|
| Repository | `iceroot-network/sdk-rust` |
| Branch | `all-tx-types-1210` |
| Commit | `6b2eb66a21e5d42a1e80cd6e9526d9ff79b35b29` |
| What it adds | the builders, the offer file and the readers for native assets, time locks, hash locks, swaps and the key operations; the Tauri plugin's commands for them; the validator's own commands for desktop builds only |

To reproduce a build of this package from that commit:

<!-- sample: plain -->
```sh
git clone https://github.com/iceroot-network/sdk-rust.git ../sdk-rust
git -C ../sdk-rust checkout 6b2eb66a21e5d42a1e80cd6e9526d9ff79b35b29
npm ci && npm run build
```

CI checks sdk-rust out at the branch a pull request targets (`dev`), so this change passes CI only once the sdk-rust branch above is merged into `dev`. Release builds use the sdk-rust tag that matches the package version.

## What this package adds over the Rust SDK

- `wasm/src/id.rs` exposes the builders, `IdOffer`, `IdSignedOffer` and `decodeUnder` of the asset release, and the milestone facts of a checked relay. It writes no cryptography: every key, proof, signature and hash is the Rust SDK's.
- The module does not verify the signatures of a swap offer. Native ML-DSA verification costs about 530,000 bytes gzipped in WebAssembly, which no client of this package needs: the node judges the offer's signatures when the swap is submitted. The Rust SDK verifies it natively.
- The Rust bindings name some refusals of the release as `other`. `src/internal/error-codes.ts` gives them their `details.problem` from the text of the refusal, until the bindings name them: `exit-needs-memo`, `root-cannot-exit`, `htlc-expiry-too-soon`, `offer-expired`, `time-lock-entry-below-minimum`, `swap-self-trade`, `swap-too-large`, `offer-file`, `offer-maker`, `offer-signature`, `witness-verify` and `not-in-force`. A refusal that already names its problem is not touched.
- Values the bindings coerce are range-checked here first: expiry heights and unlock slots are `u32`, the decimals `u8`. An exit memo of blanks is refused here (the bindings only refuse an empty one).

## Size

The id module is 590,104 bytes gzipped (budget 614,400): 533,779 before the release, 30,483 more from the Rust SDK's code for it and 25,842 from this package's glue.
