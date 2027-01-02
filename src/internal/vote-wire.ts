// The vote library's constants and the JSON its functions read and write, shared by the
// WebAssembly entry and the Tauri plugin's entry: 64- and 128-bit integers travel as decimal
// strings and become `bigint`.

import { InvalidArgument } from "../errors.js";
import { InvalidSnapshot } from "../vote-errors.js";
import type {
  Candidate,
  Finding,
  Mode,
  Pick,
  Reason,
  Selection,
  Shortfall,
  ValidatorRecord,
  VoteRules,
  VoteSnapshot,
} from "../vote.js";
import { jsonText } from "./json-text.js";

/** Every mode, Diversity (the recommended default) first. */
export const MODES: readonly Mode[] = Object.freeze(["diversity", "reliability", "maximum-rewards", "support-newcomers"]);

/** Each mode's name as wallets show it. */
export const MODE_NAMES: Readonly<Record<Mode, string>> = Object.freeze({
  diversity: "Diversity",
  reliability: "Reliability",
  "maximum-rewards": "Maximum Rewards",
  "support-newcomers": "Support Newcomers",
});

/** The version of the selection rules, which every selection records. */
export const LIBRARY_VERSION = "iceroot-vote/1";
/** The fewest picks of a selection. */
export const MIN_PICKS = 20;
/** The most picks of a selection, as many as a vote can name. */
export const MAX_PICKS = 53;
/** The default number of picks: 500 basis points each. */
export const DEFAULT_PICKS = 20;

/** IceRoot's vote rules and today's devnet's, as `VoteRules.ICEROOT` and `VoteRules.SOLAR_COMPATIBLE`. */
export const RULE_PRESETS = Object.freeze({
  /** IceRoot from its genesis: 20 to 53 entries of at most 500 basis points each, 1,280 bytes, lowercase names, no vote from a validator's account. */
  ICEROOT: Object.freeze({
    minEntries: 20,
    maxEntries: 53,
    maxEntryBasisPoints: 500,
    maxBytes: 1280,
    names: "lowercase-letters",
    validatorsMayVote: false,
  }) as VoteRules,

  /** Today's devnet formats: 1 to 53 entries, any share, 1,024 bytes, the devnet's names, and validators may vote. */
  SOLAR_COMPATIBLE: Object.freeze({
    minEntries: 1,
    maxEntries: 53,
    maxEntryBasisPoints: 10_000,
    maxBytes: 1024,
    names: "solar-compatible",
    validatorsMayVote: true,
  }) as VoteRules,
});

/** A JSON object as the module writes it. */
export type Wire = Record<string, unknown>;

/** JSON text of `value`, `bigint`s as decimal strings, as the module reads it. */
export function toWire(value: unknown): string {
  try {
    return jsonText(value);
  } catch (error) {
    if (error instanceof InvalidArgument) {
      throw error;
    }
    throw new InvalidArgument(`the value cannot be passed to the vote library: ${String(error)}`);
  }
}

export function big(value: unknown, what: string): bigint {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new InvalidArgument(`${what} is not a decimal integer`);
  }
  return BigInt(value);
}

export function optionalBig(value: unknown, what: string): bigint | null {
  return value === null || value === undefined ? null : big(value, what);
}

export function records(value: unknown, what: string): Wire[] {
  if (!Array.isArray(value)) {
    throw new InvalidArgument(`${what} is not a list`);
  }
  return value as Wire[];
}

export function decode<T>(text: string, what: string, convert: (wire: Wire) => T): T {
  let wire: unknown;
  try {
    wire = JSON.parse(text);
  } catch {
    throw new InvalidArgument(`the text is not ${what} in JSON`);
  }
  if (typeof wire !== "object" || wire === null) {
    throw new InvalidArgument(`the text is not ${what} in JSON`);
  }
  return convert(wire as Wire);
}

/**
 * A record's production counts, which travel as JSON numbers: a count a JavaScript number cannot
 * hold exactly would reach the library changed when the snapshot goes back to it, so it is
 * refused with `InvalidSnapshot` (reason `inconsistent`, field `production`).
 */
function checkProduction(record: Wire): void {
  const production = record["production"] as Wire | null | undefined;
  if (production === null || production === undefined) {
    return;
  }
  for (const count of [production["forged"], production["assigned"]]) {
    if (typeof count === "number" && !Number.isSafeInteger(count)) {
      throw new InvalidSnapshot("a production count is larger than 2^53 - 1", {
        reason: "inconsistent",
        name: record["name"],
        field: "production",
      });
    }
  }
}

export function snapshotFromWire(wire: Wire): VoteSnapshot {
  return {
    ...(wire as unknown as VoteSnapshot),
    height: big(wire["height"], "height"),
    records: records(wire["records"], "records").map((record) => {
      checkProduction(record);
      const payouts = record["payouts"] as Wire | null | undefined;
      return {
        ...(record as unknown as ValidatorRecord),
        registeredHeight: optionalBig(record["registeredHeight"], "registeredHeight"),
        voteWeight: big(record["voteWeight"], "voteWeight"),
        payouts:
          payouts === null || payouts === undefined
            ? null
            : { ...(payouts as unknown as { intervals: number }), perUnitWeight: big(payouts["perUnitWeight"], "perUnitWeight") },
      };
    }),
  };
}

/** A reason or shortfall, its 64- and 128-bit values as `bigint`. */
export function reasonFromWire<T extends { readonly kind: string }>(wire: Wire): T {
  switch (wire["kind"]) {
    case "drawn":
      return { ...wire, weight: big(wire["weight"], "weight"), totalWeight: big(wire["totalWeight"], "totalWeight") } as unknown as T;
    case "measured-payouts":
      return { ...wire, perUnitWeight: big(wire["perUnitWeight"], "perUnitWeight") } as unknown as T;
    case "registered-days":
    case "registered-too-recently":
      return { ...wire, days: optionalBig(wire["days"], "days") } as unknown as T;
    default:
      return wire as unknown as T;
  }
}

export function reasons(value: unknown): Reason[] {
  return records(value, "reasons").map((reason) => reasonFromWire<Reason>(reason));
}

export function shortfalls(value: unknown): Shortfall[] {
  return records(value, "shortfalls").map((shortfall) => reasonFromWire<Shortfall>(shortfall));
}

export function selectionFromWire(wire: Wire): Selection {
  const entries: Pick[] = records(wire["entries"], "entries").map((pick) => ({
    ...(pick as unknown as Pick),
    reasons: reasons(pick["reasons"]),
  }));
  return {
    ...(wire as unknown as Selection),
    snapshotHeight: big(wire["snapshotHeight"], "snapshotHeight"),
    entries,
    // The entries come in the protocol's canonical order, so their names and shares are the vote.
    vote: entries.map(({ validator, basisPoints }) => ({ validator, basisPoints })),
  };
}

export function candidateFromWire(wire: Wire): Candidate {
  return {
    ...(wire as unknown as Candidate),
    weight: big(wire["weight"], "weight"),
    reasons: reasons(wire["reasons"]),
    shortfalls: shortfalls(wire["shortfalls"]),
  };
}

export function findingFromWire(wire: Wire): Finding {
  return { ...(wire as unknown as Finding), reasons: reasons(wire["reasons"]), shortfalls: shortfalls(wire["shortfalls"]) };
}

/** The request of `select` in the module's JSON. */
export function selectWire(request: { mode: Mode; account: string; rules: VoteRules; count?: number; draw?: number }, defaultCount: number): string {
  return toWire({
    mode: request.mode,
    account: request.account,
    count: request.count ?? defaultCount,
    draw: request.draw ?? 0,
    rules: request.rules,
  });
}

// Kept for the declarations of the types above.
export type { Candidate, Finding, Pick, Reason, Selection, Shortfall, ValidatorRecord, VoteSnapshot };
