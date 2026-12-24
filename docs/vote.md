# Vote selection

A vote names validators with a share of the account's vote weight each: on IceRoot at least 20 validators at no more than 500 basis points each, on today's devnet 1 to 53 entries. Few holders want to pick 20 validators by hand, so wallets offer to fill a vote in one of four modes, show why each validator was picked, and let the holder review and sign it. `@iceroot-network/sdk/vote` is that selection, computed by the SDK's Rust core: the same functions, results and error codes as the Rust crate `iceroot_sdk::vote`.

Every function is a pure function of its arguments: no I/O, no clock, no floating point. Anyone with the same snapshot, account, mode, number of picks, vote rules, draw number and library version (`iceroot-vote/1`) gets the same selection. The library never recasts a vote: it reports picks that no longer meet their criteria, and any new selection is the holder's to review and sign.

## The modes

| Mode | Id | Picks from | Weight in the draw |
|---|---|---|---|
| Diversity (recommended) | `diversity` | The seated validators and the next 10 by rank, not resigned, no jailing or equivocation in the last 30 days, at least 95 % of assigned slots forged | Spread over rank bands first and declared operators, hosting providers and regions second; declarations can at most double a weight |
| Reliability | `reliability` | At least 7 days seated in the 30-day window, a production record with at least 95 % of assigned slots forged, no jailing or equivocation in the window | Missing 1 % of slots halves the weight |
| Maximum Rewards | `maximum-rewards` | Seated, with payouts measured by an indexer (never declared rates), no jailing or equivocation in the window; at most two picks per declared operator | The square of the payout as a share of the best payer's |
| Support Newcomers | `support-newcomers` | The last 10 seats and the 20 ranks below the cutoff, registered for 7 days, complete declarations, no penalty ever; at most two picks per declared operator | Higher nearer the cutoff |
| Manual | | The holder's own choice | `split` and `validateVote` only |

When a mode has fewer eligible validators than the picks asked for, the rest comes from Diversity's pool, and the selection says so. Every mode also excludes validators that have resigned or whose node the relay reports offline (`voteOffline: true`). Draws are seeded per account, so holders who choose the same mode do not all vote for the same validators.

## A snapshot of the validators

For a live selection, call `await indexer.voteSnapshot(relay)` with a checked [indexer and relay](id.md) on the same chain. Pass the returned text to `VoteSnapshot.deserialize`. `voteSnapshot` reads the relay's current round roster (`/round/validators`) and full validator list (`/validator/list`) at the same block as the indexer's `/validator/snapshot` pages, checking that the tip did not move between reads. When the relay reports `vote_offline` on `/validator/list`, `voteSnapshot` copies it onto each record as `voteOffline`; a relay that does not send `vote_offline` leaves `voteOffline` out. At a tip that ends its round on a by-height network, the relay already reports the next round's roster (`first_height` one above the tip and zero blocks produced), and `voteSnapshot` accepts it. Each validator keeps its vote rank even when a higher-ranked entrant is waiting or an incumbent holds a seat without a rank. If the read fails, show seat status as unavailable and retry the entire read before recommending validators.

The lower-level `voteSnapshotFromIndexer(pages)` accepts a complete set of checked pages and uses their seat flags directly, without calling the relay (so records have no `voteOffline`). Use it only with roster-based snapshots when you do not need relay liveness checks. Older indexers report the rank cutoff. The relay check corrects current membership and live offline status only. Historical seat time and payouts still come from the indexer.

<!-- sample: verified 0.1.0 -->
```ts
import { VoteSnapshot } from "@iceroot-network/sdk/vote";

const snapshot = VoteSnapshot.deserialize(snapshotText);
snapshot.source;              // "indexer"
snapshot.records.length;      // every registered validator
```

- **Its size.** A snapshot holds at most 10,000 validators. `VoteSnapshot.validate`, and every function that takes a snapshot, refuses a larger one with `InvalidSnapshot` (`too-many-records`), and so for an inconsistent record.
- **Storing it.** `VoteSnapshot.serialize` and `VoteSnapshot.deserialize` turn a snapshot into JSON text and back, for a worker or a store; `VoteSnapshot.validate` checks one.

## Selecting

<!-- sample: verified 0.1.0 -->
```ts
import { VoteRules, select } from "@iceroot-network/sdk/vote";

const chosen = select(snapshot, {
  mode: "diversity",
  account: address,             // part of the seed
  rules: VoteRules.ICEROOT,     // the vote rules of the chain; never write them by hand
  count: 20,                    // optional: 20 to 53, 20 by default (500 basis points each on IceRoot)
  draw: 0,                      // optional: one more for each "Draw again"
});

chosen.entries;                 // the picks in the protocol's order: validator, basisPoints, source, step, reasons
chosen.vote;                    // the vote to sign: { validator, basisPoints }[]
chosen.topUpNotice;             // a sentence when picks came from Diversity, else null
chosen.sizeNotice;              // a sentence when fewer picks than asked for fit the vote's byte limit, else null
```

`VoteRules.ICEROOT` is the rule set of the IceRoot chain: 20 to 53 entries of at most 500 basis points each, 1,280 bytes, lowercase names and no vote from a validator's account. `VoteRules.SOLAR_COMPATIBLE` is the library's rule set for the names and limits of the earlier, classical devnet, kept for snapshots in that form.

### The review screen

Each pick carries its reasons: the criteria it meets, its groups and its chance at the step it was drawn. Each reason has a `kind`, its values and `text`, a plain English sentence for the screen. Names a validator declared (operator, hosting provider) appear in quotes, since they are the validator's statements, written as Rust writes a string literal: control, invisible and direction characters, every space but the ASCII space, quotes and backslashes are escaped (`\u{202e}`, `\n`, `\"`), and so is every space of a run of two or more ASCII spaces (`\u{20}`), so no name can rearrange its sentence or set text apart with blank space. Show each sentence on one line, or wrap it with the continuation indented.

<!-- sample: verified 0.1.0 -->
```ts
for (const pick of selection.entries) {
  const lines = pick.reasons.map((reason) => reason.text);
  // "Drawn at step 3 from the Diversity pool of 58 candidates, with a chance of 2.46 %", ...
  const drawn = pick.reasons.find((reason) => reason.kind === "drawn");
  void [pick.validator, pick.basisPoints, lines, drawn];
}
```

Heights, days since registration, vote weights, payouts and draw weights are `bigint`; every other value is a `number`. Offer "Draw again" by selecting again with `draw` one higher. 
### Signing the vote

The selection's vote is an ordinary vote: pass `selection.vote` to the vote builder of `IdBuilder` ([the ID page](id.md)), show the draft's summary, and sign what the holder reviewed. A node refuses a vote that names a validator which has not resigned and whose node it has not seen running in the last rounds. Every registered validator stays in the indexer's snapshot (so `voterOf` still recognizes its account as a validator that may not vote), while the relay reports offline validators with `vote_offline: true` on `/validator` and `/validator/list`. `indexer.voteSnapshot(relay)` carries that flag into `record.voteOffline` (leaving it out when an older relay does not send it), and every selection mode excludes validators with `voteOffline: true`, reporting them with the `offline` shortfall (resignation takes precedence when a validator is also resigned).

## Checking a vote later

Validators resign, get jailed or stop producing. Keep the selection, and later check it against a newer snapshot. `check` never changes anything: it tells the holder which picks no longer meet their criteria, and the wallet may offer a new selection for the holder to review and sign.

<!-- sample: verified 0.1.0 -->
```ts
import { Selection, VoteSnapshot, check } from "@iceroot-network/sdk/vote";

const saved = Selection.serialize(selection);    // store it with the account's settings

const findings = check(Selection.deserialize(saved), VoteSnapshot.deserialize(newerSnapshotText));
for (const finding of findings.filter((each) => !each.stillMeets)) {
  showRefusal(`${finding.validator}: ${finding.why}`);   // for example "Validator resigned for good"
}
```

A pick from the mode is judged by the mode, a top-up by Diversity. A validator the holder put in by hand (`source: "holder"`) is judged by whether it is still in the snapshot, has not resigned, and is not marked `voteOffline: true` (`offline` shortfall). A pick missing from the newer snapshot is reported as "No longer among the validators a vote can name": it is no longer registered, or a node would refuse a vote naming it now.

## Manual voting

<!-- sample: verified 0.1.0 -->
```ts
import { VoteRules, split, validateVote, voterOf } from "@iceroot-network/sdk/vote";

const entries = split(["genesis_1", "genesis_2", "genesis_3"]);   // 3334, 3333 and 3333 basis points
const problems = validateVote(entries, VoteRules.ICEROOT, voterOf(snapshot, address));
for (const problem of problems) {
  showRefusal(problem.text);   // problem.reason: "too-few-entries", "share-too-large", "name", ...
}
```

`split` shares 10,000 basis points as evenly as whole basis points allow, the remainder one each to the first validators, in the protocol's order. `validateVote` lists every problem in a fixed order (the voter, the count, each entry, the total, the size), and an empty list is a valid vote.

## Errors

The vote library's errors are `IceRootError`s with these codes; their classes are exported by `@iceroot-network/sdk/vote`.

| Code | When | `details` |
|---|---|---|
| `InvalidPickCount` | `count` outside 20 to 53, or below the rules' fewest entries | `count`, `minimum`, `maximum` |
| `ValidatorCannotVote` | The account belongs to a validator that has not resigned for good | |
| `InvalidSnapshot` | A snapshot the library cannot use; `error.reason` says why | `reason` (`window`, `no-seats`, `no-block-time`, `name`, `duplicate-name`, `duplicate-address`, `inconsistent` with `name` and `field`, `too-many-records` with `count` and `maximum`) |
| `NotEnoughValidators` | The mode's pool and Diversity's together are too small | `requested`, `available` |
| `DoesNotFit` | Fewer than the minimum picks fit the rules' limits on entries and bytes | `fits`, `minimum`, `maxEntries`, `maxBytes` |
| `BreaksRules` | The rules do not fit the snapshot's names or shares, for example IceRoot's rules against today's devnet names; `error.problems` lists them | `problems` |
| `InvalidVote` | `split` of more than 10,000 validators | `reason`, `count`, `maximum` |

## In a classic script

The classic-script build carries the library as the namespace `vote` of its global: `IceRootSdk.vote.select(snapshot, request)`, `IceRootSdk.vote.VoteRules.ICEROOT` and so on.
