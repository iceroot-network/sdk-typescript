// Checks the client of the IceRoot indexer (`@iceroot-network/sdk/id`) against the recorded answers
// of the node API in test/fixtures/v2, in any JavaScript context. A classic script with no imports,
// like id-checks.js: it defines one global, IceRootIndexerChecks, whose run(ctx) resolves to a report
// instead of throwing:
//
//   ctx.id     the package's id entry point (already initialised with initId())
//   ctx.files  the text of every file of test/fixtures/v2 by name
//
// What it covers (no transport, no network: bytes in, values out):
//   - the pinning: an indexer is held to the profile's chain by its configuration and its status
//     before any route can be prepared; one of another chain id, genesis hash or ceremony is
//     refused before any fact of it is kept; a halted or mismatched state is not used;
//     `reaches` and `lag` speak of the status held;
//   - every one of the 14 routes: the request is the POST of the specification's body, and the
//     recorded answer comes back field for field;
//   - the event stream: every recorded event typed, the same outputs whatever the cutting
//     (whole, one byte at a time, other sizes, every two-chunk split of the first frames), a stream
//     resumed in the middle of a frame with no gap and no duplicate, the stream's own errors as
//     values;
//   - the declaration memo (parse, build, read back), the facts about a name, the vote snapshot of
//     the indexer's pages;
//   - the error classes and their codes.
// Only recorded, well-formed answers and frames are used. A refusal is shown by another recorded
// answer (an indexer of another chain), by a stream read at a position the client did not hold, or
// by a plain argument; a value edited in memory is a plain word or number and says so.

(function () {
  "use strict";

  var GENESIS = "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb";
  var ALICE = "tice1wehryftvx7hd6wgmx846x6u562f4gq6lzeupy0uxvnasz0rnkujqg27fry";
  var EXAMPLEVAL = "tice17x0z0jclrp5znws7xhsf032pxxqg00r8dgqamx6jnex38kgd4p3q4tq3v5";
  var VOTER = "tice1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sfws6vj";
  var EPOCH = "0123456789abcdef";
  var OTHER_EPOCH = "fedcba9876543210";
  var STREAM_HEAD = [["Content-Type", "text/event-stream"]];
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

    function fresh() {
      return new id.IdIndexerSession(profile, "iceroot-devnet");
    }
    function read(session, configuration, status) {
      session.acceptConfiguration(answer(configuration));
      session.acceptStatus(answer(status));
    }
    function checked() {
      var session = fresh();
      read(session, "network-configuration.answer.json", "indexer-status.answer.json");
      session.accept();
      return session;
    }

    // ---- the pinning ----------------------------------------------------------------------

    (function pinning() {
      var session = fresh();
      equal("unchecked", session.checked, false);
      equal("unchecked pin", session.pin, undefined);
      equal("configuration target", session.configuration().request.target, "/network/configuration");
      equal("status target", session.status().request.target, "/indexer/status");
      equal("status request", session.status().request.method, "POST");
      equal("status body", JSON.parse(session.status().request.body), { network_identifier: NET });
      ["searchTransactions", "validatorSnapshot", "block"].forEach(function (operation) {
        var error = refusal("unchecked " + operation, function () {
          session.prepare(operation, {});
        });
        if (error) equal("unchecked " + operation + " code", error.code, "RelayNotChecked");
      });
      var noStream = refusal("unchecked stream", function () {
        session.eventStream();
      });
      if (noStream) equal("unchecked stream code", noStream.code, "RelayNotChecked");
      var noReach = refusal("unchecked reaches", function () {
        session.reaches(1);
      });
      if (noReach) equal("unchecked reaches code", noReach.code, "RelayNotChecked");
      var notBoth = refusal("accept with nothing read", function () {
        session.accept();
      });
      if (notBoth) equal("accept with nothing read code", notBoth.code, "RelayNotChecked");
      count("pinning");

      // Both answers read: accepted, with the pin, and the answers come back as the node wrote them.
      var configuration = session.acceptConfiguration(answer("network-configuration.answer.json"));
      equal("configuration answer", configuration, json("network-configuration.answer.json"));
      var oneOfTwo = refusal("accept with one answer", function () {
        session.accept();
      });
      if (oneOfTwo) equal("accept with one answer code", oneOfTwo.code, "RelayNotChecked");
      var status = session.acceptStatus(answer("indexer-status.answer.json"));
      equal("status answer", status, json("indexer-status.answer.json"));
      equal("not accepted before accept", session.checked, false);
      var pin = session.accept();
      equal("pin", pin, { chainId: "27668", genesisHash: GENESIS, network: "iceroot-devnet", hrp: "tice" });
      equal("pin getter", session.pin, pin);
      equal("checked", session.checked, true);
      equal("accept again", session.accept(), pin);
      count("pinning");

      // An indexer of another chain: refused before any fact of it is kept.
      [
        ["indexer-status.other-chain-id.answer.json", "chain-id"],
        ["indexer-status.other-genesis.answer.json", "genesis-hash"],
      ].forEach(function (entry) {
        var other = fresh();
        var error = refusal(entry[0], function () {
          other.acceptStatus(answer(entry[0]));
        });
        if (error) {
          equal(entry[0] + " code", error.code, "WrongChain");
          equal(entry[0] + " problem", error.details.problem, entry[1]);
          truthy(entry[0] + " class", error instanceof id.WrongChain);
        }
        var still = refusal(entry[0] + " kept", function () {
          other.accept();
        });
        if (still) equal(entry[0] + " kept code", still.code, "RelayNotChecked");
        count("pinning");
      });
      [
        ["network-configuration.other-chain-id.answer.json", "chain-id"],
        ["network-configuration.other-genesis.answer.json", "genesis-hash"],
        ["network-configuration.other-network.answer.json", "network"],
      ].forEach(function (entry) {
        var other = fresh();
        var error = refusal(entry[0], function () {
          other.acceptConfiguration(answer(entry[0]));
        });
        if (error) {
          equal(entry[0] + " code", error.code, "WrongChain");
          equal(entry[0] + " problem", error.details.problem, entry[1]);
        }
        equal(entry[0] + " unchecked", other.checked, false);
        count("pinning");
      });

      // The status and the configuration must name one ceremony.
      var mixed = fresh();
      read(mixed, "network-configuration.answer.json", "indexer-status.other-ceremony.answer.json");
      var ceremony = refusal("other ceremony", function () {
        mixed.accept();
      });
      if (ceremony) {
        equal("other ceremony code", ceremony.code, "WrongChain");
        equal("other ceremony problem", ceremony.details.problem, "ceremony-id");
      }
      equal("other ceremony unchecked", mixed.checked, false);
      count("pinning");

      // A state the indexer cannot be used in.
      [
        ["indexer-status.chain-mismatch.answer.json", "relay-of-other-chain"],
        ["indexer-status.halted.answer.json", "halted"],
      ].forEach(function (entry) {
        var other = fresh();
        read(other, "network-configuration.answer.json", entry[0]);
        var error = refusal(entry[0], function () {
          other.accept();
        });
        if (error) {
          equal(entry[0] + " code", error.code, "Indexer");
          equal(entry[0] + " problem", error.details.problem, entry[1]);
          truthy(entry[0] + " class", error instanceof id.IndexerUnusable);
        }
        equal(entry[0] + " unchecked", other.checked, false);
        count("pinning");
      });
      var catching = fresh();
      read(catching, "network-configuration.answer.json", "indexer-status.catching-up.answer.json");
      catching.accept();
      equal("catching up is usable", catching.checked, true);

      // A checked indexer that later answers as another chain, ceremony or state.
      var later = checked();
      var again = refusal("later other genesis", function () {
        later.acceptStatus(answer("indexer-status.other-genesis.answer.json"));
      });
      if (again) equal("later other genesis code", again.code, "WrongChain");
      var laterCeremony = refusal("later other ceremony", function () {
        later.acceptConfiguration(answer("network-configuration.other-ceremony.answer.json"));
      });
      if (laterCeremony) {
        equal("later other ceremony code", laterCeremony.code, "WrongChain");
        equal("later other ceremony problem", laterCeremony.details.problem, "ceremony-id");
      }
      later.acceptStatus(answer("indexer-status.halted.answer.json"));
      var haltedLater = refusal("later halted accept", function () {
        later.accept();
      });
      if (haltedLater) equal("later halted accept problem", haltedLater.details.problem, "halted");
      var haltedReach = refusal("later halted reaches", function () {
        later.reaches(1);
      });
      if (haltedReach) equal("later halted reaches problem", haltedReach.details.problem, "halted");
      // The calls it can prepare stay available: the state is the host's to read.
      truthy("prepare after halt", later.prepare("searchBlocks", {}).request.target === "/search/blocks");
      count("pinning", 5);

      // reaches and lag speak of the latest status.
      var reach = checked();
      reach.reaches(1);
      reach.reaches(2n);
      reach.reaches("2");
      equal("lag following", reach.lag(), 0n);
      var behind = refusal("behind", function () {
        reach.reaches(3);
      });
      if (behind) {
        equal("behind code", behind.code, "Indexer");
        equal("behind details", behind.details, { problem: "behind", needed: "3", indexed: "2" });
        truthy("behind class", behind instanceof id.IndexerUnusable);
      }
      reach.acceptStatus(answer("indexer-status.catching-up.answer.json"));
      reach.reaches(1);
      equal("lag catching up", reach.lag(), 4n);
      var past = refusal("catching up past", function () {
        reach.reaches(2);
      });
      if (past) equal("catching up past code", past.code, "Indexer");
      var badHeight = refusal("negative height", function () {
        reach.reaches(-1);
      });
      if (badHeight) equal("negative height code", badHeight.code, "InvalidArgument");
      count("reaches", 6);
    })();

    // ---- the routes -----------------------------------------------------------------------

    var session = checked();
    var routes = [
      {
        operation: "searchTransactions",
        args: { account: ALICE, type: "GENESIS_ISSUE", page: { offset: 0, limit: 10 } },
        target: "/search/transactions",
        body: Object.assign(json("indexer-search-transactions.example.request.json"), { offset: 0 }),
        answer: "indexer-search-transactions.answer.json",
      },
      { operation: "eventsBlocks", args: {}, target: "/events/blocks", body: { network_identifier: NET }, answer: "indexer-events-blocks.answer.json" },
      {
        operation: "searchBlocks",
        args: {
          validator: { address: EXAMPLEVAL },
          minBlock: 1,
          maxBlock: 2,
          minTimeMs: 1767225600000,
          maxTimeMs: "1767225608000",
          page: { offset: 0, limit: 10 },
        },
        target: "/search/blocks",
        body: {
          network_identifier: NET,
          validator_identifier: { address: EXAMPLEVAL },
          min_block: 1,
          max_block: 2,
          min_time_ms: 1767225600000,
          max_time_ms: 1767225608000,
          offset: 0,
          limit: 10,
        },
        answer: "indexer-search-blocks.answer.json",
      },
      {
        operation: "searchMissedSlots",
        args: { validator: { name: "exampleval" }, minBlock: 2 },
        target: "/search/missed-slots",
        body: { network_identifier: NET, validator_identifier: { name: "exampleval" }, min_block: 2, offset: 0, limit: 100 },
        answer: "indexer-search-missed-slots.answer.json",
      },
      {
        operation: "searchVotes",
        args: { voter: VOTER, validator: { name: "exampleval" }, minBlock: 5000, page: { offset: 0, limit: 20 } },
        target: "/search/votes",
        body: {
          network_identifier: NET,
          voter: VOTER,
          validator_identifier: { name: "exampleval" },
          min_block: 5000,
          offset: 0,
          limit: 20,
        },
        answer: "indexer-search-votes.answer.json",
      },
      {
        operation: "accountReceived",
        args: { address: ALICE, page: { offset: 0, limit: 10 } },
        target: "/account/received",
        body: { network_identifier: NET, account_identifier: { address: ALICE }, offset: 0, limit: 10 },
        answer: "indexer-account-received.answer.json",
      },
      {
        operation: "accountKeys",
        args: { address: ALICE },
        target: "/account/keys",
        body: { network_identifier: NET, account_identifier: { address: ALICE } },
        answer: "indexer-account-keys.answer.json",
      },
      {
        operation: "validatorRounds",
        args: { validator: { name: "exampleval" }, minRound: 1, maxRound: 2, page: { offset: 0, limit: 10 } },
        target: "/validator/rounds",
        body: {
          network_identifier: NET,
          validator_identifier: { name: "exampleval" },
          min_round: 1,
          max_round: 2,
          offset: 0,
          limit: 10,
        },
        answer: "indexer-validator-rounds.answer.json",
      },
      {
        operation: "validatorTerms",
        args: { validator: { name: "exampleval" } },
        target: "/validator/terms",
        body: { network_identifier: NET, validator_identifier: { name: "exampleval" }, offset: 0, limit: 100 },
        answer: "indexer-validator-terms.answer.json",
      },
      // The specification's example request and its corrected example answer.
      {
        operation: "validatorSharing",
        args: { validator: { name: "exampleval" }, voter: VOTER, windowDays: 30, page: { offset: 0, limit: 10 } },
        target: "/validator/sharing",
        body: Object.assign(json("indexer-validator-sharing.example.request.json"), { offset: 0 }),
        answer: "indexer-validator-sharing.answer.json",
      },
      {
        operation: "validatorDeclarations",
        args: { validator: { name: "exampleval" } },
        target: "/validator/declarations",
        body: { network_identifier: NET, validator_identifier: { name: "exampleval" }, offset: 0, limit: 100 },
        answer: "indexer-validator-declarations.answer.json",
      },
      {
        operation: "validatorFunding",
        args: { validator: { name: "exampleval" } },
        target: "/validator/funding",
        body: { network_identifier: NET, validator_identifier: { name: "exampleval" } },
        answer: "indexer-validator-funding.answer.json",
      },
      {
        operation: "validatorReliability",
        args: { validator: { name: "exampleval" }, block: {} },
        target: "/validator/reliability",
        body: { network_identifier: NET, validator_identifier: { name: "exampleval" }, block_identifier: {} },
        answer: "indexer-validator-reliability.answer.json",
      },
      {
        operation: "validatorSnapshot",
        args: { page: { offset: 0, limit: 100 } },
        target: "/validator/snapshot",
        body: { network_identifier: NET, offset: 0, limit: 100 },
        answer: "indexer-validator-snapshot.answer.json",
      },
    ];
    routes.forEach(function (route) {
      var call = session.prepare(route.operation, route.args);
      equal(route.operation + " method", call.request.method, "POST");
      equal(route.operation + " target", call.request.target, route.target);
      equal(route.operation + " body", JSON.parse(call.request.body), route.body);
      equal(route.operation + " headers", call.request.headers, [
        ["Accept", "application/json"],
        ["Content-Type", "application/json"],
      ]);
      equal(route.operation + " answer", call.decode(answer(route.answer)), json(route.answer));
      count("routes");
    });

    // The corrected sharing example is one consistent answer, with the voter line it was asked for.
    (function sharing() {
      var line = { expected: "119700000000000000", credited: "100000000000000000", shortfall: "19700000000000000" };
      var read = session
        .prepare("validatorSharing", { validator: { name: "exampleval" }, voter: VOTER, windowDays: 30, page: { offset: 0, limit: 10 } })
        .decode(answer("indexer-validator-sharing.answer.json"));
      equal("sharing interval voter line", read.intervals[0].voter, line);
      equal("sharing summary voter line", read.summary.voter, line);
      equal("sharing ratio", read.summary.ratio_ppm, 318984);
      // The same request without a voter asks for no voter line: the answer to it is another one.
      var without = session.prepare("validatorSharing", { validator: { name: "exampleval" }, windowDays: 30, page: { offset: 0, limit: 10 } });
      truthy("no voter in the body", JSON.parse(without.request.body).voter === undefined);
      var error = refusal("sharing answer to another request", function () {
        without.decode(answer("indexer-validator-sharing.answer.json"));
      });
      if (error) equal("sharing answer to another request code", error.code, "BadResponse");
      // The corrected declarations example is stamped at its block and lists the current entry.
      var declarations = session
        .prepare("validatorDeclarations", { validator: { name: "exampleval" } })
        .decode(answer("indexer-validator-declarations.answer.json"));
      equal("declarations stamp", declarations.block_identifier.index, 100);
      equal("declarations total", declarations.total_count, 1);
      equal("declarations list", declarations.declarations.length, 1);
      equal("declarations current is listed", declarations.declarations[0], declarations.current);
      count("corrected examples", 2);
    })();

    // The routes shared with the relay, built by the node's code; the relay's own are refused.
    (function shared() {
      equal("networkStatus target", session.prepare("networkStatus").request.target, "/network/status");
      equal("block target", session.prepare("block", { block: { index: 2 } }).request.target, "/block");
      // The signed indexer routes the two asset reads to the relay (not_supported, served_by relay).
      ["mempool", "submit", "accountDetails", "validatorList", "name", "assetList", "asset", "networkConfiguration"].forEach(function (operation) {
        var error = refusal("relay-only " + operation, function () {
          session.prepare(operation, operation === "name" ? { name: "exampleval" } : operation === "asset" ? { assetId: "ROOT" } : {});
        });
        if (error) equal("relay-only " + operation + " code", error.code, "InvalidArgument");
        count("relay-only operations refused");
      });
      var unknown = refusal("unknown operation", function () {
        session.prepare("noSuchOperation");
      });
      if (unknown) equal("unknown operation code", unknown.code, "InvalidArgument");
      var member = refusal("unknown member", function () {
        session.prepare("searchBlocks", { nothing: 1 });
      });
      if (member) equal("unknown member code", member.code, "InvalidArgument");
      // The errors of the indexer's table keep their codes.
      var behind = refusal("indexer_behind", function () {
        session.prepare("searchBlocks", {}).decode(answer("indexer-error-indexer-behind.answer.json", 503));
      });
      if (behind) {
        equal("indexer_behind class", behind instanceof id.NodeError, true);
        equal("indexer_behind retriable", behind.details.retriable, true);
      }
      var notSupported = refusal("not_supported", function () {
        session.prepare("searchBlocks", {}).decode(answer("indexer-error-not-supported.answer.json", 501));
      });
      if (notSupported) equal("not_supported servedBy", notSupported.details.servedBy, "relay");
      var missing = refusal("validator not found", function () {
        session.prepare("validatorFunding", { validator: { name: "nobody" } }).decode(answer("indexer-error-validator-not-found.answer.json", 404));
      });
      if (missing) equal("validator not found class", missing instanceof id.NodeError, true);
      count("route errors", 3);
    })();

    // next_page walks a paged answer to its end.
    (function paging() {
      var page = json("indexer-search-blocks.page.answer.json");
      var next = id.nextPage(page, { offset: 0, limit: 1 });
      truthy("a first page has a next one", next !== null);
      if (next) equal("next page offset", next.offset, page.next_offset);
      var end = id.nextPage(json("indexer-search-blocks.two.answer.json"), { offset: 0, limit: 100 });
      equal("the last page has none", end, null);
      var loop = refusal("a next page that does not move", function () {
        id.nextPage(page, { offset: page.next_offset, limit: 1 });
      });
      if (loop) equal("loop code", loop.code, "InvalidArgument");
      count("paging", 3);
    })();

    // ---- the event stream -----------------------------------------------------------------

    function recorded() {
      return text("indexer-events.stream.txt");
    }
    function frames(recording) {
      return recording.match(/[\s\S]*?\n\n/g) || [];
    }
    function frameId(block) {
      var found = /^id: (\d+)$/m.exec(block);
      return found ? Number(found[1]) : null;
    }
    function fromEvent(first) {
      var all = frames(recorded());
      var start = all.findIndex(function (block) {
        return frameId(block) === first;
      });
      return all.slice(start).join("");
    }
    function throughEvent(last) {
      var all = frames(recorded());
      var end = all.findIndex(function (block) {
        return frameId(block) === last;
      });
      return all.slice(0, end + 1).join("");
    }
    function hello(epoch, oldest, newest) {
      return "event: hello\ndata: " + JSON.stringify({ epoch: epoch, oldest_id: oldest, newest_id: newest }) + "\n\n";
    }
    function resetFrame(oldest, newest) {
      return "event: reset\ndata: " + JSON.stringify({ oldest_id: oldest, newest_id: newest }) + "\n\n";
    }
    function fresh10() {
      return hello(EPOCH, 0, 0) + recorded();
    }
    function open(stream) {
      stream.open({ status: 200, headers: STREAM_HEAD });
    }
    // Feeds `data` in chunks of `chunk` bytes (all at once when 0); stops at the first error.
    function feed(stream, data, chunk) {
      var bytes = encoder.encode(data);
      var outputs = [];
      var size = chunk === 0 ? bytes.length : chunk;
      for (var at = 0; at < bytes.length || at === 0; at += size) {
        var pushed = stream.push(bytes.subarray(at, at + size));
        outputs = outputs.concat(pushed.outputs);
        if (pushed.error !== null) {
          return { outputs: outputs, error: pushed.error };
        }
        if (bytes.length === 0) break;
      }
      return { outputs: outputs, error: null };
    }
    function events(outputs) {
      return outputs.filter(function (output) {
        return output.kind === "event";
      });
    }
    function ids(outputs) {
      return events(outputs)
        .filter(function (event) {
          return event.id !== null;
        })
        .map(function (event) {
          return event.id;
        });
    }
    function numbers(from, to) {
      var out = [];
      for (var n = from; n <= to; n++) out.push(String(n));
      return out;
    }

    (function stream() {
      // The request of a first connection, and of a resumed one.
      var first = session.eventStream();
      equal("first request", { method: first.request.method, path: first.request.path, query: first.request.query, target: first.request.target }, {
        method: "GET",
        path: "/events",
        query: [["epoch", ""]],
        target: "/events?epoch=",
      });
      equal("first headers", first.request.headers, [
        ["Accept", "text/event-stream"],
        ["Cache-Control", "no-cache"],
      ]);
      equal("first cursor", first.cursor, { lastId: null, epoch: null });
      var resumed = session.eventStream({ lastId: "5", epoch: EPOCH });
      equal("resumed target", resumed.request.target, "/events?after=5&epoch=" + EPOCH);
      truthy(
        "resumed header",
        resumed.request.headers.some(function (pair) {
          return pair[0] === "Last-Event-ID" && pair[1] === "5";
        }),
      );
      var badEpoch = refusal("a cursor with a short epoch", function () {
        session.eventStream({ lastId: "5", epoch: "0123" });
      });
      if (badEpoch) equal("a cursor with a short epoch code", badEpoch.code, "InvalidArgument");
      var epochAlone = refusal("a cursor with an epoch and no event id", function () {
        session.eventStream({ epoch: EPOCH });
      });
      if (epochAlone) equal("an epoch alone code", epochAlone.code, "InvalidArgument");
      count("stream requests", 4);

      // The head of the response must be an event stream.
      var plain = session.eventStream();
      var notStream = refusal("a 200 that is no event stream", function () {
        plain.open({ status: 200, headers: [["Content-Type", "application/json"]] });
      });
      if (notStream) equal("a 200 that is no event stream code", notStream.code, "BadResponse");
      var unread = feed(plain, fresh10(), 0);
      equal("not opened", unread.error && unread.error.details.problem, "not-opened");
      truthy("not opened is a value of the class", unread.error instanceof id.EventStreamError);
      var invalid = session.eventStream();
      var node = refusal("a refusal of the route", function () {
        invalid.open({ status: 400, body: encoder.encode(text("indexer-events.invalid-epoch.answer.json")) });
      });
      if (node) {
        equal("a refusal of the route code", node.code, "Node");
        equal("a refusal of the route field", node.details.field, "epoch");
      }
      var unavailable = session.eventStream();
      var wait = refusal("a 503 with a wait", function () {
        unavailable.open({
          status: 503,
          headers: [["Retry-After", "12"]],
          body: encoder.encode(text("indexer-events.unavailable.answer.json")),
        });
      });
      if (wait) equal("a 503 is retriable", wait.details.retriable, true);
      equal("the wait is advice", unavailable.reconnect().delayMs, 12000);
      var limited = session.eventStream();
      var rate = refusal("a 429", function () {
        limited.open({ status: 429, headers: [["Retry-After", "7"]] });
      });
      if (rate) {
        equal("a 429 code", rate.code, "RateLimited");
        equal("a 429 wait", rate.details.retryAfterSeconds, 7);
      }
      equal("a 429 advice", limited.reconnect().delayMs, 7000);
      count("stream heads", 4);

      // Every recorded event, typed, with its data unchanged.
      var whole = session.eventStream();
      open(whole);
      var result = feed(whole, fresh10(), 0);
      equal("the whole stream has no error", result.error, null);
      var listed = events(result.outputs).map(function (event) {
        return [event.id, event.name];
      });
      var expected = [[null, "hello"]];
      [
        "block.applied",
        "transaction.applied",
        "block.applied",
        "block.applied",
        "transaction.applied",
        "transaction.reverted",
        "block.reverted",
        "block.applied",
        "block.finalized",
        "peer.seen",
      ].forEach(function (name, index) {
        expected.push([String(index + 1), name]);
      });
      equal("event names", listed, expected);
      var all = events(result.outputs);
      equal("hello data", all[0].data, { epoch: EPOCH, oldest_id: 0, newest_id: 0 });
      equal("third block index", all[3].data.block_identifier.index, 2);
      equal("third block time", all[3].data.timestamp, 1767225608000);
      equal("transaction type", all[2].data.type_name, "GENESIS_ISSUE");
      equal("unknown event data is its text", all[10].data, '{"count":1}');
      equal(
        "keepalive count",
        result.outputs.filter(function (output) {
          return output.kind === "keepalive";
        }).length,
        1,
      );
      equal("cursor", whole.cursor, { lastId: "10", epoch: EPOCH });
      equal("cursor of the last output", result.outputs[result.outputs.length - 1].cursor, whole.cursor);
      equal("cursor of the hello", result.outputs[0].cursor.epoch, EPOCH);
      equal("cursor of event 3", all[3].cursor.lastId, all[3].id);
      var advice = whole.reconnect();
      equal("advice delay", advice.delayMs, 5000);
      equal("advice cursor", advice.cursor, whole.cursor);
      equal("advice target", advice.request.target, "/events?after=10&epoch=" + EPOCH);
      count("stream events", 11);

      // The same outputs whatever the cutting, down to one byte at a time.
      [1, 2, 3, 7, 17, 64, 1000].forEach(function (chunk) {
        var cut = session.eventStream();
        var got = feed(cut, fresh10(), chunk);
        equal("chunks of " + chunk + " (error)", got.error, null);
        equal("chunks of " + chunk + " (outputs)", got.outputs, result.outputs);
        equal("chunks of " + chunk + " (cursor)", cut.cursor, whole.cursor);
        count("cuttings");
      });
      // Two chunks, cut at every position of the first frames.
      var head = encoder.encode(fresh10()).subarray(0, 1500);
      var once = session.eventStream().push(head);
      var splits = 0;
      for (var at = 0; at <= head.length; at += 1) {
        var split = session.eventStream();
        var one = split.push(head.subarray(0, at));
        var two = split.push(head.subarray(at));
        if (one.error !== null || two.error !== null || show(one.outputs.concat(two.outputs)) !== show(once.outputs)) {
          failures.push("split at " + at + " differs");
        }
        splits += 1;
      }
      count("two-chunk splits", splits);

      // A dropped connection resumes with no gap and no duplicate.
      var every = events(result.outputs).filter(function (event) {
        return event.id !== null;
      });
      [0, 1, 3, 17].forEach(function (chunk) {
        var sent = hello(EPOCH, 0, 0) + throughEvent(5);
        var next = fromEvent(6);
        var cutAt = next.indexOf("data: ") + 10;
        var one = session.eventStream();
        var got = feed(one, sent + next.slice(0, cutAt), chunk);
        equal("drop " + chunk + " (error)", got.error, null);
        equal("drop " + chunk + " (cursor)", one.cursor.lastId, "5");
        var ended = one.end();
        equal("drop " + chunk + " (partial)", ended.partialDropped, true);
        equal("drop " + chunk + " (delay)", ended.reconnect.delayMs, 3000);
        equal("drop " + chunk + " (target)", ended.reconnect.request.target, "/events?after=5&epoch=" + EPOCH);
        truthy(
          "drop " + chunk + " (header)",
          ended.reconnect.request.headers.some(function (pair) {
            return pair[0] === "Last-Event-ID" && pair[1] === "5";
          }),
        );
        // The indexer sends what follows event 5: event 6 again in full.
        var two = session.eventStream(ended.reconnect.cursor);
        equal("drop " + chunk + " (resumed request)", two.request, ended.reconnect.request);
        var more = feed(two, hello(EPOCH, 1, 10) + next, chunk);
        equal("drop " + chunk + " (resumed error)", more.error, null);
        var joined = events(got.outputs.concat(more.outputs)).filter(function (event) {
          return event.id !== null;
        });
        equal("drop " + chunk + " (events)", joined, every);
        equal("drop " + chunk + " (ids)", ids(got.outputs.concat(more.outputs)), numbers(1, 10));
        equal("drop " + chunk + " (final cursor)", two.cursor.lastId, "10");
        equal("drop " + chunk + " (no partial)", two.end().partialDropped, false);
        count("resumptions");
      });

      // Another epoch: a reset, and the ids go on after its newest.
      var other = session.eventStream({ lastId: "10", epoch: EPOCH });
      var reset = feed(other, hello(OTHER_EPOCH, 1, 2) + resetFrame(1, 2) + fromEvent(3), 0);
      equal("reset error", reset.error, null);
      equal(
        "reset names",
        events(reset.outputs)
          .slice(0, 2)
          .map(function (event) {
            return event.name;
          }),
        ["hello", "reset"],
      );
      equal("reset ids", ids(reset.outputs), numbers(3, 10));
      equal("reset cursor", other.cursor, { lastId: "10", epoch: OTHER_EPOCH });
      count("resets");

      // The stream's own rules, as values; the position is kept.
      var gap = session.eventStream({ lastId: "1", epoch: EPOCH });
      var skipped = feed(gap, hello(EPOCH, 1, 10) + fromEvent(3), 0);
      equal("gap", skipped.error && skipped.error.details, { problem: "gap", expected: "2", got: "3" });
      truthy("gap is an EventStreamError", skipped.error instanceof id.EventStreamError);
      equal("gap code", skipped.error && skipped.error.code, "EventStream");
      equal("gap outputs", ids(skipped.outputs), []);
      equal("gap cursor", gap.cursor.lastId, "1");
      var again = gap.push(encoder.encode(": keepalive\n\n"));
      equal("a stopped stream says why again", again.error && again.error.details.problem, "gap");
      equal("a stopped stream gives no output", again.outputs, []);
      equal("error getter", gap.error && gap.error.details.problem, "gap");
      var gapAdvice = gap.reconnect();
      equal("gap advice target", gapAdvice.request.target, "/events?after=1&epoch=" + EPOCH);
      truthy("gap advice delay", gapAdvice.delayMs >= 3000);
      var duplicate = session.eventStream({ lastId: "3", epoch: EPOCH });
      var repeated = feed(duplicate, hello(EPOCH, 1, 10) + fromEvent(3), 1);
      equal("duplicate", repeated.error && repeated.error.details, { problem: "duplicate", expected: "4", got: "3" });
      equal("duplicate cursor", duplicate.cursor.lastId, "3");
      var noHello = session.eventStream();
      var skippedHello = feed(noHello, recorded(), 0);
      equal("hello missing", skippedHello.error && skippedHello.error.details.problem, "hello-missing");
      equal("hello missing delay", noHello.reconnect().delayMs, 3000);
      count("stream errors as values", 4);
    })();

    // ---- the declaration memo, the name facts, the vote snapshot --------------------------

    (function facts() {
      var memo = "iceroot:decl:v1 operator=Example%20Operator host=Example%20Hosting country=DE";
      var full = id.IdDeclaration.parse(memo);
      equal("declaration parse", full, { operator: "Example Operator", host: "Example Hosting", country: "DE", complete: true });
      equal("declaration build", id.IdDeclaration.build({ operator: "Example Operator", host: "Example Hosting", country: "DE" }), memo);
      var round = [
        { operator: "Example Operator", host: "Example Hosting", country: "DE" },
        { operator: "A&B / C" },
        { host: "node.example.org", country: "FR" },
        { operator: "Zoë été 日本" },
        { country: "DE" },
      ];
      round.forEach(function (declaration, index) {
        var written = id.IdDeclaration.build(declaration);
        var read = id.IdDeclaration.parse(written);
        equal("declaration " + index + " round trip", { operator: read.operator, host: read.host, country: read.country }, declaration);
        count("declaration round trips");
      });
      var partial = id.IdDeclaration.parse("iceroot:decl:v1 operator=Only");
      equal("a partial declaration", partial, { operator: "Only", complete: false });
      var broken = refusal("a memo that breaks the grammar", function () {
        id.IdDeclaration.parse("not a declaration");
      });
      if (broken) {
        equal("a broken memo code", broken.code, "InvalidDeclaration");
        truthy("a broken memo class", broken instanceof id.InvalidDeclaration);
        truthy("a broken memo names its problem", typeof broken.details.problem === "string");
      }
      var tooLong = refusal("a memo over 255 bytes", function () {
        id.IdDeclaration.build({ operator: "x".repeat(300) });
      });
      if (tooLong) equal("a memo over 255 bytes code", tooLong.code, "InvalidDeclaration");
      equal("escape", id.IdDeclaration.escape("a‮b\\c"), "a\\u{202E}b\\\\c");
      // The memo of a recorded transaction answer (its memo word edited in memory: plain text).
      var transaction = json("block-transaction.answer.json").transaction;
      equal("a transaction with no memo", id.IdDeclaration.fromTransaction(transaction), null);
      var withMemo = JSON.parse(JSON.stringify(transaction));
      withMemo.metadata.memo = memo;
      equal("a transaction with a memo", id.IdDeclaration.fromTransaction(withMemo), full);
      count("declarations", 7);

      // The facts about a name.
      var name = json("name.answer.json");
      var named = id.nameFacts(name);
      equal("name", named.name, "exampleval");
      equal("name as of", named.asOf.index, BigInt(name.block_identifier.index));
      equal("name age", named.ageBlocks, BigInt(name.block_identifier.index - name.name.registration_height));
      equal("name no seconds", named.ageSeconds, null);
      equal("name validator", named.validator, name.name.validator);
      var timed = id.nameFacts(name, 8);
      equal("name age seconds", timed.ageSeconds, named.ageBlocks * 8n);
      equal("name claimed", named.lastClaimHeight, name.name.last_claim_height === 0 ? null : BigInt(name.name.last_claim_height));
      count("name facts", 6);

      // The vote snapshot of the indexer's pages. The two pages are the recorded answer that holds
      // both validators cut at the validator boundary (plain list edits: no key or proof is touched).
      var snapshotAnswer = json("indexer-validator-snapshot.answer.json");
      var snapshot = id.voteSnapshotFromIndexer([snapshotAnswer]);
      truthy("the snapshot is text", typeof snapshot === "string");
      var parsed = JSON.parse(snapshot);
      equal("snapshot source", parsed.source, "indexer");
      equal("snapshot height", parsed.height, String(snapshotAnswer.block_identifier.index));
      equal("snapshot window", parsed.windowDays, 30);
      equal("snapshot seats", parsed.seats, snapshotAnswer.seats);
      equal("snapshot block time", parsed.blockTimeSeconds, snapshotAnswer.block_time_seconds);
      equal("snapshot record name", parsed.records[0].name, "exampleval");
      equal("snapshot record address", parsed.records[0].address, EXAMPLEVAL);
      equal("snapshot record weight", parsed.records[0].voteWeight, snapshotAnswer.validators[0].vote_weight);
      var both = json("indexer-validator-snapshot.two.answer.json");
      var first = JSON.parse(JSON.stringify(both));
      first.validators = first.validators.slice(0, 1);
      first.next_offset = 1;
      var second = JSON.parse(JSON.stringify(both));
      second.validators = second.validators.slice(1);
      var joined = id.voteSnapshotFromIndexer([first, second]);
      equal("two pages are the one answer's snapshot", joined, id.voteSnapshotFromIndexer([both]));
      equal("the resigned validator is kept", JSON.parse(joined).records[1].name, "zzval");
      var order = refusal("pages out of order", function () {
        id.voteSnapshotFromIndexer([second, first]);
      });
      if (order) {
        equal("pages out of order code", order.code, "SnapshotPages");
        equal("pages out of order problem", order.details.problem, "out-of-order");
        truthy("pages out of order class", order instanceof id.SnapshotPages);
      }
      var incomplete = refusal("pages that stop short", function () {
        id.voteSnapshotFromIndexer([json("indexer-validator-snapshot.page.answer.json")]);
      });
      if (incomplete) equal("incomplete details", incomplete.details, { problem: "incomplete", held: "1", total: "2" });
      var none = refusal("no pages", function () {
        id.voteSnapshotFromIndexer([]);
      });
      if (none) equal("no pages problem", none.details.problem, "no-pages");
      var later = JSON.parse(JSON.stringify(second));
      later.block_identifier.index = second.block_identifier.index + 1;
      var mixed = refusal("pages of two blocks", function () {
        id.voteSnapshotFromIndexer([first, later]);
      });
      if (mixed) equal("pages of two blocks problem", mixed.details.problem, "mixed-pages");
      count("vote snapshot", 12);
      ctx.snapshotText = joined;
    })();

    // ---- the error classes ----------------------------------------------------------------

    [
      ["IndexerUnusable", "Indexer"],
      ["InvalidDeclaration", "InvalidDeclaration"],
      ["SnapshotPages", "SnapshotPages"],
      ["EventStreamError", "EventStream"],
      ["WrongChain", "WrongChain"],
      ["NodeError", "Node"],
      ["RelayNotChecked", "RelayNotChecked"],
    ].forEach(function (entry) {
      var made = new id[entry[0]]("a message", { problem: "x" });
      equal(entry[0] + " code", made.code, entry[1]);
      truthy(entry[0] + " is an Error", made instanceof Error);
      equal(entry[0] + " details", made.details, { problem: "x" });
      count("error classes");
    });

    return { ok: failures.length === 0, failures: failures.slice(0, 20), failureCount: failures.length, tally: tally };
  }

  globalThis.IceRootIndexerChecks = { run: run };
})();
