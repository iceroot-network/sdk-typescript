# Development

## Building from source

A clean clone needs the following tools and the sibling Rust checkout:

- Rust 1.98 with the `wasm32-unknown-unknown` target;
- the `wasm-bindgen` CLI at the exact version of the `wasm-bindgen` crate in `wasm/Cargo.lock` (`cargo install wasm-bindgen-cli --version 0.2.129 --locked`);
- clang and llvm-ar with the wasm32 target, for libsecp256k1, which only the legacy package builds (found as `clang` or `clang-N`, or set `CC_wasm32_unknown_unknown` and `AR_wasm32_unknown_unknown`);
- a checkout of [sdk-rust](https://github.com/iceroot-network/sdk-rust) next to this repository (`../sdk-rust`), which `wasm/Cargo.toml` uses by path. Use its `dev` branch for this development checkout; CI uses the target branch and release builds use the matching version tag. The Node client tests also read its recorded devnet answers;
- access to the public `https://github.com/iceroot-network/heartwood-core.git` dependency over HTTPS;
- Node 22 and `npm install`, which brings esbuild, TypeScript and `wasm-opt` (binaryen).

`rust-toolchain.toml` pins Rust 1.98.0, as sdk-rust and Heartwood Core. The build passes the compiler its own flags and ignores `RUSTFLAGS`: sha2's compact backend, which keeps the module small, and fixed names for the source directories (the Cargo home, sdk-rust and this repository), so that the module names no directory of the machine that built it. Two builds give the same module when they also use the same checkout paths, because Cargo hashes the absolute path of sdk-rust, a path dependency, into the crates' symbols; the release workflow always builds in the same place.

<!-- sample: plain -->
```sh
npm install
npm run build          # dist/: the three builds, the embedded-bytes files, the Tauri entry, declarations, SHA256SUMS
npm run build:test     # build/test/dist/: the same with reproducible signatures, for tests only
npm run pack           # build/pack/: the tarball, the modules and SHA256SUMS for a release
npm run build:legacy   # legacy/dist/: the same for the legacy package (also build:legacy:test and pack:legacy)
```

The legacy package, `@iceroot-network/sdk-legacy`, is in `legacy/`: its own manifest, sources, tests and size budget. It is built by the same script (`node scripts/build.mjs --package legacy`) from the same crate in `wasm/` with only the `legacy` feature, so `dist/` of the main package holds no secp256k1 and no C code, which the build checks (no file named legacy, no mention of the legacy package and no `secp256k1` in any file or module). Both packages have one version. Its WebAssembly module is built from the same crate; its JavaScript shares the error classes' sources with the main package, so an application that uses both has two copies of them (see [the legacy page](legacy.md#errors)).

The build compiles `wasm/` for `wasm32-unknown-unknown` (the test build with the test seams: reproducible signatures, and the keystore vectors' salts, nonces and lowered parameter floor), runs `wasm-bindgen` for the `web`, `experimental-nodejs-module` and `no-modules` targets, optimizes each module once with `wasm-opt -Oz`, bundles the wrapper for each target with esbuild and emits the declarations with TypeScript. The WebAssembly build uses libsecp256k1's small precomputed tables (`lowmemory`); keys and signatures are identical with either table size.

## Tests and checks

The tests compare every environment with native Rust. `test/vectors/wasm-native-id.json` holds what the chain's formats compute natively (`wasm/examples/id_vectors.rs`) and the specification's vectors are replayed record by record; the vote library's selections, the keystore's vectors and the ownership proofs' vectors (sdk-rust's `vectors/sdk`) are run through the modules too. The test build can sign with fixed auxiliary bytes where a vector asks for it; the published build cannot choose that randomness.

<!-- sample: plain -->
```sh
npm run check:version  # one valid version in package.json, the lock files, legacy, the example and wasm/Cargo.toml
npm run check:docs     # the documentation's sample markers, links and anchors
npm run check:samples  # every TypeScript sample marked verified type-checks against dist/, TypeScript 7.0 and 5.7
npm run check:rust     # rustfmt, clippy (native and wasm32) with warnings as errors
npm run test:rust      # the bindings' unit tests in native Rust
npm run check:vectors  # the vector file equals what native Rust produces now
npm run check:differential  # 10,000 random cases and 10,000 random vote snapshots give the same results natively and in WebAssembly
npm run check:signatures    # the transactions the WebAssembly module signs verify in native Rust, signatures and proofs of possession
npm run check:types    # sources and an application's use of the declarations, TypeScript 7.0 and 5.7
npm run check:size     # the core module at most 450 KiB gzipped, each build of the ID module (the browser's, without the validator's builders, and Node's) at most 580 KiB, and no validator builder in any file of the browser's builds; the legacy package's module at most 112 KiB (npm --prefix legacy run check:size)
npm run check:notice   # NOTICE and legacy/NOTICE match wasm/Cargo.lock and package-lock.json
npm run test:node      # Node: the Node, browser and classic-script builds; the two modules; the chain's formats; the vote library and the keystore (`npm --prefix legacy run test:node` for the legacy proofs)
npm run test:browser   # Chromium: the core and ID modules in pages (`npm --prefix legacy run test:browser` for the legacy module)
npm run example:build  # the example wallet: the packed package installed into it, type-checked with TypeScript 7.0 and 5.7, built by Vite
npm run test:e2e:dry   # the end-to-end run against recorded answers, no chain (docs/e2e.md); npm run test:e2e is the live run
npm run test:webkit    # WebKit (install WebKit first: npx playwright install webkit)
```

| Environment | What runs |
|---|---|
| Node 22 | The Node build; the browser build with `init(bytes)`; the classic-script builds and embedded bytes in an isolated scope with `initSync`; the two modules, each loaded alone; the chain's formats, sign-in and indexer; the vote library and the keystore; no secret left in the modules' memory |
| Chromium and macOS WebKit | The browser build fetched by URL under `script-src 'self' 'wasm-unsafe-eval'`: the core module and the ID module, each alone, and the core page refused without `'wasm-unsafe-eval'` |
| The end-to-end run | `make e2e` against a devnet, or `make e2e-dry` against recorded answers: sixteen cases in Node, Chromium and native Rust, one verdict ([the end-to-end run](e2e.md)); `npm run test:node` tests the harness itself without a chain |
| Signatures made in WebAssembly | `check:signatures`: ten transactions signed in the module (the three transactions of the vectors check, one by a key the module generated, five carrying a proof of possession for each role, one in the genesis block) are read by Heartwood's decoder and every signature and proof is verified by Heartwood's verifier in native Rust |

### Continuous integration

`.github/workflows/ci.yml` runs on pull requests to `dev` and `prod` and on pushes to `prod`. It checks out sdk-rust next to this repository at the branch the change targets, then runs every check and test above; the WebKit tests run as a job of their own, on macOS. The packed tarball of each run is kept as a workflow artifact for a week.

The WebKit job (`macos-webkit`) runs on `macos-15`. Apple's clang cannot compile for wasm32, so it builds the module with Homebrew's LLVM 18, the version the Linux jobs use. It runs `test:webkit`: a page and a Vite and React app under the page policy, and the refusal without `'wasm-unsafe-eval'`, in Playwright's build of current WebKit. It does not check Safari itself, older Safari releases, iOS or the Tauri plugin on macOS.

The bindings build on sdk-rust, which fetches the public Heartwood Core repository over HTTPS without a dependency secret.

### Releasing

The version is a Semantic Versioning 2.0.0 version, and versions are ordered by number, part by part: 0.1.9, then 0.1.10, then 0.1.11, then 0.2.0, and a prerelease (`0.1.10-rc.1`) comes before its release (`0.1.10`). Nothing compares versions as text. `scripts/version.mjs` holds the one comparison; `node --test test/node/version.test.mjs` proves the order.

The version is written in several files: `package.json` and `package-lock.json`, `legacy/package.json`, `examples/vite-react-wallet/package.json`, `wasm/Cargo.toml` (which feeds `bindingsVersion()`, while `package.json` feeds `VERSION`) and the `iceroot-sdk-wasm` entry of `wasm/Cargo.lock`. `npm run check:version` fails when any of them differs, `npm run build` refuses to build then, and `npm run bump -- <version>` sets all of them.

1. Release sdk-rust first, with the same version tag: the package is built from it. `wasm/Cargo.lock` records the version of every sdk-rust crate (they are path dependencies on `../../sdk-rust`) and the build runs cargo with `--locked`, so a new sdk-rust version fails this repository's CI until the lock is refreshed in the same change (step 2).
2. On `dev`, with the sdk-rust checkout next to this repository at the new version, run `npm run bump -- 0.1.10` (the new version). It sets every file above and lets cargo rewrite `wasm/Cargo.lock` offline, then checks it with `cargo metadata --locked`; commit all of it. It refuses a version that is not higher than the current one. Write what applications must know about the version (changed or removed interfaces) in `release-notes/v<version>.md`, and merge `dev` into `prod` through a pull request.
3. Tag the merge commit on `prod` with `v` and the version, and push the tag: `git tag -a v0.1.10 -m "IceRoot SDK for TypeScript 0.1.10"`, then `git push origin v0.1.10`.
4. `.github/workflows/release.yml` checks out sdk-rust at the same tag, runs the checks and tests, packs the package with `npm pack` and publishes the GitHub release with its assets through `scripts/release.mjs`. The script refuses a tag that differs from the version, a version that is not higher than the previous release tag (by number, so 0.1.10 follows 0.1.9), files that hold different versions, an sdk-rust checkout of another version or tag, and a commit that is not on `prod`, and it checks every asset against `SHA256SUMS`. The notes carry the version's notes from `release-notes/` and the commits since the previous tag. `npm run pack && node scripts/release.mjs --tag v0.1.10 --no-build --dry-run` shows the notes and the assets without publishing.

## Notices

`NOTICE` lists what the package contains from others: the credits of Heartwood Core's standalone crate, the Rust crates compiled into the module with their licences, copyright lines and licence texts, and the JavaScript side from `package-lock.json`. It is generated: after changing a dependency here or in sdk-rust, run `npm run notice` and commit the result.
