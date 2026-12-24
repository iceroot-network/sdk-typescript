# Development

## Building from source

A clean clone needs the following tools and the sibling Rust checkout:

- Rust 1.98 with the `wasm32-unknown-unknown` target;
- the `wasm-bindgen` CLI at the exact version of the `wasm-bindgen` crate in `wasm/Cargo.lock` (`cargo install wasm-bindgen-cli --version 0.2.129 --locked`);
- clang and llvm-ar with the wasm32 target, for libsecp256k1, which only the legacy package builds (found as `clang` or `clang-N`, or set `CC_wasm32_unknown_unknown` and `AR_wasm32_unknown_unknown`);
- a checkout of [sdk-rust](https://github.com/iceroot-network/sdk-rust) next to this repository (`../sdk-rust`), which `wasm/Cargo.toml` uses by path. Use the [revision CI builds](vendor.md) for development. Release builds use the matching version tag. The Node client tests also read its recorded devnet answers;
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

The build compiles `wasm/` for `wasm32-unknown-unknown` (the test build with the test seams: reproducible signatures, and the keystore vectors' salts, nonces and lowered parameter floor), runs `wasm-bindgen` for the `web`, `experimental-nodejs-module` and `no-modules` targets, optimizes each module once with `wasm-opt` (`-O1 --dae` for ID, `-Oz` for core and legacy, all with `--converge`), bundles the wrapper for each target with esbuild and emits the declarations with TypeScript. The WebAssembly build uses libsecp256k1's small precomputed tables (`lowmemory`); keys and signatures are identical with either table size.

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
npm run check:size     # the core module at most 450 KiB gzipped, each build of the ID module (the browser's, without the validator's builders, and Node's) at most 590 KiB, and no validator builder in any file of the browser's builds; the legacy package's module at most 112 KiB (npm --prefix legacy run check:size)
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

`.github/workflows/ci.yml` runs on pull requests to `dev` and `prod` and on pushes to `prod`. It checks out sdk-rust next to this repository at the [pinned revision](vendor.md), then runs every check and test above; the WebKit tests run as a job of their own, on macOS. The packed tarball of each run is kept as a workflow artifact for a week.

The WebKit job (`macos-webkit`) runs on `macos-15`. Apple's clang cannot compile for wasm32, so it builds the module with Homebrew's LLVM 18, the version the Linux jobs use. It runs `test:webkit`: a page and a Vite and React app under the page policy, and the refusal without `'wasm-unsafe-eval'`, in Playwright's build of current WebKit. It does not check Safari itself, older Safari releases, iOS or the Tauri plugin on macOS.

The bindings build on sdk-rust, which fetches the public Heartwood Core repository over HTTPS without a dependency secret.

### Releasing

Versions follow Semantic Versioning 2.0.0. For example, `0.1.9` precedes `0.1.10-rc.1`, then `0.1.10`, `0.1.11` and `0.2.0`. Build metadata does not affect the order. Run `node --test test/node/version.test.mjs` to check the comparison and the bump command.

`npm run check:version` checks the root package and lockfile, the legacy package, the Vite example, `wasm/Cargo.toml` and the `iceroot-sdk-wasm` entry in `wasm/Cargo.lock`. The build also checks that the compiled module's `bindingsVersion()` and the package's `VERSION` both match `package.json`.

1. Release sdk-rust first. Check out its matching tag next to this repository.
2. Run `npm run bump -- 0.1.10` with the new version. This updates the files together and refreshes the sdk-rust path dependencies in `wasm/Cargo.lock` offline. The command checks the result with `cargo metadata --locked`.
3. Document any changed or removed interfaces in `release-notes/v<version>.md`. Commit the changes to a branch and merge through a pull request to `dev`, then promote `dev` to `prod`.
4. Before tagging, run `node scripts/release.mjs --dry-run` in a clean checkout with sdk-rust beside it. This builds both packages, checks their assets against `SHA256SUMS` and prints the notes without publishing. An explicit `--tag` or an existing tag for the package version must point to the checked-out commit. The version must be higher than every previous release tag reachable from that commit.
5. Tag the merge commit on `prod` with `v` and the version, then push the tag. The release workflow checks out sdk-rust at the same tag, runs the checks and tests, packs both packages and publishes the GitHub release. The script checks the package versions, the sdk-rust version and tag, and the commit's presence on `prod`. The notes include the vendored Heartwood revision, the version's notes and the changes since the previous release.

## Notices

`NOTICE` lists what the package contains from others: the credits of Heartwood Core's standalone crate, the Rust crates compiled into the module with their licences, copyright lines and licence texts, and the JavaScript side from `package-lock.json`. It is generated: after changing a dependency here or in sdk-rust, run `npm run notice` and commit the result.
