// The end-to-end run in Chromium, through the browser build of the package, under the page policy
// script-src 'self' 'wasm-unsafe-eval'. The chain's services are reached through the server of the
// run (server.mjs) on the page's own origin.
//
// The second WebAssembly instance runs in a worker served with no network access at all, as a
// Manifest V3 sandbox page has. The page fetches the module's bytes and hands them to it; the worker
// is described a transfer, builds the draft again, checks it is the one reviewed and signs it.

import { replayHistory } from "./history.mjs";
import * as sdk from "/dist/web/index.js";
import * as id from "/dist/web/id.js";
import * as vote from "/dist/web/vote.js";
import { STEP_MARKER } from "/test/e2e/console-check.mjs";

const output = document.getElementById("report");
const logArea = document.getElementById("log");

function log(line) {
  console.log(line);
  logArea.textContent += `${line}\n`;
}

async function text(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return response.text();
}

function signingWorker(wasm) {
  const worker = new Worker("/sandboxed/test/e2e/signer-worker.js", { type: "module" });
  const pending = new Map();
  let next = 0;
  worker.onmessage = ({ data }) => {
    const waiting = pending.get(data.id);
    pending.delete(data.id);
    if (data.error === undefined) {
      waiting.resolve(data.result);
    } else {
      waiting.reject(new Error(data.error));
    }
  };
  worker.onerror = (event) => {
    for (const waiting of pending.values()) {
      waiting.reject(new Error(`the signing worker failed: ${event.message}`));
    }
    pending.clear();
  };
  const call = (request, transfer = []) =>
    new Promise((resolve, reject) => {
      next += 1;
      pending.set(next, { resolve, reject });
      worker.postMessage({ id: next, request }, transfer);
    });
  return call({ init: wasm }, [wasm.buffer]).then(() => ({
    sign: (request) => call({ sign: request }),
    probe: () => call({ probe: `${location.origin}/relay/network/list` }).then((answer) => answer.fetched),
  }));
}

async function main() {
  const config = await (await fetch("/config.json")).json();
  await sdk.init();
  await id.initId();
  const wasm = new Uint8Array(await (await fetch("/dist/web/iceroot_sdk_id_bg.wasm")).arrayBuffer());
  const worker = await signingWorker(wasm);
  const env = {
    ...config,
    relay: config.live ? `${location.origin}/relay` : undefined,
    otherRelays: Array.from({ length: config.live ? config.otherRelays : 0 }, (_, index) => `${location.origin}/relay${index + 1}`),
    indexer: config.live ? `${location.origin}/indexer` : undefined,
    endpoint: config.hasEndpoint ? `${location.origin}/endpoint` : undefined,
  };
  return globalThis.IceRootE2e.run({
    runner: "chromium",
    label: "web",
    env,
    sdk,
    id,
    vote,
    seeds: await text("/test/vectors/id/devnet-fixtures/devnet-seeds.json"),
    recorded: (name) => text(`/test/fixtures/v2/${name}`),
    replayHistory,
    signer: worker.sign,
    probe: worker.probe,
    stepStarted: (number, name) => console.log(STEP_MARKER + JSON.stringify([number, name])),
    log,
  });
}

main().then(
  (report) => {
    output.textContent = JSON.stringify(report);
    output.dataset.done = "true";
  },
  (error) => {
    output.textContent = JSON.stringify({ runner: "chromium", error: `${error?.code ?? error?.name ?? "Error"}: ${error?.message ?? error}`, cases: {} });
    output.dataset.done = "true";
  },
);
