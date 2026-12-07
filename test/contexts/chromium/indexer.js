// The client of the IceRoot indexer through the ID entry alone (no core module): the pure checks of
// test/shared/indexer-checks.js over the recorded answers in /test/fixtures/v2, then the transport
// against a fake `fetch` that answers with the same recordings, so that the event stream is read
// from a real web stream (`Response.body`) in the browser, one byte at a time, and resumed after a
// drop with `Last-Event-ID`. The page reports the `.wasm` files it fetched and the requests its fake
// transport saw; nothing leaves the page.

const output = document.getElementById("report");
const GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
const EPOCH = "0123456789abcdef";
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

/** The chunks of `string`, `size` bytes each, as a web stream (the body of a response). */
function chunked(string, size) {
  const bytes = new TextEncoder().encode(string);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(at, at + size));
      at += size;
    },
  });
}

function frames(recording) {
  return recording.match(/[\s\S]*?\n\n/g) || [];
}
function frameId(frame) {
  const found = /^id: (\d+)$/m.exec(frame);
  return found ? Number(found[1]) : NaN;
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
  const report = await globalThis.IceRootIndexerChecks.run({ id, files });

  // The transport: a fake fetch that serves the recordings; the stream body is a web stream.
  const recorded = files["indexer-events.stream.txt"];
  const all = frames(recorded);
  const next = all.slice(all.findIndex((frame) => frameId(frame) === 6)).join("");
  const through5 = all.slice(0, all.findIndex((frame) => frameId(frame) === 5) + 1).join("");
  const hello = (oldest, newest) =>
    `event: hello\ndata: ${JSON.stringify({ epoch: EPOCH, oldest_id: oldest, newest_id: newest })}\n\n`;
  const firstConnection = hello(0, 0) + through5 + next.slice(0, next.indexOf("data: ") + 10);
  const secondConnection = hello(1, 10) + next;
  const events = [firstConnection, secondConnection];
  const seen = [];
  const transport = async (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname.slice("/api".length);
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    seen.push({ path, search: parsed.search, method: init.method, lastEventId: headers["last-event-id"], accept: headers["accept"] });
    if (path === "/events") {
      return new Response(chunked(events.shift(), 1), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    const file = {
      "/network/list": "network-list.answer.json",
      "/network/configuration": "network-configuration.answer.json",
      "/indexer/status": "indexer-status.answer.json",
      "/validator/declarations": "indexer-validator-declarations.answer.json",
    }[path];
    return new Response(files[file], { status: 200 });
  };
  const profile = id.profiles.idDevnet({ relays: [BASE], chainId: "27668", genesisHash: GENESIS });
  const indexer = await id.IdIndexer.connect(profile, BASE, { transport });
  const declarations = await indexer.request("validatorDeclarations", { validator: { name: "exampleval" } });
  const first = indexer.events();
  const got = [];
  for await (const output of first) {
    if (output.kind === "event" && output.id !== null) got.push(output.id);
  }
  const advice = first.reconnect();
  const second = indexer.events(advice.cursor);
  for await (const output of second) {
    if (output.kind === "event" && output.id !== null) got.push(output.id);
  }
  report.transport = {
    configuredNetwork: indexer.configuration.network,
    declarationsTotal: declarations.total_count,
    ids: got,
    partialDropped: first.partialDropped,
    delayMs: advice.delayMs,
    resumedCursor: advice.cursor,
    requests: seen,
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
