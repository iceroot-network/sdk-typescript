// Checks the finality surface of the IceRoot chain's client (`@iceroot-network/sdk/id`) against the
// recorded and hand-written answers of the node API in test/fixtures/v2, in any JavaScript context. A
// classic script with no imports, like id-checks.js: it defines one global, IceRootFinalityChecks,
// whose run(ctx) resolves to a report instead of throwing:
//
//   ctx.id     the package's id entry point (already initialised with initId())
//   ctx.files  the text of every file of test/fixtures/v2 by name
//
// What it covers (no transport, no network: bytes in, values out):
//   - the five finality routes of a relay's session: the request is the POST of the specification's
//     body and every answer comes back member for member, in the node's own names;
//   - the members finality adds to the status, the block and the transaction: there on a network that
//     enforces finality, absent (never read as false) on one that does not;
//   - the answers of a network that does not enforce finality: the stamp and nothing else;
//   - the finality routes refused at the call by an indexer's session and by an unchecked relay;
//   - the wait for a transaction to be final, driven by raw responses as a host drives it: from the
//     pool through the indexer's search to a final block, from a known block, a network that does not
//     enforce finality, a block that is gone, a notice of the event stream, a rate limit that names a
//     wait, an error that ends the wait, and the refusals of what was not asked for.
// Only recorded and hand-written answers are used. A refusal is shown by another recorded answer (a
// relay of another chain) or by a plain argument; a value edited in memory is a plain number and says so.

(function () {
  "use strict";

  var GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
  var TIP = "a6e1edb0c522f458fa609ad9d1c8afbc3690da80b37ff91f383bbfbf6d48ccbe";
  var TX = "ab5de93e311dd1430b1c69616b8b693028ba985dcfaef649f9a8071256f3c378";
  var GENESIS_TX = "11d2fd5720628553308b0008d5b4b746246847f1e2426da7161a0a7887ef266c";
  var NET = { blockchain: "iceroot", network: "iceroot-devnet" };

  async function run(ctx) {
    var id = ctx.id;
    var files = ctx.files;
    var failures = [];
    var tally = {};
    var encoder = new TextEncoder();

    function count(name, by) {
      tally[name] = (tally[name] || 0) + (by === undefined ? 1 : by);
    }

    // JSON with the keys of every object in order and bigints as decimal strings.
    function show(value) {
      return JSON.stringify(value, function (_key, item) {
        if (typeof item === "bigint") {
          return item.toString();
        }
        if (item !== null && typeof item === "object" && !Array.isArray(item)) {
          var sorted = {};
          Object.keys(item)
            .sort()
            .forEach(function (key) {
              sorted[key] = item[key];
            });
          return sorted;
        }
        return item;
      });
    }

    function equal(label, actual, expected) {
      if (show(actual) !== show(expected)) {
        failures.push(label + ": " + show(actual) + " is not " + show(expected));
        return false;
      }
      return true;
    }

    function truthy(label, value) {
      if (!value) {
        failures.push(label + ": not true");
      }
      return Boolean(value);
    }

    function refusal(label, f) {
      try {
        f();
      } catch (error) {
        return error;
      }
      failures.push(label + ": expected a refusal");
      return undefined;
    }

    function text(name) {
      if (typeof files[name] !== "string") {
        throw new Error("fixture missing: " + name);
      }
      return files[name];
    }
    function json(name) {
      return JSON.parse(text(name));
    }
    function answer(name, status, headers) {
      return { status: status === undefined ? 200 : status, headers: headers || [], body: encoder.encode(text(name)) };
    }

    var profile = id.profiles.idDevnet({
      relays: ["http://127.0.0.1:4003/api"],
      chainId: "27668",
      genesisHash: GENESIS,
    });

    function relay() {
      var session = new id.IdSession(profile, "iceroot-devnet");
      session.acceptConfiguration(answer("network-configuration.answer.json"));
      return session;
    }

    function indexer() {
      var session = new id.IdIndexerSession(profile, "iceroot-devnet");
      session.acceptConfiguration(answer("network-configuration.answer.json"));
      session.acceptStatus(answer("indexer-status.answer.json"));
      session.accept();
      return session;
    }

    var tip = { index: 2, hash: TIP };
    var genesis = { index: 1, hash: GENESIS };

    // ---- the routes ----

    var session = relay();
    var routes = [
      ["finalityStatus", {}, "/finality/status", "request-common.json", ["finality-status.enforced.answer.json", "finality-status.shadow.answer.json", "finality-status.counters.answer.json"]],
      ["finalityStall", {}, "/finality/stall", "request-common.json", ["finality-stall.ok.answer.json", "finality-stall.stalled.answer.json", "finality-stall.paused.answer.json", "finality-stall.not-enforced.answer.json"]],
      ["finalityConfiguration", {}, "/finality/configuration", "request-common.json", ["finality-configuration.answer.json", "finality-configuration.not-enforced.answer.json"]],
      ["finalityValidator", { name: "exampleval" }, "/finality/validator", "finality-validator.request.json", ["finality-validator.answer.json", "finality-validator.jailed.answer.json", "finality-validator.not-enforced.answer.json"]],
      ["finalityElection", { page: { offset: 0, limit: 2 } }, "/finality/election", "finality-election.request.json", ["finality-election.answer.json", "finality-election.page.answer.json", "finality-election.unchecked.answer.json", "finality-election.not-enforced.answer.json"]],
    ];
    routes.forEach(function (route) {
      var call = session.prepare(route[0], route[1]);
      equal(route[0] + " method", call.request.method, "POST");
      equal(route[0] + " target", call.request.target, route[2]);
      equal(route[0] + " body", JSON.parse(call.request.body), json(route[3]));
      route[4].forEach(function (name) {
        equal(route[0] + " " + name, call.decode(answer(name)), json(name));
        count("answers");
      });
      count("routes");
    });

    // The statuses are typed by their mode and the stall by its level.
    var statusCall = session.prepare("finalityStatus");
    equal("mode of the enforced status", statusCall.decode(answer("finality-status.enforced.answer.json")).mode, "enforced");
    equal("mode of the shadow status", statusCall.decode(answer("finality-status.shadow.answer.json")).mode, "shadow");
    equal("counters of the shadow status", statusCall.decode(answer("finality-status.counters.answer.json")).counters !== null, true);
    var stallCall = session.prepare("finalityStall");
    ["ok", "stalled", "paused"].forEach(function (level) {
      var stall = stallCall.decode(answer("finality-stall." + level + ".answer.json"));
      equal("stall " + level, [stall.enforced, stall.level], [true, level]);
    });
    equal("jail of a validator", session.prepare("finalityValidator", { name: "exampleval" }).decode(answer("finality-validator.jailed.answer.json")).jailed !== null, true);
    count("typed views", 7);

    // A relay of another chain is refused by the stamp of every route.
    [
      ["finalityStatus", "finality-status.other-genesis.answer.json"],
      ["finalityStall", "finality-stall.other-genesis.answer.json"],
      ["finalityConfiguration", "finality-configuration.other-genesis.answer.json"],
    ].forEach(function (pair) {
      var error = refusal(pair[0] + " of another chain", function () {
        session.prepare(pair[0]).decode(answer(pair[1]));
      });
      truthy(pair[0] + " is WrongChain", error !== undefined && error.code === "WrongChain");
      count("other chains refused");
    });

    // The arguments are checked when the call is prepared.
    [
      ["finalityStatus", { page: {} }],
      ["finalityValidator", {}],
      ["finalityValidator", { name: "exampleval", address: "tice1x" }],
      ["finalityElection", { page: { offset: 0, limit: 0 } }],
      ["finalityElection", { page: { offset: 0, limit: 101 } }],
      ["finalityElection", { name: "x" }],
    ].forEach(function (pair) {
      var error = refusal(pair[0] + " " + show(pair[1]), function () {
        session.prepare(pair[0], pair[1]);
      });
      truthy(pair[0] + " " + show(pair[1]) + " is an invalid argument", error !== undefined && (error.code === "InvalidArgument" || error.code === "InvalidRequest"));
      count("arguments refused");
    });

    // ---- the members finality adds ----

    var status = session.prepare("networkStatus");
    equal("finalized_height of an enforcing network", status.decode(answer("network-status.enforced.answer.json")).metadata.finalized_height, 1);
    equal("finalized_height of another network", "finalized_height" in status.decode(answer("network-status.answer.json")).metadata, false);
    var block = session.prepare("block", { block: { index: 2 } });
    equal("a final block", block.decode(answer("block-two.enforced-final.answer.json")).block.metadata.finalized, true);
    equal("a block above the finalized height", block.decode(answer("block-two.enforced.answer.json")).block.metadata.finalized, false);
    equal("a block of another network", "finalized" in block.decode(answer("block-two.answer.json")).block.metadata, false);
    var transaction = session.prepare("blockTransaction", { block: tip, transaction: TX });
    equal("a final transaction", transaction.decode(answer("block-transaction.pending-final.answer.json")).transaction.metadata.finalized, true);
    equal("a transaction above the finalized height", transaction.decode(answer("block-transaction.pending.answer.json")).transaction.metadata.finalized, false);
    // The recorded answer of a network that does not enforce finality is that of its genesis transaction.
    var plain = session.prepare("blockTransaction", { block: genesis, transaction: GENESIS_TX });
    equal("a transaction of another network", "finalized" in plain.decode(answer("block-transaction.answer.json")).transaction.metadata, false);
    count("finality members", 8);

    // ---- the routes are the relay's ----

    var unchecked = new id.IdSession(profile, "iceroot-devnet");
    var held = indexer();
    ["finalityStatus", "finalityStall", "finalityValidator", "finalityElection", "finalityConfiguration"].forEach(function (operation) {
      var args = operation === "finalityValidator" ? { name: "exampleval" } : undefined;
      var error = refusal(operation + " on an unchecked relay", function () {
        unchecked.prepare(operation, args);
      });
      truthy(operation + " is RelayNotChecked", error !== undefined && error.code === "RelayNotChecked");
      error = refusal(operation + " on an indexer", function () {
        held.prepare(operation, args);
      });
      truthy(operation + " is not asked of the indexer", error !== undefined && error.code === "InvalidArgument");
      count("relay-only operations refused");
    });

    // ---- the wait ----

    var wait = id.IdFinalityWait.start(TX);
    equal("the wait starts at the pool", wait.next(), { next: "ask", want: "pool" });
    var request = wait.request(session);
    equal("pool request", [request.method, request.target], ["POST", "/mempool/transaction"]);
    equal("the pool holds it", wait.feed(answer("mempool-transaction.answer.json")), { next: "ask", want: "pool" });
    equal("the pool lets go of it", (wait.request(session), wait.feed(answer("error-transaction-not-found.answer.json", 404))), { next: "ask", want: "locate" });
    var refused = refusal("the relay is not asked where it is", function () {
      wait.request(session);
    });
    truthy("locate is not the relay's", refused !== undefined && refused.code === "InvalidArgument");
    var search = wait.requestLocate(held);
    equal("locate request", search.target, "/search/transactions");
    equal("locate body names the transaction", JSON.parse(search.body).transaction_identifier.hash, TX);
    var viewed = json("block-transaction.pending.answer.json");
    var found = {
      block_identifier: tip,
      timestamp: 1767225608000,
      transactions: [{ block_identifier: tip, transaction: viewed.transaction }],
      total_count: 1,
    };
    equal("the index finds it", wait.feed({ status: 200, headers: [], body: encoder.encode(JSON.stringify(found)) }), { next: "ask", want: "inBlock", block: tip });
    equal("progress names the block", wait.progress.block, tip);
    equal("not final yet", (wait.request(session), wait.feed(answer("block-transaction.pending.answer.json"))), { next: "ask", want: "status" });
    equal("height below the block", (wait.request(session), wait.feed(answer("network-status.enforced.answer.json"))), { next: "ask", want: "status" });
    equal("progress has the height", wait.progress.finalizedHeight, 1);
    equal("height at the block", (wait.request(session), wait.feed(answer("network-status.enforced-two.answer.json"))), { next: "ask", want: "inBlock", block: tip });
    equal("its own view says final", (wait.request(session), wait.feed(answer("block-transaction.pending-final.answer.json"))), { next: "final", block: tip });
    equal("final stays final", wait.next(), { next: "final", block: tip });
    count("wait steps", 12);

    // From a known block: final at the first reading.
    wait = id.IdFinalityWait.inBlock(GENESIS_TX, genesis);
    equal("starts in its block", wait.next(), { next: "ask", want: "inBlock", block: genesis });
    wait.request(session);
    equal("final at the first reading", wait.feed(answer("block-transaction.enforced.answer.json")), { next: "final", block: genesis });
    count("wait steps", 2);

    // A network that does not enforce finality ends the wait and is never read as "not final yet".
    wait = id.IdFinalityWait.inBlock(GENESIS_TX, genesis);
    wait.request(session);
    equal("a network without finality", wait.feed(answer("block-transaction.answer.json")), { next: "stop", reason: "notEnforced" });
    equal("it stays stopped", wait.next(), { next: "stop", reason: "notEnforced" });
    wait = id.IdFinalityWait.inBlock(TX, tip);
    wait.request(session);
    wait.feed(answer("block-transaction.pending.answer.json"));
    wait.request(session);
    equal("a status without the height", wait.feed(answer("network-status.answer.json")), { next: "stop", reason: "notEnforced" });
    count("wait stops", 3);

    // A block that is gone sends the wait back to the pool.
    wait = id.IdFinalityWait.inBlock(TX, tip);
    wait.request(session);
    wait.feed(answer("block-transaction.pending.answer.json"));
    wait.request(session);
    wait.feed(answer("network-status.enforced-two.answer.json"));
    wait.request(session);
    equal("the block is gone", wait.feed(answer("error-block-not-found.answer.json", 404)), { next: "ask", want: "pool" });
    equal("progress forgets the block", wait.progress.block, null);
    count("wait steps", 2);

    // A block.finalized notice of the event stream, and the stall shown apart.
    wait = id.IdFinalityWait.inBlock(TX, tip);
    wait.request(session);
    wait.feed(answer("block-transaction.pending.answer.json"));
    var notice = function (block) {
      return { network_identifier: NET, block_identifier: block };
    };
    equal("a notice below the block", wait.finalizedBlock(notice(genesis)), { next: "ask", want: "status" });
    equal("a notice at the block", wait.finalizedBlock(notice(tip)), { next: "ask", want: "inBlock", block: tip });
    equal("the height of the notice", wait.progress.finalizedHeight, 2);
    equal("no stall yet", wait.progress.stall, null);
    wait.stall(json("finality-stall.paused.answer.json"));
    equal("stall shown", [wait.progress.stall.enforced, wait.progress.stall.level], [true, "paused"]);
    equal("the stall ends nothing", wait.next(), { next: "ask", want: "inBlock", block: tip });
    wait.stall(json("finality-stall.not-enforced.answer.json"));
    equal("no stall on a network without finality", wait.progress.stall, { enforced: false });
    count("wait steps", 5);

    // A rate limit that names a wait hands it to the host and ends nothing.
    wait = id.IdFinalityWait.start(TX);
    wait.request(session);
    equal("a rate limit with a wait", wait.feed(answer("rate-limited.answer.json", 429)), { next: "ask", want: "pool", retryAfterSeconds: 60 });
    wait.request(session);
    equal("a rate limit with a header", wait.feed(answer("error-rate-limited-no-wait.answer.json", 429, [["Retry-After", "7"]])), { next: "ask", want: "pool", retryAfterSeconds: 7 });
    wait.request(session);
    equal("a rate limit with none", wait.feed(answer("error-rate-limited-no-wait.answer.json", 429)), { next: "ask", want: "pool" });
    ["error-node-syncing", "error-unavailable"].forEach(function (name) {
      wait.request(session);
      equal(name + " asks again", wait.feed(answer(name + ".answer.json", 503)), { next: "ask", want: "pool" });
    });
    count("wait steps", 5);

    // An error that repeating does not mend ends the wait with its code.
    wait = id.IdFinalityWait.start(TX);
    wait.request(session);
    var failed = wait.feed(answer("error-not-supported.answer.json", 501));
    equal("failed", [failed.next, failed.reason, failed.error.code], ["stop", "failed", "Node"]);
    equal("it stays failed", wait.next(), failed);
    refusal("a finished wait asks nothing", function () {
      wait.request(session);
    });
    count("wait stops");

    // What was not asked for.
    wait = id.IdFinalityWait.start(TX);
    var none = refusal("no request outstanding", function () {
      wait.feed(answer("mempool-transaction.answer.json"));
    });
    truthy("feed with nothing asked is InvalidArgument", none !== undefined && none.code === "InvalidArgument");
    [function () { id.IdFinalityWait.start("abc"); }, function () { id.IdFinalityWait.inBlock(TX, { index: 2 }); }, function () { wait.finalizedBlock({}); }, function () { wait.stall({}); }].forEach(function (f, at) {
      var error = refusal("refusal " + at, f);
      truthy("refusal " + at + " is InvalidArgument", error !== undefined && error.code === "InvalidArgument");
    });
    var strange = refusal("a request of an unchecked relay", function () {
      id.IdFinalityWait.start(TX).request(unchecked);
    });
    truthy("an unchecked relay cannot be asked", strange !== undefined && strange.code === "RelayNotChecked");
    count("refusals", 6);

    return { ok: failures.length === 0, failures: failures.slice(0, 20), failureCount: failures.length, tally: tally };
  }

  globalThis.IceRootFinalityChecks = { run: run };
})();
