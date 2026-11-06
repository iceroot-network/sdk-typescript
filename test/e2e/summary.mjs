// Judges the results of a run: one cell for each case of the matrix and each runner that must run it,
// the cells made of the steps the runners recorded (results-<runner>.json), and the exit status.
//
//   node test/e2e/summary.mjs        (environment: ICEROOT_E2E_ENV_FILE and the variables of environment.mjs)
//
// A cell is PASS (all its steps passed), FAIL, or NOT RUN. A live run exits 0 only when every cell is
// PASS or a NOT RUN that the allow-list excuses with a reason (never under ICEROOT_E2E_STRICT=1, the
// gate run). A dry run has no chain: it exits 0 when no cell failed and every step that did not run
// says that it needs the chain; it is never a gate result and its summary says so.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { EnvironmentError, ROOT, settingsFromProcess } from "./environment.mjs";

const MATRIX = JSON.parse(readFileSync(join(ROOT, "test", "e2e", "matrix.json"), "utf8"));

/** Names a run writes into its artifacts directory; a directory holding any of them is not a new directory. */
export const RUN_FILES = [/^results-.*\.json$/, /^typescript-.*\.json$/, /^summary\./i, /^run\.log$/, /^RUN-ID$/];

/** The names in `names` that an earlier run left behind. */
export function leftovers(names) {
  return names.filter((name) => RUN_FILES.some((pattern) => pattern.test(name)));
}

/** Reads results-<runner>.json for each runner of the matrix from `directory`. */
export function readResults(directory) {
  const results = {};
  for (const runner of MATRIX.runners) {
    const file = join(directory, `results-${runner}.json`);
    if (existsSync(file)) {
      results[runner] = JSON.parse(readFileSync(file, "utf8"));
    }
  }
  return results;
}

/** The allow-list's entries: { case, runner, step?, reason }; every entry has a reason. */
export function readAllowList(file) {
  const list = JSON.parse(readFileSync(file, "utf8"));
  if (list.format !== "iceroot-e2e-allow-list/1" || !Array.isArray(list.allow)) {
    throw new EnvironmentError(`${file} is not an allow-list of format iceroot-e2e-allow-list/1`);
  }
  for (const entry of list.allow) {
    if (typeof entry.reason !== "string" || entry.reason.trim() === "" || !Number.isInteger(entry.case) || typeof entry.runner !== "string") {
      throw new EnvironmentError(`${file}: every entry names a case, a runner and the reason it may be NOT RUN`);
    }
  }
  return list.allow;
}

function statusOf(steps) {
  if (steps.some((step) => step.status === "FAIL")) return "FAIL";
  if (steps.length === 0 || steps.some((step) => step.status === "NOT RUN")) return "NOT RUN";
  return "PASS";
}

/** Case 16's cell for the harness as a whole: the runs agree, the artifacts were read natively, the bound held. */
function metaCell(results, settings) {
  const steps = [];
  const wanted = MATRIX.cases.filter((entry) => entry.runners.includes("node") && entry.runners.includes("chromium")).map((entry) => String(entry.case));
  const ran = (runner) => wanted.filter((number) => results[runner]?.cases?.[number]?.steps?.length > 0);
  const nodeRan = ran("node");
  const chromiumRan = ran("chromium");
  steps.push(
    results.node && results.chromium && nodeRan.length === wanted.length && chromiumRan.length === wanted.length
      ? { name: "Node and Chromium recorded steps for the same cases", status: "PASS", detail: `${wanted.length} cases each` }
      : { name: "Node and Chromium recorded steps for the same cases", status: "FAIL", detail: `Node ${nodeRan.length} of ${wanted.length}, Chromium ${chromiumRan.length} of ${wanted.length}` },
  );
  const withArtifacts = ["node", "chromium"].filter((runner) => results[runner]?.cases?.["14"]?.steps?.some((step) => step.status === "PASS"));
  const verified = (results.rust?.cases?.["16"]?.steps ?? []).filter((step) => step.name.startsWith("native Rust verified the artifacts of") && step.status === "PASS");
  steps.push(
    withArtifacts.length > 0 && verified.length === withArtifacts.length
      ? { name: "native Rust read the signed messages of every TypeScript run", status: "PASS", detail: `${verified.length} runs` }
      : { name: "native Rust read the signed messages of every TypeScript run", status: "FAIL", detail: `${verified.length} of ${withArtifacts.length} runs verified` },
  );
  if (!settings.live) {
    steps.push({ name: "the chain stayed within the bound of the short run", status: "NOT RUN", reason: "chain", detail: "the dry run has no chain" });
  } else {
    const tips = ["node", "chromium", "rust"].flatMap((runner) => (results[runner]?.tips ?? []).filter((tip) => tip.height !== undefined).map((tip) => ({ runner, ...tip })));
    const limit = settings.boundHeight ?? settings.maxHeight;
    const over = tips.filter((tip) => tip.height > limit);
    steps.push(
      tips.length === 0
        ? { name: "the chain stayed within the bound of the short run", status: "NOT RUN", reason: "chain", detail: "no run recorded a height" }
        : over.length === 0
          ? { name: "the chain stayed within the bound of the short run", status: "PASS", detail: `highest ${Math.max(...tips.map((tip) => tip.height))} of ${limit} (${settings.rounds} rounds)` }
          : { name: "the chain stayed within the bound of the short run", status: "FAIL", detail: `${over[0].runner} saw height ${over[0].height}, the last is ${limit}` },
    );
  }
  return steps;
}

/**
 * The verdict of a run. `results` is { runner: report }, `allow` the allow-list entries. Returns the
 * cells, the totals and the exit status.
 */
export function judge({ settings, results: found, allow }) {
  // A result counts only when it carries the id of this run: a file an earlier run left, or one that
  // was written by hand, is the same as no result.
  const results = {};
  const foreign = {};
  for (const [runner, report] of Object.entries(found)) {
    if (typeof settings.runId === "string" && settings.runId !== "" && report?.runId === settings.runId) {
      results[runner] = report;
    } else {
      foreign[runner] = report?.runId === undefined ? "carries no run id" : "belongs to another run";
    }
  }
  const cells = [];
  for (const entry of MATRIX.cases) {
    for (const runner of entry.runners) {
      const key = String(entry.case);
      const report = results[runner];
      let steps;
      if (runner === "meta" && entry.case === 16) {
        steps = metaCell(results, settings);
      } else if (report === undefined) {
        steps = [
          {
            name: "the runner produced no result",
            status: "NOT RUN",
            reason: "no result",
            detail: foreign[runner] === undefined ? `results-${runner}.json is missing` : `results-${runner}.json ${foreign[runner]}: it is not a result of this run`,
          },
        ];
      } else if (report.error !== undefined) {
        steps = [{ name: "the runner stopped before its cases", status: "FAIL", detail: report.error }];
      } else {
        steps = report.cases?.[key]?.steps ?? [];
        if (steps.length === 0) {
          steps = [{ name: "the runner recorded no step for this case", status: "NOT RUN", reason: "no result", detail: "" }];
        }
      }
      const excuses = settings.strict ? [] : allow.filter((rule) => rule.case === entry.case && rule.runner === runner);
      const excused = (step) => step.status === "NOT RUN" && excuses.some((rule) => rule.step === undefined || step.name.startsWith(rule.step));
      const status = statusOf(steps);
      const notRun = steps.filter((step) => step.status === "NOT RUN");
      const allowed = status === "NOT RUN" && notRun.every(excused);
      const dryOk = !settings.live && status === "NOT RUN" && notRun.every((step) => step.reason === "chain");
      cells.push({
        case: entry.case,
        title: entry.title,
        runner,
        status,
        ran: steps.filter((step) => step.status !== "NOT RUN").length,
        total: steps.length,
        allowed,
        expectedWithoutChain: dryOk,
        reasons: [...new Set(notRun.map((step) => step.reason ?? "unknown"))],
        steps,
        excuse: allowed ? excuses.map((rule) => rule.reason) : [],
      });
    }
  }
  const failed = cells.filter((cell) => cell.status === "FAIL");
  const blocked = cells.filter((cell) => cell.status === "NOT RUN" && !cell.allowed && !cell.expectedWithoutChain);
  const totals = {
    cells: cells.length,
    pass: cells.filter((cell) => cell.status === "PASS").length,
    fail: failed.length,
    notRun: cells.filter((cell) => cell.status === "NOT RUN").length,
    allowed: cells.filter((cell) => cell.allowed).length,
    needChain: cells.filter((cell) => cell.expectedWithoutChain).length,
  };
  return { mode: settings.live ? "live" : "dry", strict: settings.strict, gate: settings.live, cells, totals, exit: failed.length === 0 && blocked.length === 0 ? 0 : 1 };
}

/** The table and the totals, as text. */
export function render(verdict) {
  const lines = [];
  lines.push(`# End-to-end results (${verdict.mode}${verdict.strict ? ", strict" : ""})`, "");
  lines.push("| case | runner | status | steps run | note |", "|---|---|---|---|---|");
  for (const cell of verdict.cells) {
    const note = cell.status === "PASS" ? "" : cell.status === "FAIL" ? cell.steps.filter((s) => s.status === "FAIL").map((s) => `${s.name}: ${s.detail}`).join("; ") : cell.allowed ? `allowed: ${cell.excuse.join("; ")}` : `not run (${cell.reasons.join(", ")})${cell.reasons.includes("no result") && cell.steps[0]?.detail ? `: ${cell.steps[0].detail}` : ""}`;
    lines.push(`| ${cell.case} | ${cell.runner} | ${cell.status}${cell.allowed ? " (allowed)" : ""} | ${cell.ran} of ${cell.total} | ${note.replaceAll("|", "/")} |`);
  }
  const t = verdict.totals;
  lines.push("", `${t.cells} cells: ${t.pass} PASS, ${t.fail} FAIL, ${t.notRun} NOT RUN (${t.allowed} allowed, ${t.needChain} waiting for a chain).`);
  if (!verdict.gate) {
    lines.push("", "DRY RUN: no chain was contacted. This is not a result of the gate; the cells that need a chain are NOT RUN.");
  }
  lines.push(verdict.exit === 0 ? "" : "", verdict.exit === 0 ? "Result: no failure" + (verdict.gate ? " and nothing unexcused left out." : ".") : "Result: FAILED or NOT RUN without an excuse.");
  return lines.join("\n");
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  try {
    const settings = settingsFromProcess();
    if (settings.artifacts === undefined) {
      throw new EnvironmentError("ICEROOT_E2E_ARTIFACTS is not set");
    }
    // Run by hand over a finished run: its id is the one run.mjs wrote beside the results.
    const idFile = join(settings.artifacts, "RUN-ID");
    const runId = settings.runId ?? (existsSync(idFile) ? readFileSync(idFile, "utf8").trim() : undefined);
    if (runId === undefined || runId === "") {
      throw new EnvironmentError(`no run id: ${settings.runId === undefined ? idFile : "ICEROOT_E2E_RUN_ID"} is missing, so no result can be tied to a run`);
    }
    const verdict = judge({ settings: { ...settings, runId }, results: readResults(settings.artifacts), allow: settings.strict ? [] : readAllowList(settings.allowList) });
    const text = render(verdict);
    writeFileSync(join(settings.artifacts, "SUMMARY.md"), `${text}\n`);
    writeFileSync(join(settings.artifacts, "summary.json"), `${JSON.stringify(verdict, null, 2)}\n`);
    console.log(text);
    process.exit(verdict.exit);
  } catch (error) {
    if (error instanceof EnvironmentError) {
      console.error(`e2e: ${error.message}`);
      process.exit(2);
    }
    throw error;
  }
}
