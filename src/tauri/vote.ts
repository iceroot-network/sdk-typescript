/**
 * The vote selection library through the plugin, exported as `@iceroot-network/sdk/tauri/vote`:
 * the same functions as `@iceroot-network/sdk/vote`, computed by the same Rust library in the
 * plugin. Functions that compute return promises; the constants, and the snapshots' and
 * selections' text forms, need no call.
 *
 * @module
 */

import {
  DEFAULT_PICKS,
  RULE_PRESETS,
  candidateFromWire,
  decode,
  findingFromWire,
  selectionFromWire,
  selectWire,
  snapshotFromWire,
  toWire,
  type Wire,
} from "../internal/vote-wire.js";
import type {
  Candidate,
  CheckedSelection,
  Finding,
  Mode,
  Problem,
  SelectRequest,
  Selection as SelectionType,
  VoteEntry,
  Voter,
  VoteRules as VoteRulesType,
  VoteSnapshot as VoteSnapshotType,
} from "../vote.js";
import { invoke } from "./invoke.js";

export type { VoteEntry } from "../vote.js";
export * from "../vote-errors.js";
export { DEFAULT_PICKS, LIBRARY_VERSION, MAX_PICKS, MIN_PICKS, MODE_NAMES, MODES } from "../internal/vote-wire.js";
export type {
  Candidate,
  CheckedSelection,
  Dimension,
  Finding,
  Mode,
  NameRule,
  Pick,
  PickSource,
  Problem,
  ProblemDetails,
  Reason,
  SelectRequest,
  Shortfall,
  SnapshotSource,
  ValidatorRecord,
  ValidatorStatus,
  Voter,
} from "../vote.js";

/** A network's vote rules, as the node enforces them. */
export type VoteRules = VoteRulesType;
/** The input of every selection: validator data at one height. */
export type VoteSnapshot = VoteSnapshotType;
/** A selection: the picks of one draw, with everything needed to reproduce and explain it. */
export type Selection = SelectionType;

/** One of the vote library's functions in the plugin. */
function voteCall(operation: string, first: string, second = "", third = ""): Promise<string> {
  return invoke<string>("vote_call", { operation, first, second, third });
}

/** The vote rules of a network. */
export const VoteRules = Object.freeze({
  /** IceRoot from its genesis: 20 to 53 entries of at most 500 basis points each, 1,280 bytes, lowercase names, no vote from a validator's account. */
  ICEROOT: RULE_PRESETS.ICEROOT,

  /** Today's devnet formats: 1 to 53 entries, any share, 1,024 bytes, the devnet's names, and validators may vote. */
  SOLAR_COMPATIBLE: RULE_PRESETS.SOLAR_COMPATIBLE,
});

/** Snapshots of validator data. */
export const VoteSnapshot = Object.freeze({
  /** The window of windowed data, in days. */
  WINDOW_DAYS: 30,

  /** Checks a snapshot as every function of the library does before using it; rejects with `InvalidSnapshot`. */
  async validate(snapshot: VoteSnapshot): Promise<void> {
    await voteCall("validateSnapshot", toWire(snapshot));
  },

  /** The snapshot as JSON text, heights and weights as decimal strings. */
  serialize(snapshot: VoteSnapshot): string {
    return toWire(snapshot);
  },

  /** A snapshot from {@link VoteSnapshot.serialize}'s text. Throws `InvalidArgument` for text of another shape. */
  deserialize(text: string): VoteSnapshot {
    return decode(text, "a vote snapshot", snapshotFromWire);
  },
});

/** Whether the account `address` may vote as `snapshot` shows it. */
export async function voterOf(snapshot: VoteSnapshot, address: string): Promise<Voter> {
  return (await voteCall("voter", toWire(snapshot), address)) as Voter;
}

/**
 * A selection of `request.count` validators (20 by default) from `snapshot` in `request.mode`
 * (see the WebAssembly entry's `select`).
 */
export async function select(snapshot: VoteSnapshot, request: SelectRequest): Promise<Selection> {
  return selectionFromWire(JSON.parse(await voteCall("select", toWire(snapshot), selectWire(request, DEFAULT_PICKS))) as Wire);
}

/** Every validator of `snapshot` judged by `mode`, in name order. */
export async function evaluate(snapshot: VoteSnapshot, mode: Mode): Promise<Candidate[]> {
  return (JSON.parse(await voteCall("evaluate", toWire(snapshot), mode)) as Wire[]).map(candidateFromWire);
}

/** Each pick of an earlier selection checked against a newer snapshot, in the selection's order. Nothing is changed. */
export async function check(selection: CheckedSelection, snapshot: VoteSnapshot): Promise<Finding[]> {
  const wire = {
    mode: selection.mode,
    entries: selection.entries.map(({ validator, source, step }) => ({ validator, source, step })),
  };
  return (JSON.parse(await voteCall("check", toWire(wire), toWire(snapshot))) as Wire[]).map(findingFromWire);
}

/** What is wrong with a vote under `rules` for a `voter`, in a fixed order; empty for a valid vote. */
export async function validateVote(entries: readonly VoteEntry[], rules: VoteRules, voter: Voter = "ordinary"): Promise<Problem[]> {
  const wire = entries.map(({ validator, basisPoints }) => ({ validator, basisPoints }));
  return JSON.parse(await voteCall("validate", toWire(wire), toWire(rules), voter)) as Problem[];
}

/** 10,000 basis points shared among `validators` in whole basis points, in the protocol's canonical order. */
export async function split(validators: readonly string[]): Promise<VoteEntry[]> {
  return JSON.parse(await voteCall("split", toWire(validators))) as VoteEntry[];
}

/** Selections as text. */
export const Selection = Object.freeze({
  /** The selection as JSON text, for storing it until the next {@link check}. */
  serialize(selection: Selection): string {
    return toWire(selection);
  },

  /** A selection from {@link Selection.serialize}'s text. Throws `InvalidArgument` for text of another shape. */
  deserialize(text: string): Selection {
    return decode(text, "a selection", selectionFromWire);
  },
});
