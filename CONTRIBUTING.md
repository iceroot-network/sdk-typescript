# Contributing to the IceRoot SDK for TypeScript

First read the [general IceRoot rules](https://github.com/iceroot-network/.github/blob/prod/CONTRIBUTING.md): issues, titles, tests, review. This file adds the commands
of this repository. Open your pull request against `dev`.

**Security fault? Do not open an issue or a pull request.** See
[SECURITY.md](https://github.com/iceroot-network/.github/blob/prod/SECURITY.md).

## Set up

Follow [docs/development.md](docs/development.md): Node 22, Rust 1.98 with the
`wasm32-unknown-unknown` target, `wasm-bindgen-cli` 0.2.129, clang and llvm-ar, and a checkout of
`sdk-rust` in `../sdk-rust` at the [revision CI builds](docs/vendor.md). Then:

```sh
npm ci
npx playwright install chromium
```

## Format and lint

```sh
cargo fmt --manifest-path wasm/Cargo.toml    # write the Rust bindings
npm run check:rust                           # check format, Clippy and docs of the bindings
npm run check:types                          # type check, after a build
```

There is no formatter or linter for TypeScript and JavaScript today. Keep the style of the code around
your change.

## Before you open a pull request

```sh
npm run check:rust &&
npm run build && npm run build:test &&
npm run build:legacy && npm run build:legacy:test &&
npm test &&
npm run check
```

CI also runs the browser tests in WebKit on macOS (`npm run test:webkit`). The live end-to-end run
needs a devnet; it is not needed unless a maintainer asks.

If you change a dependency, run `npm run notice` (and `npm run notice:legacy` for the legacy package)
and commit the result.

## Contributor License Agreement

Sign the IceRoot [Contributor License Agreement](https://github.com/iceroot-network/.github/blob/prod/CLA.md) once, on your first pull request, by commenting with the sentence the CLA check asks for. You keep your copyright. If you contribute for an employer, a client or a school, read
[this section of the general rules](https://github.com/iceroot-network/.github/blob/prod/CONTRIBUTING.md#contributor-license-agreement)
**before** you open the pull request.
