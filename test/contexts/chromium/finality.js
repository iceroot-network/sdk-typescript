// The finality surface of the ID entry alone (no core module): the pure checks of
// test/shared/finality-checks.js over the recorded answers in /test/fixtures/v2, then the wait loop
// against a fake `fetch` that answers with the same recordings, so that the loop runs in the browser
// with a real `Response`. The page reports the `.wasm` files it fetched and the requests its fake
// transport saw; nothing leaves the page.

const output = document.getElementById("report");
const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const TIP = "a6e1edb0c522f458fa609ad9d1c8afbc3690da80b37ff91f383bbfbf6d48ccbe";
const TX = "ab5de93e311dd1430b1c69616b8b693028ba985dcfaef649f9a8071256f3c378";
const BASE = "http://127.0.0.1:4003/api";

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
  const id = await import("/dist/web/id.js");
  await id.initId();
  const manifest = JSON.parse(await text("/test/fixtures/v2/manifest.json"));
  const files = {};
  for (const name of Object.keys(manifest.files)) {
    if (name.endsWith(".json") || name.endsWith(".txt")) {
      files[name] = await text(`/test/fixtures/v2/${name}`);
    }
  }
  const report = await globalThis.IceRootFinalityChecks.run({ id, files });

  // The loop: the transaction is read in block 2 (not final), the finalized height is read twice,
  // and the transaction is read again and is final.
  const routes = {
    "/network/list": ["network-list.answer.json"],
    "/network/configuration": ["network-configuration.answer.json"],
    "/block/transaction": ["block-transaction.pending.answer.json", "block-transaction.pending-final.answer.json"],
    "/network/status": ["network-status.enforced.answer.json", "network-status.enforced-two.answer.json"],
    "/finality/stall": ["finality-stall.ok.answer.json"],
  };
  const seen = [];
  const transport = async (url, init) => {
    const path = new URL(url).pathname.slice("/api".length);
    seen.push({ path, method: init.method });
    const queue = routes[path];
    const file = queue.length > 1 ? queue.shift() : queue[0];
    return new Response(files[file], { status: 200 });
  };
  const profile = id.profiles.idDevnet({ relays: [BASE], chainId: "27668", genesisHash: GENESIS });
  const relay = await id.IdRelay.connect(profile, BASE, { transport, rateLimit: false });
  const slept = [];
  const result = await relay.waitFinal(TX, {
    block: { index: 2, hash: TIP },
    sleep: async (milliseconds) => {
      slept.push(milliseconds);
    },
  });
  report.loop = {
    final: result.final,
    block: result.block,
    finalizedHeight: result.progress.finalizedHeight,
    slept,
    requests: seen.map((request) => `${request.method} ${request.path}`),
  };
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
