// The end-to-end run in Node 22, through the Node build of the package. The second WebAssembly
// instance, which signs a draft it is described, is the browser build loaded from its bytes: it
// shares nothing with the first and never reaches the network.
//
//   node test/e2e/node.e2e.mjs        (environment: ICEROOT_E2E_ENV_FILE and the variables of environment.mjs)
//
// Writes results-node.json and typescript-node.json to the artifacts directory. The exit status is 0
// when the results were written, whatever they say: `node test/e2e/summary.mjs` judges them.

import { replayHistory } from "./history.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as sdk from "../../dist/node/index.js";
import * as id from "../../dist/node/id.js";
import * as vote from "../../dist/node/vote.js";
import * as webId from "../../dist/web/id.js";
import { dist, root } from "../node/helpers.mjs";
import { EnvironmentError, settingsFromProcess } from "./environment.mjs";
import { recordedFrom, writeResults } from "./results.mjs";
import { makeSigner } from "./signer.mjs";
import "./cases.js";

let settings;
try {
  settings = settingsFromProcess();
} catch (error) {
  if (error instanceof EnvironmentError) {
    console.error(`e2e: ${error.message}`);
    process.exit(2);
  }
  throw error;
}
if (settings.artifacts === undefined) {
  console.error("e2e: ICEROOT_E2E_ARTIFACTS is not set");
  process.exit(2);
}

await webId.initId(readFileSync(join(dist, "web", "iceroot_sdk_id_bg.wasm")));

/** Runs the legacy package's own Node tests, which replay the stored Solar proofs; one step of case 15. */
function legacyStep() {
  const started = Date.now();
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "test/node/legacy.test.mjs"], {
    cwd: join(root, "legacy"),
    // A run inside node's own test runner must not hand its reporter to the child.
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT")),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const text = `${result.stdout}\n${result.stderr}`;
  const count = (name) => Number((new RegExp(`^# ${name} (\\d+)`, "m").exec(text) ?? [])[1] ?? "NaN");
  const passed = count("pass");
  const failed = count("fail");
  const ok = result.status === 0 && failed === 0 && passed > 0;
  return {
    name: "the legacy package's Node tests replay the stored Solar proofs",
    status: ok ? "PASS" : "FAIL",
    detail: `${passed} passed, ${failed} failed${ok ? "" : ` (status ${result.status})`}`,
    ms: Date.now() - started,
  };
}

const env = {
  live: settings.live,
  relay: settings.relay,
  otherRelays: settings.otherRelays,
  indexer: settings.indexer,
  chainId: settings.chainId,
  genesisHash: settings.genesisHash,
  phrase: settings.phrase,
  funderIndex: settings.funders.node,
  validatorIndex: settings.validators.node,
  endpoint: settings.endpoint,
  endpointToken: settings.endpointToken,
  pollMs: settings.pollMs,
  txTimeoutMs: settings.txTimeoutMs,
  indexerWaitMs: settings.indexerWaitMs,
  maxHeight: settings.maxHeight,
};

let report;
try {
  report = await globalThis.IceRootE2e.run({
    runner: "node",
    label: "node",
    env,
    sdk,
    id,
    vote,
    seeds: readFileSync(join(root, "test", "vectors", "id", "devnet-fixtures", "devnet-seeds.json"), "utf8"),
    recorded: recordedFrom(readFileSync, join(root, "test", "fixtures", "v2")),
    replayHistory,
    signer: makeSigner(webId),
    log: (line) => console.log(line),
  });
  report.cases["15"].steps.push(legacyStep());
  globalThis.IceRootE2e.recount(report);
  console.log(`[node] case 15: ${report.cases["15"].steps.at(-1).status} ${report.cases["15"].steps.at(-1).name} (${report.cases["15"].steps.at(-1).detail})`);
} catch (error) {
  report = { runner: "node", mode: settings.live ? "live" : "dry", error: `${error?.code ?? error?.name ?? "Error"}: ${error?.message ?? error}`, cases: {} };
  console.error(`e2e: the Node run stopped: ${report.error}`);
}
writeResults(settings.artifacts, report, settings.runId);
const counts = report.counts ?? {};
console.log(`[node] ${counts.PASS ?? 0} cases passed, ${counts.FAIL ?? 0} failed, ${counts["NOT RUN"] ?? 0} not run (${report.mode})`);
