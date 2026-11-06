#!/usr/bin/env node
// Builds the package from the Rust bindings in wasm/ and the TypeScript wrapper in src/.
//
//   node scripts/build.mjs [--variant release|test] [--pack]
//
// The package ships three WebAssembly modules, all built from the crate in wasm/: the core module
// (recovery phrases, the keystore, the vote library and the profile) behind the root entries, the
// ID module (the IceRoot chain's own formats) behind the `id` entry, and the legacy module (the
// ownership proofs of Solar addresses, the one module with secp256k1) behind the `legacy` entry.
// They share no state, and the build checks that no entry reaches another module's files.
//
// Steps, for each module: compile the bindings for wasm32-unknown-unknown with that module's
// features; run wasm-bindgen for the web, Node and classic-script targets; optimize the module once
// with wasm-opt -Oz (the three targets share one .wasm). Then bundle the wrapper for each target
// with esbuild; check the isolation of the two modules; emit the type declarations; write the
// embedded-bytes file of each module for contexts that cannot fetch it; write SHA256SUMS.
//
// The compile uses its own compiler flags (rustFlags below) and ignores RUSTFLAGS, so that every
// builder compiles the module the same way.
//
// The release variant writes dist/, which is what the package ships. The test variant writes
// build/test/dist/ with the test seams compiled in (reproducible signatures, and the keystore
// vectors' salts, nonces and lowered parameter floor), for the cross-checks against native Rust
// and the vectors only; it is never packed. --pack also writes the package tarball and its checksums
// to build/pack/.
//
// Builders need Rust with the wasm32-unknown-unknown target, the wasm-bindgen CLI at the exact
// version of the crate in wasm/Cargo.lock, and clang with the wasm32 target for libsecp256k1
// (set CC_wasm32_unknown_unknown and AR_wasm32_unknown_unknown to choose them). Consumers of the
// package need none of these.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import vm from "node:vm";

import * as esbuild from "esbuild";

import { wasmCompilerEnv } from "./wasm-env.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: options } = parseArgs({
  options: {
    variant: { type: "string", default: "release" },
    pack: { type: "boolean", default: false },
  },
});
const variant = options.variant;
if (variant !== "release" && variant !== "test") {
  fail(`unknown variant ${variant}: use release or test`);
}
if (options.pack && variant !== "release") {
  fail("only the release variant is packed");
}

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const outDir = join(root, variant === "release" ? "dist" : "build/test/dist");
const wasmDir = join(root, "build", variant, "wasm");
const crateDir = join(root, "wasm");

// The three modules. `features` are the crate's features per variant (default features are always
// off); `seams` are the exports of the test seams, which the test module must have and the release
// module must not; `iifeEntry` is the classic-script entry per variant.
const MODULES = [
  {
    key: "core",
    outName: "iceroot_sdk",
    iifeName: "iceroot-sdk",
    iifeGlobal: "IceRootSdk",
    iifeInner: "__icerootSdk",
    bytesGlobal: "IceRootSdkWasmBytes",
    features: { release: "core", test: "core,fixed-aux,keystore-testing" },
    seams: ["keystoreEncryptWithSaltAndNonce", "wasmMemory"],
    iifeEntry: { release: "iife.ts", test: "testing.ts" },
  },
  {
    key: "id",
    outName: "iceroot_sdk_id",
    iifeName: "iceroot-sdk-id",
    iifeGlobal: "IceRootSdkId",
    iifeInner: "__icerootSdkId",
    bytesGlobal: "IceRootSdkIdWasmBytes",
    features: { release: "id", test: "id,fixed-aux" },
    seams: ["wasmMemory"],
    iifeEntry: { release: "iife-id.ts", test: "testing-id.ts" },
  },
  {
    key: "legacy",
    outName: "iceroot_sdk_legacy",
    iifeName: "iceroot-sdk-legacy",
    iifeGlobal: "IceRootSdkLegacy",
    iifeInner: "__icerootSdkLegacy",
    bytesGlobal: "IceRootSdkLegacyWasmBytes",
    features: { release: "legacy", test: "legacy,fixed-aux" },
    seams: ["signProofWithAux", "wasmMemory"],
    iifeEntry: { release: "iife-legacy.ts", test: "testing-legacy.ts" },
  },
];

// The features rustc enables by default for wasm32-unknown-unknown. wasm-bindgen drops the
// target_features section, so wasm-opt is told the same set explicitly and never adds others.
const WASM_FEATURES = [
  "--enable-bulk-memory",
  "--enable-bulk-memory-opt",
  "--enable-multivalue",
  "--enable-mutable-globals",
  "--enable-nontrapping-float-to-int",
  "--enable-reference-types",
  "--enable-sign-ext",
];

async function main() {
  const tools = findTools();
  step(`building the ${variant} variant`);

  rmSync(wasmDir, { recursive: true, force: true });
  const optimized = new Map();
  for (const module of MODULES) {
    const wasm = compileBindings(tools, module);
    runWasmBindgen(tools, module, wasm);
    optimized.set(module.key, optimize(tools, module));
    checkTestSeam(module);
  }

  rmSync(outDir, { recursive: true, force: true });
  await bundle("web", optimized);
  await bundle("node", optimized);
  for (const module of MODULES) {
    await bundleClassicScript(module, optimized.get(module.key));
    writeEmbeddedBytes(module, optimized.get(module.key));
  }
  await bundleTauri();
  checkClassicScriptIsolation();
  if (variant === "release") {
    emitDeclarations();
  }
  writeChecksums(outDir, listFiles(outDir), join(outDir, "SHA256SUMS"));
  report(optimized);

  if (options.pack) {
    pack();
  }
}

// Tools --------------------------------------------------------------------------------------

function findTools() {
  const lock = readFileSync(join(crateDir, "Cargo.lock"), "utf8");
  const locked = /\[\[package\]\]\nname = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock)?.[1];
  if (locked === undefined) {
    fail("wasm/Cargo.lock has no wasm-bindgen package");
  }
  const bindgen = process.env.WASM_BINDGEN ?? "wasm-bindgen";
  let bindgenVersion;
  try {
    bindgenVersion = output(bindgen, ["--version"]).trim().split(/\s+/)[1];
  } catch {
    bindgenVersion = undefined;
  }
  if (bindgenVersion !== locked) {
    fail(
      `wasm-bindgen ${bindgenVersion ?? "(not found)"} does not match the crate's ${locked}: ` +
        `cargo install wasm-bindgen-cli --version ${locked} --locked`,
    );
  }

  let compilerEnv;
  try {
    compilerEnv = wasmCompilerEnv();
  } catch (error) {
    fail(error.message);
  }

  const wasmOpt = join(root, "node_modules", ".bin", "wasm-opt");
  if (!existsSync(wasmOpt)) {
    fail("wasm-opt is missing: run npm install");
  }
  return { bindgen, compilerEnv, wasmOpt };
}

// Rust and wasm-bindgen ----------------------------------------------------------------------

// The compiler flags of the WebAssembly compile:
// - sha2's compact backend: the fully unrolled SHA-256 and SHA-512 rounds cost about 16 KB of
//   module, and the one heavy use, a recovery phrase's PBKDF2, stays well under a second;
// - fixed names for the directories the sources come from (the Cargo home with the registry and
//   the git checkout of heartwood-core, sdk-rust next to this repository, and this repository), so
//   that the module's panic locations name no directory of the machine that built it.
// Two builds give the same bytes when they also use the same checkout paths: sdk-rust is a path
// dependency outside this workspace, and Cargo hashes its absolute path into the crates' symbols.
function rustFlags() {
  const remaps = new Map();
  const remap = (path, name) => {
    remaps.set(resolve(path), name);
    if (existsSync(path)) {
      remaps.set(realpathSync(path), name);
    }
  };
  remap(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "/cargo");
  remap(join(root, "..", "sdk-rust"), "/sdk-rust");
  remap(root, "/sdk-typescript");
  return [
    "--cfg",
    'sha2_backend_soft="compact"',
    ...[...remaps].map(([path, name]) => `--remap-path-prefix=${path}=${name}`),
  ];
}

function compileBindings(tools, module) {
  step(`compiling the ${module.key} module for wasm32-unknown-unknown`);
  const targetDir = join(crateDir, "target", `${variant === "release" ? "release-build" : "test-build"}-${module.key}`);
  const args = [
    "build",
    "--release",
    "--lib",
    "--locked",
    "--target",
    "wasm32-unknown-unknown",
    "--target-dir",
    targetDir,
  ];
  args.push("--no-default-features", "--features", module.features[variant]);
  const env = { ...process.env, ...tools.compilerEnv, CARGO_ENCODED_RUSTFLAGS: rustFlags().join("\x1f") };
  delete env.RUSTFLAGS;
  run("cargo", args, { cwd: crateDir, env });
  return join(targetDir, "wasm32-unknown-unknown", "release", "iceroot_sdk_wasm.wasm");
}

const GLUE_TARGETS = [
  { name: "web", target: "web" },
  { name: "node", target: "experimental-nodejs-module" },
  { name: "iife", target: "no-modules" },
];

function runWasmBindgen(tools, module, wasm) {
  step(`generating the JavaScript glue of the ${module.key} module`);
  for (const { name, target } of GLUE_TARGETS) {
    run(tools.bindgen, ["--target", target, "--out-dir", join(wasmDir, name), "--out-name", module.outName, wasm]);
  }
  const first = readFileSync(join(wasmDir, "web", `${module.outName}_bg.wasm`));
  for (const { name } of GLUE_TARGETS) {
    if (!first.equals(readFileSync(join(wasmDir, name, `${module.outName}_bg.wasm`)))) {
      fail(`wasm-bindgen produced a different ${module.key} module for the ${name} target`);
    }
  }
}

function optimize(tools, module) {
  step(`optimizing the ${module.key} module with wasm-opt -Oz`);
  const input = join(wasmDir, "web", `${module.outName}_bg.wasm`);
  const optimized = join(wasmDir, `${module.outName}_bg.opt.wasm`);
  // --converge repeats the passes while the module still shrinks.
  run(tools.wasmOpt, ["-Oz", "--converge", ...WASM_FEATURES, input, "-o", optimized]);
  return optimized;
}

function checkTestSeam(module) {
  const glue = readFileSync(join(wasmDir, "web", `${module.outName}.js`), "utf8");
  for (const seam of module.seams) {
    const present = glue.includes(seam);
    if (variant === "release" && present) {
      fail(`the release ${module.key} module exports the test seam ${seam}`);
    }
    if (variant === "test" && !present) {
      fail(`the test ${module.key} module lacks the test seam ${seam}`);
    }
  }
}

// Bundles ------------------------------------------------------------------------------------

function entryPoints() {
  return {
    index: join(root, "src", variant === "release" ? "index.ts" : "testing.ts"),
    vote: join(root, "src", "vote.ts"),
    keystore: join(root, "src", "keystore.ts"),
    id: join(root, "src", variant === "release" ? "id.ts" : "testing-id.ts"),
    legacy: join(root, "src", variant === "release" ? "legacy.ts" : "testing-legacy.ts"),
  };
}

// The classic-script build has one script per module: the root with the vote library and the
// keystore as namespaces (the test entry carries them too), the ID entry and the legacy entry.
function classicScriptEntry(module) {
  return join(root, "src", module.iifeEntry[variant]);
}

// Resolves the loader and the glue of one target. The glue stays a separate file next to the
// bundle, unchanged from wasm-bindgen, so bundlers see the usual new URL(..., import.meta.url).
function targetPlugin(target) {
  return {
    name: `iceroot-${target}`,
    setup(build) {
      build.onResolve({ filter: /^#glue\/(web|node)$/ }, () => ({
        path: `./${MODULES[0].outName}.js`,
        external: true,
      }));
      build.onResolve({ filter: /^#glue-id\/(web|node)$/ }, () => ({
        path: `./${MODULES[1].outName}.js`,
        external: true,
      }));
      build.onResolve({ filter: /^#glue-legacy\/(web|node)$/ }, () => ({
        path: `./${MODULES[2].outName}.js`,
        external: true,
      }));
      build.onResolve({ filter: /\/internal\/(id-|legacy-)?loader\.js$/ }, (args) => {
        const kind = args.path.includes("id-loader") ? "id-loader" : args.path.includes("legacy-loader") ? "legacy-loader" : "loader";
        return {
          path: join(dirname(args.importer), "internal", `${kind}${target === "web" ? "" : `-${target}`}.ts`),
        };
      });
    },
  };
}

function common() {
  return {
    bundle: true,
    target: "es2022",
    legalComments: "inline",
    logLevel: "warning",
    define: { __ICEROOT_SDK_VERSION__: JSON.stringify(pkg.version) },
    banner: { js: `/*! ${pkg.name} ${pkg.version} | ${pkg.license} */` },
  };
}

async function bundle(target, optimized) {
  step(`bundling the ${target} build`);
  const dir = join(outDir, target);
  const result = await esbuild.build({
    ...common(),
    absWorkingDir: root,
    entryPoints: entryPoints(),
    outdir: dir,
    format: "esm",
    platform: target === "node" ? "node" : "neutral",
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    metafile: true,
    plugins: [targetPlugin(target)],
  });
  for (const module of MODULES) {
    cpSync(join(wasmDir, target, `${module.outName}.js`), join(dir, `${module.outName}.js`));
    cpSync(optimized.get(module.key), join(dir, `${module.outName}_bg.wasm`));
  }
  checkIsolation(target, result.metafile);
}

// The two modules share nothing, and an application that does not import the ID entry must not
// even name the ID module's files (a bundler would emit the file it finds named). Reachability is
// read from the bundler's metafile: the files a root-side entry can import, statically, through
// its chunks, against the files of the ID entry.
function checkIsolation(target, metafile) {
  const outputs = metafile.outputs;
  const reachable = (entry) => {
    const seen = new Set();
    const stack = [entry];
    const names = [];
    while (stack.length > 0) {
      const file = stack.pop();
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      const output = outputs[file];
      if (output === undefined) {
        continue;
      }
      for (const edge of output.imports) {
        if (edge.external) {
          names.push(edge.path);
        } else {
          stack.push(edge.path);
        }
      }
    }
    return { files: [...seen].filter((file) => outputs[file] !== undefined), imports: names };
  };
  const entries = Object.entries(outputs).filter(([, output]) => output.entryPoint !== undefined);
  const moduleOf = (entryPoint) => {
    if (entryPoint.endsWith("/id.ts") || entryPoint.endsWith("/testing-id.ts")) {
      return 1;
    }
    if (entryPoint.endsWith("/legacy.ts") || entryPoint.endsWith("/testing-legacy.ts")) {
      return 2;
    }
    return 0;
  };
  const names = (module) =>
    module.key === "core" ? [`${module.outName}.js`, `${module.outName}_bg.wasm`] : [module.outName];
  for (const [file, output] of entries) {
    const own = moduleOf(output.entryPoint);
    const others = MODULES.filter((_, index) => index !== own);
    const { files, imports } = reachable(file);
    for (const name of imports) {
      if (others.some((other) => name === `./${other.outName}.js`)) {
        fail(`the ${target} entry ${file} imports the other module's glue ${name}`);
      }
    }
    for (const reached of files) {
      const text = readFileSync(join(root, reached), "utf8");
      for (const other of others) {
        if (names(other).some((name) => text.includes(name))) {
          fail(`the ${MODULES[own].key} entry's ${reached} names the ${other.key} module's files`);
        }
      }
    }
  }
}

async function bundleClassicScript(module, optimized) {
  step(`bundling the classic-script build of the ${module.key} module`);
  const dir = join(outDir, "iife");
  const result = await esbuild.build({
    ...common(),
    banner: {},
    entryPoints: [classicScriptEntry(module)],
    write: false,
    format: "iife",
    globalName: module.iifeInner,
    platform: "browser",
    plugins: [targetPlugin("iife")],
  });
  const wrapper = result.outputFiles[0]?.text;
  if (wrapper === undefined) {
    fail("esbuild wrote no classic-script bundle");
  }
  // wasm-bindgen's classic-script glue defines `wasm_bindgen` in the same function scope as the
  // wrapper, so each script adds exactly one global: IceRootSdk and IceRootSdkId.
  const glue = readFileSync(join(wasmDir, "iife", `${module.outName}.js`), "utf8");
  const script = [
    `/*! ${pkg.name} ${pkg.version} | ${pkg.license} | classic-script build (${module.key} module) */`,
    `var ${module.iifeGlobal} = (function () {`,
    glue,
    wrapper,
    `return ${module.iifeInner};`,
    "})();",
    "",
  ].join("\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${module.iifeName}.js`), script);
  // The glue fetches the module named after the script when init() gets no source.
  cpSync(optimized, join(dir, `${module.iifeName}_bg.wasm`));
}

// Each classic script holds one module's wrapper and glue: it names no global and no file of
// another module's script.
function checkClassicScriptIsolation() {
  const scripts = MODULES.map((module) => readFileSync(join(outDir, "iife", `${module.iifeName}.js`), "utf8"));
  MODULES.forEach((module, index) => {
    const text = (scripts[index] ?? "").replace(/^\/\*![^\n]*\n/, "");
    MODULES.forEach((other, otherIndex) => {
      if (otherIndex === index) {
        return;
      }
      if (new RegExp(`\\b${other.iifeGlobal}\\b`).test(text) || text.includes(`${other.iifeName}_bg.wasm`) || text.includes(`${other.outName}_bg.wasm`)) {
        fail(`the ${module.key} classic script names the ${other.key} module`);
      }
    });
  });
}

// The Tauri entry: the same interface, backed by the native plugin (tauri-plugin-iceroot). It loads
// no WebAssembly module and none of the glue, which the bundle is checked for.
async function bundleTauri() {
  step("bundling the Tauri entry");
  const dir = join(outDir, "tauri");
  await esbuild.build({
    ...common(),
    entryPoints: {
      index: join(root, "src", "tauri", variant === "release" ? "index.ts" : "testing.ts"),
      vote: join(root, "src", "tauri", "vote.ts"),
      keystore: join(root, "src", "tauri", "keystore.ts"),
      legacy: join(root, "src", "tauri", "legacy.ts"),
    },
    outdir: dir,
    format: "esm",
    platform: "neutral",
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    plugins: [
      {
        name: "iceroot-tauri",
        setup(build) {
          build.onResolve({ filter: /^#glue\// }, (args) => {
            throw new Error(`the Tauri entry imports the WebAssembly glue (${args.importer})`);
          });
        },
      },
    ],
  });
  for (const file of listFiles(dir)) {
    const text = readFileSync(join(dir, file), "utf8");
    if (text.includes("iceroot_sdk") || text.includes("wasm-bindgen") || text.includes("WebAssembly.")) {
      fail(`the Tauri entry's ${file} refers to the WebAssembly module`);
    }
  }
}

// The module as a classic script that defines one global, for the Manifest V3 sandbox page (whose
// connect-src 'none' blocks fetching it) and service worker: initSync(IceRootSdkWasmBytes).
function writeEmbeddedBytes(module, optimized) {
  step(`writing the embedded-bytes file of the ${module.key} module`);
  const bytes = readFileSync(optimized);
  const digest = sha256(bytes);
  const script = [
    `/*! ${pkg.name} ${pkg.version} | ${pkg.license} | WebAssembly module ${bytes.length} bytes, SHA-256 ${digest} */`,
    `var ${module.bytesGlobal} = (function (text) {`,
    "  var binary = atob(text);",
    "  var bytes = new Uint8Array(binary.length);",
    "  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);",
    "  return bytes;",
    `})("${bytes.toString("base64")}");`,
    "",
  ].join("\n");
  const file = join(outDir, "iife", `${module.iifeName}-bytes.js`);
  writeFileSync(file, script);

  // The file must decode to exactly the module.
  const context = vm.createContext({ atob, Uint8Array });
  vm.runInContext(script, context);
  const decoded = Buffer.from(vm.runInContext(module.bytesGlobal, context));
  if (!decoded.equals(bytes)) {
    fail(`the embedded-bytes file of the ${module.key} module does not decode to the module`);
  }
}

function emitDeclarations() {
  step("emitting type declarations");
  const types = join(root, "build", "types");
  rmSync(types, { recursive: true, force: true });
  run(process.execPath, [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.build.json"], {
    cwd: root,
  });
  // Ship the declarations reachable from the entry points, and check that none of them refers to
  // the glue, whose types are internal.
  const reachable = new Set();
  const visit = (file) => {
    if (reachable.has(file)) {
      return;
    }
    reachable.add(file);
    const text = readFileSync(join(types, file), "utf8");
    if (text.includes("#glue") || text.includes("build/")) {
      fail(`the declaration ${file} refers to build internals`);
    }
    for (const match of text.matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+)\.js"/g)) {
      const specifier = match[1];
      if (specifier !== undefined) {
        visit(relative(types, join(types, dirname(file), `${specifier}.d.ts`)));
      }
    }
  };
  visit("index.d.ts");
  visit("vote.d.ts");
  visit("keystore.d.ts");
  visit("id.d.ts");
  visit("legacy.d.ts");
  visit("tauri/index.d.ts");
  visit("tauri/vote.d.ts");
  visit("tauri/keystore.d.ts");
  visit("tauri/legacy.d.ts");
  for (const file of reachable) {
    mkdirSync(dirname(join(outDir, "web", file)), { recursive: true });
    cpSync(join(types, file), join(outDir, "web", file));
  }
}

// Checksums and packing ----------------------------------------------------------------------

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function listFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current).sort()) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else {
        files.push(relative(dir, path));
      }
    }
  };
  walk(dir);
  return files;
}

function writeChecksums(dir, files, destination) {
  const lines = files
    .filter((file) => join(dir, file) !== destination)
    .map((file) => `${sha256(readFileSync(join(dir, file)))}  ${file.split("\\").join("/")}`);
  writeFileSync(destination, `${lines.join("\n")}\n`);
}

function pack() {
  step("packing the tarball");
  const packDir = join(root, "build", "pack");
  rmSync(packDir, { recursive: true, force: true });
  mkdirSync(packDir, { recursive: true });
  const result = JSON.parse(output("npm", ["pack", "--json", "--pack-destination", packDir], { cwd: root }));
  const tarball = result[0]?.filename;
  if (tarball === undefined) {
    fail("npm pack wrote no tarball");
  }
  // The release assets: the tarball, and the three modules and their embedded-bytes files on their
  // own for hosts that serve them separately. Their checksums go next to them.
  for (const module of MODULES) {
    cpSync(join(outDir, "web", `${module.outName}_bg.wasm`), join(packDir, `${module.outName}_bg.wasm`));
    cpSync(join(outDir, "iife", `${module.iifeName}-bytes.js`), join(packDir, `${module.iifeName}-bytes.js`));
  }
  writeChecksums(packDir, listFiles(packDir), join(packDir, "SHA256SUMS"));
  step(`packed ${tarball}`);
  process.stdout.write(readFileSync(join(packDir, "SHA256SUMS"), "utf8"));
}

// Output -------------------------------------------------------------------------------------

function report(optimized) {
  const sizes = MODULES.map((module) => `${module.key} ${statSync(optimized.get(module.key)).size} bytes`);
  step(`done: ${relative(root, outDir)} (modules: ${sizes.join(", ")})`);
}

function step(message) {
  process.stdout.write(`build: ${message}\n`);
}

function run(command, args, extra = {}) {
  execFileSync(command, args, { stdio: "inherit", ...extra });
}

function output(command, args, extra = {}) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...extra });
}

function fail(message) {
  process.stderr.write(`build: ${message}\n`);
  process.exit(1);
}

await main();
