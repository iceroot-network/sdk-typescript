// The environment of the end-to-end run (`make sdk-3b-e2e`), read from variables and from one
// environment file, and the settings that follow from it.
//
// A file is `NAME=value` lines (`#` starts a comment). A variable already set in the process wins
// over the file, so one value can be changed for one run. The template is e2e/e2e.env.template;
// docs/e2e.md describes every name.
//
// The run is bounded as the short-chain rule says: a test chain runs 2 rounds. A larger number of
// rounds is refused unless the run names the exception it is, and never more than 5.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The bound of a short chain: its rounds, and the most a named exception may ask for. */
export const ROUNDS = Object.freeze({ standard: 2, exceptionMost: 5 });

/**
 * How long a step waits for the indexer to reach a block the node already has, in block times. The indexer
 * takes each block a moment after the node does; two block times is the whole allowance. This is the one place
 * the bound is stated: `indexerWaitMs` below derives the milliseconds from the block time of the run
 * (ICEROOT_E2E_SLOT_SECONDS), and every runner and the helper in cases.js read that value.
 */
export const INDEXER_WAIT_BLOCKS = 2;

/** The bound, in milliseconds, of a wait for the indexer: `INDEXER_WAIT_BLOCKS` block times of `slotSeconds`. */
export function indexerWaitMs(slotSeconds) {
  return INDEXER_WAIT_BLOCKS * slotSeconds * 1000;
}

/** Blocks in a round of the chain. Another value is allowed only with a named exception. */
export const SLOTS_PER_ROUND = 53;

/** What the recorded answers of the dry run describe (test/fixtures/v2). */
export const RECORDED = Object.freeze({
  chainId: "27668",
  genesisHash: "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb",
});

const PREFIX = "ICEROOT_E2E_";

/** Every name the run reads, with what it is for. */
export const NAMES = Object.freeze({
  MODE: "live (default) or dry: dry never contacts a chain",
  RELAY: "the relay's URL with its API base path, for example https://api-devnet.iceroot.com/api (live)",
  OTHER_RELAYS: "comma-separated URLs of the devnet's other relays; case 1 holds each to the same chain (the gate run names them all)",
  INDEXER: "the indexer's URL with its API base path (live)",
  CHAIN_ID: "the chain id the devnet serves, a decimal number (live)",
  GENESIS_HASH: "the genesis hash of the devnet, 64 lowercase hex digits (live)",
  PHRASE_FILE: "a file holding the fixture recovery phrase of the development genesis (24 words); or PHRASE",
  PHRASE: "the fixture recovery phrase itself (24 words)",
  FUNDER_NODE: "the address index of the account that funds the Node run (default 1: genesis-1)",
  FUNDER_CHROMIUM: "the address index of the account that funds the Chromium run (default 2: genesis-2)",
  FUNDER_RUST: "the address index of the account that funds the native Rust run (default 0: team-placeholder-1)",
  VALIDATOR_NODE: "the fixture validator (0 to 52) whose account the Node run declares terms from (default 0)",
  VALIDATOR_CHROMIUM: "the fixture validator the Chromium run declares terms from (default 1)",
  ENDPOINT: "the URL of the app-wiring endpoint with its API base path; case 16 repeats the connection through it",
  ENDPOINT_TOKEN: "the bearer token of the endpoint (a secret: an environment file that holds it must not be readable by others)",
  ROUNDS: "the rounds the chain may run, 2 unless a named exception asks for more (at most 5)",
  ROUNDS_EXCEPTION: "the name of the exception that allows more than 2 rounds, or another number of slots in a round",
  SLOT_SECONDS: "seconds in a slot (default 8)",
  SLOTS_PER_ROUND: "blocks in a round: 53, another number only with a named exception",
  MAX_HEIGHT: "the last height the run may see; it can lower the bound (default and most: 1 + rounds * slots per round)",
  TX_TIMEOUT_SECONDS: "how long a transaction may wait for its block (default 120)",
  POLL_MS: "milliseconds between two polls of the node (default 2500; the node allows 100 requests a minute)",
  RUST_DIR: "the sdk-rust checkout the native run uses (default ../sdk-rust next to this repository)",
  GO_DIR: "the sdk-go checkout whose sign-in tests run as the Go leg of case 14; without it that leg is NOT RUN",
  ARTIFACTS: "the directory the run writes its results and artifacts to (the Makefile names one)",
  ALLOW_LIST: "the allow-list of cells that may be NOT RUN (default test/e2e/allow-list.json)",
  STRICT: "1: ignore the allow-list (the gate run); refused with MODE=dry",
  RUN_ID: "set by the run itself, a new one for every run, and stamped on every result; never read from a file",
});

export class EnvironmentError extends Error {
  constructor(message) {
    super(message);
    this.name = "EnvironmentError";
  }
}

/** The pairs of an environment file. A file that holds the endpoint token and is readable by others is refused. */
export function readEnvironmentFile(file) {
  if (!existsSync(file)) {
    throw new EnvironmentError(`the environment file ${file} does not exist`);
  }
  const text = readFileSync(file, "utf8");
  const pairs = {};
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      return;
    }
    const equals = line.indexOf("=");
    if (equals < 1) {
      throw new EnvironmentError(`${file}:${index + 1}: expected NAME=value`);
    }
    const name = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
      value = value.slice(1, -1);
    }
    if (!name.startsWith(PREFIX) || !(name.slice(PREFIX.length) in NAMES)) {
      throw new EnvironmentError(`${file}:${index + 1}: ${name} is not a name of the end-to-end environment`);
    }
    if (name === `${PREFIX}RUN_ID`) {
      throw new EnvironmentError(`${file}:${index + 1}: ${name} is set by the run itself, not by a file`);
    }
    pairs[name] = value;
  });
  if (pairs[`${PREFIX}ENDPOINT_TOKEN`] !== undefined && pairs[`${PREFIX}ENDPOINT_TOKEN`] !== "" && (statSync(file).mode & 0o077) !== 0) {
    throw new EnvironmentError(`${file} holds the endpoint token and others can read it: chmod 600 ${file}`);
  }
  return pairs;
}

function integer(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if (value === undefined || value === "") {
    if (fallback === undefined) {
      throw new EnvironmentError(`${PREFIX}${name} is not set`);
    }
    return fallback;
  }
  if (!/^(0|[1-9][0-9]{0,15})$/.test(value)) {
    throw new EnvironmentError(`${PREFIX}${name} is a whole number, not ${JSON.stringify(value)}`);
  }
  const number = Number(value);
  if (number < min || number > max) {
    throw new EnvironmentError(`${PREFIX}${name} is from ${min} to ${max}, not ${value}`);
  }
  return number;
}

function url(value, name) {
  if (value === undefined || value === "") {
    throw new EnvironmentError(`${PREFIX}${name} is not set`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new EnvironmentError(`${PREFIX}${name} is not a URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new EnvironmentError(`${PREFIX}${name} is an http or https URL`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new EnvironmentError(`${PREFIX}${name} carries no user name or password in the URL`);
  }
  return value.replace(/\/+$/, "");
}

/** The rounds, under the short-chain rule. */
export function roundsFrom(rounds, exception) {
  const count = integer(rounds, "ROUNDS", { min: 1, max: ROUNDS.exceptionMost, fallback: ROUNDS.standard });
  if (count > ROUNDS.standard && (exception === undefined || exception.trim() === "")) {
    throw new EnvironmentError(
      `${PREFIX}ROUNDS asks for ${count} rounds; a test chain runs ${ROUNDS.standard} unless the run names its exception in ${PREFIX}ROUNDS_EXCEPTION`,
    );
  }
  return count;
}

/** The fixture phrase's words from its text. */
function phraseWords(text) {
  const words = text.trim().split(/\s+/);
  if (words.length !== 24 || words.some((word) => !/^[a-z]+$/.test(word))) {
    throw new EnvironmentError("the fixture phrase is 24 lowercase words");
  }
  return words.join(" ");
}

/**
 * The settings of a run. `source` is the process environment (or a copy); `file` the environment
 * file's pairs, under it. `mode` dry needs no chain: the recorded answers stand in.
 */
export function settingsFrom(source, file = {}, { root = ROOT } = {}) {
  const get = (name) => {
    const key = `${PREFIX}${name}`;
    return source[key] !== undefined && source[key] !== "" ? source[key] : file[key];
  };
  const mode = get("MODE") ?? "live";
  if (mode !== "live" && mode !== "dry") {
    throw new EnvironmentError(`${PREFIX}MODE is live or dry, not ${JSON.stringify(mode)}`);
  }
  const live = mode === "live";
  const rounds = roundsFrom(get("ROUNDS"), get("ROUNDS_EXCEPTION"));
  const slotSeconds = integer(get("SLOT_SECONDS"), "SLOT_SECONDS", { min: 1, max: 600, fallback: 8 });
  const excepted = get("ROUNDS_EXCEPTION") !== undefined && get("ROUNDS_EXCEPTION").trim() !== "";
  const slotsPerRound = integer(get("SLOTS_PER_ROUND"), "SLOTS_PER_ROUND", { min: 1, max: 10000, fallback: SLOTS_PER_ROUND });
  if (slotsPerRound !== SLOTS_PER_ROUND && !excepted) {
    throw new EnvironmentError(
      `${PREFIX}SLOTS_PER_ROUND is ${SLOTS_PER_ROUND}; another value widens the bound of the short run and needs a named exception in ${PREFIX}ROUNDS_EXCEPTION`,
    );
  }
  // The bound of the run. MAX_HEIGHT may only lower it.
  const boundHeight = 1 + rounds * slotsPerRound;
  const maxHeight = integer(get("MAX_HEIGHT"), "MAX_HEIGHT", { min: 2, max: boundHeight, fallback: boundHeight });
  if (get("STRICT") === "1" && !live) {
    throw new EnvironmentError(`${PREFIX}STRICT=1 is the gate run and needs ${PREFIX}MODE=live; a dry run is never a gate result`);
  }

  let chainId = get("CHAIN_ID");
  let genesisHash = get("GENESIS_HASH");
  let relay;
  let indexer;
  let otherRelays = [];
  if (live) {
    relay = url(get("RELAY"), "RELAY");
    if (get("OTHER_RELAYS") !== undefined) {
      otherRelays = get("OTHER_RELAYS")
        .split(",")
        .map((entry) => url(entry.trim(), "OTHER_RELAYS"));
      if (new Set([relay, ...otherRelays]).size !== otherRelays.length + 1) {
        throw new EnvironmentError(`${PREFIX}OTHER_RELAYS names a relay twice, or the relay of ${PREFIX}RELAY again`);
      }
    }
    indexer = url(get("INDEXER"), "INDEXER");
    if (chainId === undefined || !/^(0|[1-9][0-9]{0,19})$/.test(chainId) || BigInt(chainId) > 0xffff_ffff_ffff_ffffn) {
      throw new EnvironmentError(`${PREFIX}CHAIN_ID is a decimal chain id (at most 2^64 - 1)`);
    }
    if (genesisHash === undefined || !/^[0-9a-f]{64}$/.test(genesisHash)) {
      throw new EnvironmentError(`${PREFIX}GENESIS_HASH is 64 lowercase hex digits`);
    }
  } else {
    chainId = RECORDED.chainId;
    genesisHash = RECORDED.genesisHash;
  }

  let phrase;
  const phraseFile = get("PHRASE_FILE");
  if (get("PHRASE") !== undefined) {
    phrase = phraseWords(get("PHRASE"));
  } else if (phraseFile !== undefined) {
    const path = isAbsolute(phraseFile) ? phraseFile : join(root, phraseFile);
    if (!existsSync(path)) {
      throw new EnvironmentError(`${PREFIX}PHRASE_FILE ${phraseFile} does not exist`);
    }
    phrase = phraseWords(readFileSync(path, "utf8"));
  } else {
    throw new EnvironmentError(`the fixture phrase is not set: name a file in ${PREFIX}PHRASE_FILE`);
  }

  const endpoint = get("ENDPOINT") === undefined ? undefined : url(get("ENDPOINT"), "ENDPOINT");
  const token = get("ENDPOINT_TOKEN");
  if (token !== undefined && endpoint === undefined) {
    throw new EnvironmentError(`${PREFIX}ENDPOINT_TOKEN is set without ${PREFIX}ENDPOINT`);
  }
  const funders = {
    node: integer(get("FUNDER_NODE"), "FUNDER_NODE", { max: 2, fallback: 1 }),
    chromium: integer(get("FUNDER_CHROMIUM"), "FUNDER_CHROMIUM", { max: 2, fallback: 2 }),
    rust: integer(get("FUNDER_RUST"), "FUNDER_RUST", { max: 2, fallback: 0 }),
  };
  if (new Set(Object.values(funders)).size !== 3) {
    throw new EnvironmentError("the three runs use three different funding accounts, so their nonces never meet");
  }
  const validators = {
    node: integer(get("VALIDATOR_NODE"), "VALIDATOR_NODE", { max: 52, fallback: 0 }),
    chromium: integer(get("VALIDATOR_CHROMIUM"), "VALIDATOR_CHROMIUM", { max: 52, fallback: 1 }),
  };
  if (validators.node === validators.chromium) {
    throw new EnvironmentError("the Node and Chromium runs declare terms from different validators");
  }
  const artifacts = get("ARTIFACTS");
  return Object.freeze({
    mode,
    live,
    relay,
    otherRelays,
    indexer,
    chainId,
    genesisHash,
    phrase,
    phraseFile: phraseFile ?? "(given as a variable)",
    funders,
    validators,
    endpoint,
    endpointToken: token,
    rounds,
    roundsException: get("ROUNDS_EXCEPTION"),
    slotSeconds,
    indexerWaitMs: indexerWaitMs(slotSeconds),
    slotsPerRound,
    maxHeight,
    boundHeight,
    runId: source[`${PREFIX}RUN_ID`] === "" ? undefined : source[`${PREFIX}RUN_ID`],
    txTimeoutMs: integer(get("TX_TIMEOUT_SECONDS"), "TX_TIMEOUT_SECONDS", { min: 10, max: 3600, fallback: 120 }) * 1000,
    pollMs: integer(get("POLL_MS"), "POLL_MS", { min: 500, max: 60000, fallback: 2500 }),
    rustDir: get("RUST_DIR") === undefined ? join(root, "..", "sdk-rust") : resolve(root, get("RUST_DIR")),
    goDir: get("GO_DIR") === undefined ? undefined : resolve(root, get("GO_DIR")),
    artifacts: artifacts === undefined ? undefined : isAbsolute(artifacts) ? artifacts : join(root, artifacts),
    allowList: get("ALLOW_LIST") ?? join(root, "test", "e2e", "allow-list.json"),
    strict: get("STRICT") === "1",
  });
}

/** The settings a runner reads from the process: the file named by ICEROOT_E2E_ENV_FILE, then the variables. */
export function settingsFromProcess(env = process.env, options = {}) {
  const file = env[`${PREFIX}ENV_FILE`];
  return settingsFrom(env, file === undefined || file === "" ? {} : readEnvironmentFile(file), options);
}

/** The lines the run prints about its environment: nothing secret. */
export function describe(settings) {
  const lines = [
    `mode            ${settings.mode}${settings.live ? "" : " (recorded answers, no chain is contacted)"}`,
    `relay           ${settings.relay ?? "(not used)"}${settings.otherRelays.length > 0 ? `, and ${settings.otherRelays.length} more: ${settings.otherRelays.join(", ")}` : ""}`,
    `indexer         ${settings.indexer ?? "(not used)"}`,
    `chain id        ${settings.chainId}`,
    `genesis hash    ${settings.genesisHash}`,
    `fixture phrase  ${settings.phraseFile} (24 words, the development genesis)`,
    `funding         node ${settings.funders.node}, chromium ${settings.funders.chromium}, rust ${settings.funders.rust} (address index of account 0)`,
    `validators      node ${settings.validators.node}, chromium ${settings.validators.chromium}`,
    `endpoint        ${settings.endpoint === undefined ? "(not set: the endpoint leg of case 16 is NOT RUN)" : `${settings.endpoint}, token ${settings.endpointToken === undefined ? "not set" : "set"}`}`,
    `bound           ${settings.rounds} rounds of ${settings.slotsPerRound} slots of ${settings.slotSeconds} s, last height ${settings.maxHeight} of ${settings.boundHeight}${settings.roundsException ? ` (exception: ${settings.roundsException})` : ""}`,
    `waits           a transaction waits at most ${settings.txTimeoutMs / 1000} s, polls every ${settings.pollMs} ms; a step waits at most ${settings.indexerWaitMs / 1000} s (${INDEXER_WAIT_BLOCKS} block times) for the indexer to reach a block`,
    `native Rust     ${settings.rustDir}`,
    `Go              ${settings.goDir ?? "(GO_DIR not set: the Go leg of case 14 is NOT RUN)"}`,
    `artifacts       ${settings.artifacts ?? "(not set)"}`,
    `allow-list      ${settings.strict ? "ignored (strict)" : settings.allowList}`,
  ];
  return lines;
}
