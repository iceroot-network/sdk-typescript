# The end-to-end run

`make e2e` runs the SDK against a devnet of the IceRoot chain's own formats: sixteen cases, in Node and in Chromium from this repository and in native Rust from [sdk-rust](https://github.com/iceroot-network/sdk-rust), and one verdict over all of them. It is the test that the builders, the node API client and the indexer client do what the chain does, with real accounts and real blocks. Without a chain there is a dry run, which runs what needs no chain and says plainly what it did not run.

## Running it

<!-- sample: plain -->
```sh
npm install && npm run build && npm run build:legacy && npm run build:legacy:test   # the packages the runs load
cp test/e2e/e2e.env.template build/e2e.env        # fill in the devnet's addresses, chain id and genesis hash
make e2e-plan E2E_ENV=build/e2e.env        # print what a run would do, run nothing
make e2e E2E_ENV=build/e2e.env             # the live run
make e2e-dry                               # the dry run: recorded answers, no chain
```

The live target refuses to start without an environment, prints what it will run, starts the Node and Chromium runs together (each funded by its own account of the development genesis), then the native Rust run, which also reads the signed messages the two TypeScript runs left, then the Go sign-in tests when a Go checkout is named, and judges the results. It exits 0 only when no case failed and nothing was left out without an excuse. `E2E_STRICT=1` ignores every excuse: that is the run to quote. The target is always a live run: a `MODE=dry` in the environment file does not turn it into a dry run, and `STRICT=1` with `MODE=dry` is refused.

Where the checkouts are: the native part needs sdk-rust (`SDK_RUST_DIR`, default `../sdk-rust`), whose `make e2e` calls this target in turn (`SDK_TYPESCRIPT_DIR`). Chromium needs Playwright's browser (`npx playwright install chromium`) and a machine that can run it. The Go leg needs `ICEROOT_E2E_GO_DIR` and a Go toolchain; `ICEROOT_E2E_CARGO` and `ICEROOT_E2E_GO` name the commands if they need a prefix. `E2E_RUNNERS` (default `node,chromium,rust,go`) names the runners to start; one left out has its cells NOT RUN, which the verdict does not excuse. The runs load the packages as built: `npm run build`, `npm run build:legacy` and `npm run build:legacy:test`, which the target checks for before it starts.

## The environment

Make the devnet with `heartwood devnet init --donation-validators 51,52` (and your other options). Without it the milestones' donations go to `genesis-1` and `genesis-2`, the accounts that fund the Node and Chromium runs: each block then changes their balances, and case 3 fails.

One file and/or variables; a variable set in the process wins over the file. `make e2e-env` lists every name.

| Name (`ICEROOT_E2E_...`) | Meaning |
|---|---|
| `RELAY`, `INDEXER` | The node API and the indexer, each with its API base path (live) |
| `OTHER_RELAYS` | Comma-separated URLs of the devnet's other relays; case 1 holds each to the same chain (the gate run names them all; without them that step is NOT RUN) |
| `CHAIN_ID`, `GENESIS_HASH` | The chain the run is held to (live); the dry run uses the recorded chain |
| `PHRASE_FILE` or `PHRASE` | The fixture recovery phrase of the development genesis (24 words) |
| `FUNDER_NODE`, `FUNDER_CHROMIUM`, `FUNDER_RUST` | The address index of the account that funds each run (defaults 1, 2, 0: three different accounts, so their nonces never meet) |
| `VALIDATOR_NODE`, `VALIDATOR_CHROMIUM` | The fixture validator each TypeScript run declares terms from (defaults 0 and 1) |
| `ENDPOINT`, `ENDPOINT_TOKEN` | The app-wiring endpoint, and its bearer token (a secret: a file that holds it must not be readable by others) |
| `ROUNDS`, `ROUNDS_EXCEPTION`, `SLOT_SECONDS`, `SLOTS_PER_ROUND`, `MAX_HEIGHT` | The bound of the short run |
| `TX_TIMEOUT_SECONDS`, `POLL_MS` | How long a transaction may wait for its block, and the pause between polls |
| `RUST_DIR`, `GO_DIR` | The sdk-rust and sdk-go checkouts |
| `RUN_ID` | Set by the run itself (a new one each time) and stamped on every result; it is not read from a file |
| `ARTIFACTS`, `ALLOW_LIST`, `STRICT`, `MODE` | Where results go (the Makefile names a directory), the list of excuses, strict, and `live` or `dry` |

The indexer takes each block a moment after the node does, so a step that reads from the indexer something the node has just included waits for it: at most two block times of the run (`SLOT_SECONDS`, 8 s by default, so 16 s), asking the indexer again once a second. The bound is on the whole wait: an answer that arrives after it has run out fails the step as well, however long the client took to give it. The search step of case 12 waits for the node's tip as well as for the blocks of the transactions sent, so an indexer that has stalled behind the node fails it. The bound is derived in one place (`indexerWaitMs` in `test/e2e/environment.mjs`) and the run prints it. When it runs out, the step fails and says which case and step asked and what the indexer had indexed; it is never a pass and no allow-list entry excuses it.

The bound: a test chain runs 2 rounds of 53 blocks of 8 seconds, about 14 minutes. The run refuses a larger `ROUNDS` unless `ROUNDS_EXCEPTION` names why, and never more than 5; `SLOTS_PER_ROUND` is 53 and another value needs the same exception; `MAX_HEIGHT` can lower the bound (to stop a run early) but never raise it, and the verdict judges the tips against the bound of the rounds (107 for two). A step that finds the chain at its last height does not run, and says `bound`.

## The sixteen cases

The validator's own builders (`shareDeclare`, `validatorRegister`, `validatorUpdate`, `validatorResign`) are in the Node build of the package only, and the Chromium run uses the browser's build, which has none ([Validators are for the desktop](id.md#validators-are-for-the-desktop)). The steps that need them are not part of the Chromium run: cases 6, 8 and 9 run in Node, and in case 7 the steps that send the validator's terms do.

Each case is a list of steps. A step is PASS, FAIL, or NOT RUN with a reason: `chain` (the dry run has none), `dependency` (an earlier step it needs did not pass), `bound` (the chain reached its last height), `not set` (a setting is missing) or `no result` (a runner produced nothing). A case is PASS when all its steps are, FAIL when one failed, NOT RUN otherwise. Nothing counts a step as passed that did not run.

| # | Case | Runs in | Needs a chain |
|---|---|---|---|
| 1 | Connect with `idDevnet`: both services held to the chain, every relay of the devnet held to it, a relay of another chain refused | Node, Chromium, Rust | the pin steps (the recorded answers cover the refusal without one) |
| 2 | Import the funded accounts by the fixture phrase, equal to the seed fixture | Node, Chromium, Rust | the balance step |
| 3 | A new 24-word account funded by an SDK-built transfer; the fee equals the floor; balances and nonces move exactly | Node, Chromium, Rust | the funding |
| 4 | One recipient with a memo, 256 recipients, a fee at the floor accepted and one unit below refused (`fee_too_low`) | Node, Chromium | the sending |
| 5 | Names: register, resolve, authorize, claim into a fresh account, a stale authorization | Node, Chromium | the sending |
| 6 | `SHARE_DECLARE` from a validator account | Node | the sending |
| 7 | A declaration memo from a validator account, read back from the indexer's declarations and by `voteSnapshotFromIndexer` from the pages of `/validator/snapshot` (the declared operator, host and country in the vote library's snapshot) | Node, Chromium (the memo step only; the steps that send the validator's terms are Node's) | the sending and the indexer |
| 8 | Register a validator with consensus and node keys and their proofs | Node | the sending |
| 9 | Replace the node key and the consensus key of that validator | Node | the sending |
| 10 | A 2-of-3 multisig: register, pay with two member keys, one signature refused | Node, Chromium | the sending |
| 11 | A vote of 20 validators at 500 basis points; a validator's own vote refused | Node, Chromium | the sending |
| 12 | The earlier transactions are in the indexer's search; the event stream resumes from its cursor with no gap | Node, Chromium | the indexer |
| 13 | Build in one WebAssembly instance, sign in a second that has no transport (a worker with no network in Chromium), submit from the first | Node, Chromium | the submission |
| 14 | Sign-in version 2: accepted on the checked path, refused on the plain path; the signatures verify natively; the Go suite | Node, Chromium, Rust, Go | none |
| 15 | The legacy proof package still produces the stored Solar proofs (its own Node, Chromium and native tests) | Node, Chromium, Rust | none |
| 16 | The same scenario in Node and Chromium, a reduced one in Rust, the artifacts read natively, the bound kept, and the connection repeated through the endpoint | Node (the endpoint), Rust, and the whole run | the bound and the endpoint |

Cases 13 to 15 and the offline half of the others run in the dry run. The rule tests in them use plain values (a name, a count), and the refusals they expect are the refusals of well-formed input: a fee one unit below the floor, a payment with one valid signature of a 2-of-3 account, a validator that votes, a sign-in message for another origin. Nothing in the run alters a byte of a signature, proof or message.

## Results

Under `E2E_ARTIFACTS` (by default `build/e2e/<UTC time>`):

| File | Holds |
|---|---|
| `results-node.json`, `results-chromium.json`, `results-rust.json`, `results-go.json` | The steps of each runner, with status, reason, detail and time |
| `typescript-node.json`, `typescript-chromium.json` | The sign-in message and the message signature each TypeScript run made, for the native run to verify |
| `RUN-ID` | The id of this run |
| `SUMMARY.md`, `summary.json` | The verdict: one cell for each case and runner, the totals, the excuses used |
| `run.log` | When each job started and ended, and with what status |

Every result and every artifact carries the run's id, and the verdict reads nothing that does not carry it: a results file another run left, or one without an id, is `no result` for its runner. A run therefore refuses an artifacts directory that already holds `results-*.json`, `typescript-*.json`, `summary.*`, `run.log` or `RUN-ID` ("choose a new directory"). `node test/e2e/summary.mjs` over a finished directory reads the id from `RUN-ID`.

A cell is NOT RUN-and-excused only when `test/e2e/allow-list.json` names it with a reason (and a step, to excuse that step alone). The list ships with entries for the Go leg of case 14 when no Go checkout is named, the endpoint step of case 16 when no endpoint is set, and the further-relays step of case 1 when no other relay is named. A dry run is never a result of the gate, and its summary says so.

## Browsers and the services

The node API and the indexer of a devnet you run send no CORS headers (the public devnet's HTTPS edge does, but the run is held to one behaviour), so a page cannot fetch them from another origin. The Chromium run therefore serves its page from a small server of its own (`test/e2e/server.mjs`) that forwards `/relay` (and `/relay1`, `/relay2`, ... for the other relays), `/indexer` and `/endpoint` to the services, streams the event stream through, and adds the endpoint's token itself; the page never sees it. A request body is read whole and sent on with a Content-Length (never chunked), up to a bound per service (16,384 bytes for the endpoint, the bound of its stand-in; 4,194,304 bytes, the node API's request bound, for the others); a larger body is answered with HTTP 413 by the server itself, naming the service and the bound, and is not passed on. The signing worker is served with no network access at all. The server hands out only `/dist/`, `/test/e2e/`, `/test/vectors/id/` and `/test/fixtures/v2/` (never `/build/`, where an environment file with a token sits, and never a dot file). The worker's own probe of the network is refused by its policy; the browser may log that refusal as a console error, and the run counts that one message, from that worker, as the probe working, not as an error of the page.

### The page's console

Case 1 has a step, "the page raised no error", that fails on any console error or uncaught exception of the page, with one exception that is a table (`EXPECTED_CONSOLE_ERRORS` in `test/e2e/console-check.mjs`). Chromium logs every non-2xx answer of a fetch on the console, and the node answers a submission it refuses entirely with HTTP 422. Three steps submit a transaction that must be refused, and the table lists each: the HTTP status and the whole console text, the path the request went to, the case and the exact step that expects it, how many times that step may produce it (once), and why. The page prints a marker when each step starts, and a console message belongs to the step of the last marker before it. A listed error counts as expected only in its own case and step, and only that many times; anything else, including the same line in another step, before any step, or a second one in the step, fails the check and is named with its case and step. The table is checked against `cases.js` by a test: a refusal added to a case without an entry, or an entry whose step was renamed, fails it.

## The checks of the harness

`test/node/e2e-harness.test.mjs` (part of `npm run test:node`) tests the harness without a chain: the environment and its refusals, the verdict and its excuses, the server and its forwarding, the Makefile, and a dry run of the Node scenario. `test/node/e2e-model.test.mjs` runs the live steps of cases 1 to 4, 6, 7, 11, 12 and 13 against a model of the node API and the indexer (`test/e2e/model-chain.mjs`, a process-local stand-in with the rules of a transfer, a name registration, a declaration and a vote, and an event stream): it finds mistakes in the harness before a run against a devnet, and says nothing about what a chain does. The model's indexer can lag behind the node, which tests the wait for it: an indexer that catches up within the bound passes, one that never does, or that has stalled behind the node, fails the steps that need it and names them. `test/node/e2e-checks.test.mjs` tests the wait for the indexer on its own and the check of the page's console with plain console messages: an error that is not listed fails, a listed one in another case or step fails, a listed one in its own case and step passes. The steps the model does not serve (a name claim, validator keys, a multisig account) are not asserted there. The chain steps have run against recorded answers and the model only; the first live run is their test.

## Recorded history in case 12

Both Node and Chromium replay the [Core history responses](https://github.com/iceroot-network/heartwood-core/tree/f41393038ce1aaa5bf06aeed356a1814aa1f1cc0/vectors/sealed-v1) in the dry and live runs. The step uses local transports for the unconfigured relay, a sealed block, a lookup and a mixed indexer page. The live steps use a separate devnet. Sealing is not active on any network.

The copy under `test/fixtures/v2/sealed-v1` includes the original Core README and checksum manifest. Its source links and refresh commands refer to the Core repository. The Node tests verify the manifest and every listed file.
