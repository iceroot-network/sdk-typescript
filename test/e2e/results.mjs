// Writing the results and artifacts of a runner (node, chromium, rust) to the artifacts directory.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Writes `results-<runner>.json`, and `typescript-<label>.json` when the run left artifacts for native Rust.
 * Both carry `runId`, the id of the run that wrote them: the verdict and the native run read nothing
 * that does not carry the id of the run they belong to.
 */
export function writeResults(directory, report, runId) {
  mkdirSync(directory, { recursive: true });
  const { artifacts, ...rest } = report;
  writeFileSync(join(directory, `results-${report.runner}.json`), `${JSON.stringify({ ...rest, runId }, null, 2)}\n`);
  if (artifacts && artifacts.signIn) {
    writeFileSync(join(directory, `typescript-${report.runner}.json`), `${JSON.stringify({ ...artifacts, runId }, null, 2)}\n`);
  }
}

/** The text of a recorded answer of test/fixtures/v2, for the dry run's chain. */
export function recordedFrom(readFileSync, directory) {
  return async (name) => readFileSync(join(directory, name), "utf8");
}
