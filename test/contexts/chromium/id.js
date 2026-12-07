// Runs the specification vectors of the IceRoot chain's formats and the three transactions in the
// browser: every record through the published browser build's id entry point (the vector files are
// served from /test/vectors, copied byte for byte from the stored set), and the transactions built
// in the module, signed there and read back by Heartwood's decoder in the module. The page loads
// both modules (init() for the root entry, initId() for the id entry) and reports the `.wasm` files
// it fetched, which the browser spec compares with what it expects.

const output = document.getElementById("report");

async function text(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return response.text();
}

/** The `.wasm` files this page fetched, by file name. */
function fetchedModules() {
  return performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name).pathname.split("/").pop())
    .filter((name) => name.endsWith(".wasm"))
    .sort();
}

async function main() {
  const sdk = await import("/dist/web/index.js");
  await sdk.init();
  const id = await import("/dist/web/id.js");
  await id.initId();
  const files = {};
  for (const name of ["I01", "I02", "I03", "I07", "I09", "I10", "I14"]) {
    files[name] = await text(`/test/vectors/id/${name}.jsonl`);
  }
  files.phrase = await text("/test/vectors/id/devnet-fixtures/devnet-phrase.txt");
  files.seeds = await text("/test/vectors/id/devnet-fixtures/devnet-seeds.json");
  files.native = await text("/test/vectors/wasm-native-id.json");
  const report = await globalThis.IceRootIdChecks.run({ sdk, id, files });
  report.wasm = fetchedModules();
  return report;
}

main().then(
  (report) => {
    output.textContent = JSON.stringify(report, null, 2);
    output.dataset.done = "true";
  },
  (error) => {
    output.textContent = JSON.stringify({ ok: false, error: String(error) });
    output.dataset.done = "true";
  },
);
