// The cases of the end-to-end run, in any JavaScript context: Node, Chromium (a page and a worker).
//
// A classic script with no imports. It defines one global, IceRootE2e, whose run(ctx) resolves to a
// report instead of throwing. The report holds, for each case of the matrix (test/e2e/matrix.json),
// the steps that ran with their status:
//
//   PASS     the step ran and everything it checked held
//   FAIL     the step ran and something it checked did not hold (or it threw)
//   NOT RUN  the step did not run, and says why: "chain" (the dry run has no chain), "dependency"
//            (an earlier step it needs did not pass), "bound" (the chain reached the last height of
//            its short run), "not set" (a setting it needs is missing)
//
// A case is PASS when all its steps are, FAIL when one failed, NOT RUN otherwise. Nothing counts a
// step as passed that did not run.
//
// ctx:
//   runner     "node" or "chromium"
//   label      names this run's accounts and artifacts ("node", "web")
//   env        the settings (test/e2e/environment.mjs): live, relay, otherRelays, indexer, chainId, genesisHash,
//              phrase, funderIndex, validatorIndex, endpoint, endpointHeaders, pollMs, txTimeoutMs,
//              maxHeight
//   sdk, id    the package's root entry and its id entry
//   vote       the vote entry (VoteSnapshot), which reads the snapshot case 7 builds from the indexer
//   seeds      the text of the development seed fixture (devnet-seeds.json)
//   replayHistory  shared history checks against recorded relay and indexer responses
//   recorded   async (name) => text of a recorded answer of test/fixtures/v2 (the dry run's chain)
//   signer     async (request) => the answer of a second WebAssembly instance (case 13)
//   probe      optional async () => whether the second instance can reach the network (Chromium)
//   log        (line) => void
//   stepStarted  optional (number, name) => void, called as each step starts (the Chromium page prints a marker the
//              console check reads, test/e2e/console-check.mjs)
//   connect    optional connection options handed to every IdRelay and IdIndexer (a transport, a rate limit);
//              the harness's own tests use it to run the live steps against a model of the chain
//
// What each case needs from a chain is marked on its steps: a step with `chain: true` runs only
// when ctx.env.live is set. The chain steps are written against the specification's routes and
// have run against recorded answers only; the first live run is the test of them.

(function () {
  "use strict";

  var PASS = "PASS";
  var FAIL = "FAIL";
  var NOT_RUN = "NOT RUN";
  var ROOT = 1000000000000000000n;

  var TITLES = {
    1: "Connect with idDevnet: both services pinned to the chain, a relay of another chain refused",
    2: "Import a funded account by phrase from the development fixture",
    3: "Create a 24-word account and fund it with an SDK-built transfer",
    4: "Transfers: one recipient with a memo, 256 recipients, fee edges",
    5: "Names: register, resolve, authorize, claim, a stale authorization",
    6: "SHARE_DECLARE from a validator account",
    7: "A declaration memo sent from a validator account and read back from the indexer (declarations and the vote snapshot)",
    8: "Register a validator with consensus and node keys and their proofs",
    9: "Update the node key and the consensus key of that validator",
    10: "2-of-3 multisig: register, pay with two local keys, one signature refused",
    11: "A vote under the chain's rules",
    12: "History in the indexer and the event stream resumed without a gap",
    13: "Build in one WebAssembly instance, sign in a second with no transport, submit from the first",
    14: "Sign-in version 2: accepted on the checked path, refused on the plain path",
    15: "The legacy proof package still produces the stored Solar proofs",
    16: "The same scenario in Node and Chromium, a reduced one in Rust, and the endpoint",
  };

  /** Raised when the chain reached the last height of its short run. */
  function BoundReached(height, max) {
    this.name = "BoundReached";
    this.message = "the chain is at height " + height + ", the last height of the short run is " + max;
  }
  BoundReached.prototype = Object.create(Error.prototype);

  /** Raised by a chain step in the dry run, and by a step whose dependency did not pass. */
  function Skip(reason, detail) {
    this.name = "Skip";
    this.reason = reason;
    this.message = detail || reason;
  }
  Skip.prototype = Object.create(Error.prototype);

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function toHex(bytes) {
    return Array.prototype.map
      .call(bytes, function (byte) {
        return byte.toString(16).padStart(2, "0");
      })
      .join("");
  }

  function fromHex(text) {
    var out = new Uint8Array(text.length / 2);
    for (var i = 0; i < out.length; i += 1) {
      out[i] = parseInt(text.slice(2 * i, 2 * i + 2), 16);
    }
    return out;
  }

  async function sha256(text) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  }

  function same(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  function fail(message) {
    throw new Error(message);
  }

  function expect(condition, message) {
    if (!condition) {
      fail(message);
    }
  }

  function expectEqual(actual, wanted, what) {
    if (actual !== wanted) {
      fail(what + ": " + String(actual) + " is not " + String(wanted));
    }
  }

  /** The error's code and reason, for a report. */
  function describeError(error) {
    if (error && error.name === "BoundReached") {
      return error.message;
    }
    var code = error && error.code ? error.code + ": " : "";
    var details = error && error.details && error.details.reason ? " (" + error.details.reason + ")" : "";
    return code + (error && error.message ? error.message : String(error)) + details;
  }

  /** Runs `f` and returns the error it threw, or undefined. */
  async function refused(f) {
    try {
      await f();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  // ---- the wait for the indexer ----------------------------------------------------------------

  /** Whether `error` is the client's answer that the indexer has not yet indexed the height asked for. */
  function isBehind(error) {
    return Boolean(error) && error.code === "Indexer" && Boolean(error.details) && error.details.problem === "behind";
  }

  /**
   * The wait every step uses when it needs the indexer to have reached a block the node already has. The
   * indexer takes each block a moment after the node does, and the client's contract is that the host decides
   * whether to ask later: this is the harness asking again.
   *
   * It asks `indexer.ensureIndexed(height)` again every `intervalMs` until `boundMs` has run out. The bound is
   * not chosen here: it is `env.indexerWaitMs`, which environment.mjs derives from the block time of the run
   * (two block times). When it runs out the wait FAILS, naming the case and the step that asked (`where()`
   * returns { number, name }) and what the indexer had indexed; it is never a pass and never an excuse. An
   * answer that arrives after the bound has run out is not a pass either, however long the client took to give
   * it (it waits out a rate limit, for one): the bound is on the whole wait. Any other error of the indexer is
   * not waited out: it is thrown at once.
   *
   *   options: indexer, boundMs, intervalMs, where, and for the helper's own tests now and sleep
   */
  function createIndexedWaiter(options) {
    var indexer = options.indexer;
    var boundMs = options.boundMs;
    var intervalMs = options.intervalMs;
    var where = options.where;
    var now = options.now || Date.now;
    var pause = options.sleep || sleep;
    return async function waitIndexed(height) {
      var at = where();
      var who = "case " + at.number + ", step \"" + at.name + "\"";
      if (!Number.isSafeInteger(boundMs) || boundMs <= 0 || !Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
        fail(who + ": the wait for the indexer has no bound (indexerWaitMs " + String(boundMs) + ")");
      }
      var started = now();
      var last;
      for (;;) {
        try {
          await indexer.ensureIndexed(height);
          var took = now() - started;
          if (took > boundMs) {
            fail(who + ": the indexer reached height " + height + " only after " + took + " ms, beyond the bound of " + boundMs + " ms");
          }
          return;
        } catch (error) {
          if (!isBehind(error)) {
            throw error;
          }
          last = error;
        }
        var left = started + boundMs - now();
        if (left <= 0) {
          fail(who + ": the indexer did not reach height " + height + " within " + boundMs + " ms (" + describeError(last) + ")");
        }
        await pause(Math.min(intervalMs, left));
      }
    };
  }

  // ---- the report ------------------------------------------------------------------------------

  /** Sets the status of each case from its steps and counts the cases by status. */
  function recount(report) {
    var counts = { PASS: 0, FAIL: 0, "NOT RUN": 0 };
    for (var number in report.cases) {
      var steps = report.cases[number].steps;
      var status = steps.some(function (s) {
        return s.status === FAIL;
      })
        ? FAIL
        : steps.length === 0 ||
            steps.some(function (s) {
              return s.status === NOT_RUN;
            })
          ? NOT_RUN
          : PASS;
      report.cases[number].status = status;
      report.cases[number].ran = steps.filter(function (s) {
        return s.status !== NOT_RUN;
      }).length;
      counts[status] += 1;
    }
    report.counts = counts;
    return report;
  }

  function createReport(ctx) {
    var cases = {};
    for (var number in TITLES) {
      cases[number] = { title: TITLES[number], steps: [] };
    }
    var flags = {};
    var current = { number: 0, name: "(no step)" };
    var report = {
      runner: ctx.runner,
      label: ctx.label,
      mode: ctx.env.live ? "live" : "dry",
      startedAt: new Date().toISOString(),
      cases: cases,
      tips: [],
      transactions: [],
    };

    /**
     * Runs one step of a case. options: chain (needs the live chain), needs (flags that must be set
     * by earlier steps), provides (the flag this step sets when it passes), validators (the step uses
     * the validator's own builders, which only the Node build has: where the build has none, the
     * browser's, the step is not part of the run and leaves no record).
     */
    async function step(number, name, options, f) {
      if (options.validators && typeof ctx.id.IdBuilder.prototype.validatorRegister !== "function") {
        return { name: name, status: NOT_RUN, reason: "not in this build", detail: "the validator's builders are in the Node build only" };
      }
      var started = Date.now();
      current = { number: number, name: name };
      if (ctx.stepStarted) {
        ctx.stepStarted(number, name);
      }
      var record = { name: name, status: PASS, detail: "" };
      cases[number].steps.push(record);
      try {
        if (options.chain && !ctx.env.live) {
          throw new Skip("chain", "needs the chain; the dry run has none");
        }
        var missing = (options.needs || []).filter(function (flag) {
          return !flags[flag];
        });
        if (missing.length > 0) {
          throw new Skip("dependency", "an earlier step did not pass: " + missing.join(", "));
        }
        var detail = await f();
        if (typeof detail === "string") {
          record.detail = detail;
        }
        if (options.provides) {
          flags[options.provides] = true;
        }
      } catch (error) {
        if (error instanceof Skip) {
          record.status = NOT_RUN;
          record.reason = error.reason;
          record.detail = error.message;
        } else if (error && error.name === "BoundReached") {
          record.status = NOT_RUN;
          record.reason = "bound";
          record.detail = error.message;
        } else {
          record.status = FAIL;
          record.detail = describeError(error);
        }
      }
      record.ms = Date.now() - started;
      ctx.log("[" + ctx.label + "] case " + number + ": " + record.status + " " + name + (record.detail ? " (" + record.detail + ")" : ""));
      return record;
    }

    function finish() {
      recount(report);
      report.finishedAt = new Date().toISOString();
      return report;
    }

    return {
      report: report,
      cases: cases,
      step: step,
      finish: finish,
      flags: flags,
      where: function () {
        return current;
      },
    };
  }

  // ---- the run ---------------------------------------------------------------------------------

  async function run(ctx) {
    var id = ctx.id;
    var env = ctx.env;
    var tracker = createReport(ctx);
    var step = tracker.step;
    var flags = tracker.flags;
    var report = tracker.report;
    var state = { sent: [], tip: 0 };

    var profile = id.profiles.idDevnet({ relays: [env.relay || "http://127.0.0.1:1/api"], chainId: env.chainId, genesisHash: env.genesisHash });
    var devnetConfiguration = JSON.parse(await ctx.recorded("network-configuration.answer.json"));
    var networkJson = {
      name: devnetConfiguration.network,
      chainId: Number(env.chainId),
      hrp: devnetConfiguration.hrp,
      genesisHash: env.genesisHash,
      epoch: devnetConfiguration.epoch,
      token: devnetConfiguration.token,
      slip44: 1,
    };
    expect(Number.isSafeInteger(networkJson.chainId), "the chain id " + env.chainId + " is too large for the network description of this harness");
    var chain = id.IdChain.load(profile, networkJson);
    var fees = id.FeeSchedule.firstMilestone();
    var hrp = chain.hrp;
    var seeds = JSON.parse(ctx.seeds);
    var released = [];

    function remember(key) {
      released.push(key);
      return key;
    }

    function phraseKey(phrase, index, account) {
      return remember(id.IdKey.fromPhrase(phrase, chain.profile, { account: account || 0, index: index }));
    }

    // ---- chain helpers (live) ----

    var relay;
    var indexer;
    var funder;

    function headers(token) {
      return token ? { Authorization: "Bearer " + token } : undefined;
    }

    async function tip() {
      var status = await relay.request("networkStatus", {});
      var height = status.current_block_identifier.index;
      state.tip = height;
      return height;
    }

    function checkBound(height) {
      if (height >= env.maxHeight) {
        throw new BoundReached(height, env.maxHeight);
      }
    }

    async function until(what, read) {
      var deadline = Date.now() + env.txTimeoutMs;
      for (var attempt = 1; ; attempt += 1) {
        var value = await read();
        if (value) {
          return value;
        }
        // The node allows 100 requests a minute: the tip is asked for on every fourth poll only.
        if (attempt % 4 === 0) {
          checkBound(await tip());
        }
        if (Date.now() > deadline) {
          fail("timed out after " + env.txTimeoutMs / 1000 + " s waiting for " + what);
        }
        await sleep(env.pollMs);
      }
    }

    /**
     * Waits until the indexer has indexed `height` (see createIndexedWaiter): at most env.indexerWaitMs, two block
     * times of the run, asking again at most once a second. Running out of the bound fails the step that asked.
     */
    function waitIndexed(height) {
      return createIndexedWaiter({
        indexer: indexer,
        boundMs: env.indexerWaitMs,
        intervalMs: Math.min(env.pollMs || 1000, 1000),
        where: tracker.where,
      })(height);
    }

    async function details(address) {
      return relay.request("accountDetails", { address: address });
    }

    async function balance(address) {
      var answer = await relay.request("accountBalance", { address: address });
      var root = answer.balances.filter(function (amount) {
        return amount.currency.symbol === "ROOT";
      })[0];
      return BigInt(root ? root.value : "0");
    }

    async function nextFees() {
      return id.FeeSchedule.fromNextBlockFees(await relay.request("networkFees", {}));
    }

    /**
     * Builds, signs and submits one transaction of `address` (the key signs as member 0 unless
     * `signers` is given), and returns what it made. `make(builder)` makes the draft.
     */
    async function send(key, make, options) {
      options = options || {};
      var address = key.address(hrp);
      var facts = await details(address);
      var nonce = BigInt(facts.mempool_nonce) + 1n;
      var schedule = await nextFees();
      var builder = id.IdBuilder.create(chain, schedule, address, nonce, options.builder || {});
      var draft = make(builder, nonce);
      var transaction = draft.sign(options.signers || key);
      var submittedAt = await tip();
      var answer = await relay.request("submit", { transactions: [transaction.hex] });
      var accepted = answer.accepted.some(function (entry) {
        return entry.hash === draft.id;
      });
      var result = { address: address, nonce: nonce, draft: draft, transaction: transaction, answer: answer, accepted: accepted, key: key, submittedAt: submittedAt };
      if (!accepted && !options.allowRefusal) {
        var why = answer.invalid.length > 0 ? JSON.stringify(answer.invalid[0].error) : JSON.stringify(answer.excess);
        fail("the node did not accept " + draft.id + ": " + why);
      }
      if (accepted) {
        state.sent.push({ hash: draft.id, kind: draft.summary.kind, address: address });
        report.transactions.push({ hash: draft.id, kind: draft.summary.kind, address: address, hex: transaction.hex });
      }
      return result;
    }

    async function included(sent) {
      var facts = await until("the nonce " + sent.nonce + " of " + sent.address + " to be in a block", async function () {
        var current = await details(sent.address);
        return BigInt(current.nonce) >= sent.nonce ? current : undefined;
      });
      sent.height = facts.block_identifier.index;
      var entry = state.sent.filter(function (item) {
        return item.hash === sent.draft.id;
      })[0];
      if (entry) {
        entry.height = sent.height;
      }
      return facts;
    }

    /** The transaction `sent` as the node shows it in its block, found by reading the blocks from where it was submitted. */
    async function findTransaction(sent) {
      for (var height = Math.max(sent.submittedAt, 1); height <= sent.height; height += 1) {
        var answer = await relay.request("block", { block: { index: height } });
        var found = (answer.block.transactions || []).filter(function (entry) {
          return entry.transaction_identifier.hash === sent.draft.id;
        })[0];
        if (found) {
          return found;
        }
      }
      fail("the transaction " + sent.draft.id + " is in none of the blocks " + sent.submittedAt + " to " + sent.height);
    }

    /** Sends a transaction and waits until it is in a block. */
    async function sendAndWait(key, make, options) {
      var sent = await send(key, make, options);
      await included(sent);
      return sent;
    }

    function refusalOf(sent) {
      var entry = sent.answer.invalid[0];
      return entry && entry.error && entry.error.details ? entry.error.details.refusal : undefined;
    }

    async function transferFrom(from, to, amount, options) {
      var before = [await balance(from.address(hrp)), await balance(to)];
      var sent = await sendAndWait(from, function (builder) {
        return builder.transfer([{ address: to, amount: amount }]);
      }, options);
      var after = [await balance(from.address(hrp)), await balance(to)];
      return { sent: sent, before: before, after: after };
    }

    function exactMove(result, amount, label) {
      var fee = result.sent.draft.summary.fee;
      expectEqual(fee, result.sent.draft.summary.feeFloor, label + ": the fee paid is the floor of the live schedule");
      expectEqual(result.before[0] - result.after[0], amount + fee, label + ": the sender's balance moved by");
      expectEqual(result.after[1] - result.before[1], amount, label + ": the recipient's balance moved by");
    }

    async function fund(address, amount) {
      var result = await transferFrom(funder, address, amount);
      exactMove(result, amount, "funding of " + address);
      return result;
    }

    // ============================================================================================
    // Case 1: connect and pin
    // ============================================================================================

    var recordedTransport = function (overrides) {
      return async function (url, init) {
        var path = new URL(url).pathname;
        var route = path.slice(path.indexOf("/api") + 4);
        var files = {
          "/network/list": "network-list.answer.json",
          "/network/configuration": "network-configuration.answer.json",
          "/network/status": "indexer-network-status.answer.json",
          "/indexer/status": "indexer-status.answer.json",
        };
        var name = (overrides && overrides[route]) || files[route];
        if (name === undefined) {
          return new Response("{}", { status: 404 });
        }
        return new Response(await ctx.recorded(name), { status: 200, headers: { "Content-Type": "application/json" } });
      };
    };

    await step(1, "the profile pins the chain id and the genesis hash", {}, function () {
      expectEqual(profile.chain.chainId, env.chainId, "the pinned chain id");
      expectEqual(profile.chain.genesisHash, env.genesisHash, "the pinned genesis hash");
      expectEqual(chain.summary.chainId, BigInt(env.chainId), "the chain's id");
      return "chain id " + env.chainId;
    });

    await step(1, "recorded answers: a relay and an indexer of the pinned chain are accepted", {}, async function () {
      var recordedProfile = id.profiles.idDevnet({
        relays: ["http://127.0.0.1:4003/api"],
        chainId: "27668",
        genesisHash: "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb",
      });
      var recordedRelay = await id.IdRelay.connect(recordedProfile, "http://127.0.0.1:4003/api", { transport: recordedTransport() });
      expectEqual(recordedRelay.session.checked, true, "the relay is checked");
      var recordedIndexer = await id.IdIndexer.connect(recordedProfile, "http://127.0.0.1:4004/api", { transport: recordedTransport() });
      expectEqual(recordedIndexer.status.state, "following", "the indexer's state");
      return "recorded answers of the fixtures, not a chain";
    });

    await step(1, "recorded answers: a relay of another genesis is refused", {}, async function () {
      var other = id.profiles.idDevnet({
        relays: ["http://127.0.0.1:4003/api"],
        chainId: "27668",
        genesisHash: toHex(await sha256("another chain")),
      });
      var error = await refused(function () {
        return id.IdRelay.connect(other, "http://127.0.0.1:4003/api", { transport: recordedTransport() });
      });
      expect(error && error.code === "WrongChain", "expected WrongChain, got " + describeError(error));
    });

    await step(1, "the relay is held to the pinned chain on first contact", { chain: true, provides: "relay" }, async function () {
      relay = await id.IdRelay.connect(profile, env.relay, Object.assign({}, ctx.connect));
      expectEqual(String(relay.configuration.chain_id), env.chainId, "the relay's chain id");
      expectEqual(relay.configuration.genesis_hash, env.genesisHash, "the relay's genesis hash");
      var pin = relay.session.pin;
      expect(pin !== undefined && pin.genesisHash === env.genesisHash, "the session's pin is the chain's");
      // From here on the chain description is the live one (the offline steps use it too).
      var live = relay.configuration;
      networkJson = {
        name: live.network,
        chainId: Number(env.chainId),
        hrp: live.hrp,
        genesisHash: env.genesisHash,
        epoch: live.epoch,
        token: live.token,
        slip44: 1,
      };
      chain = id.IdChain.load(profile, networkJson);
      hrp = chain.hrp;
      var height = await tip();
      report.tips.push({ at: "start", height: height });
      return "network " + live.network + ", tip " + height;
    });

    await step(1, "each further relay of the devnet is pinned to this chain", { chain: true, needs: ["relay"] }, async function () {
      var others = env.otherRelays || [];
      if (others.length === 0) {
        throw new Skip("not set", "ICEROOT_E2E_OTHER_RELAYS is not set: only the first relay was checked");
      }
      for (var i = 0; i < others.length; i += 1) {
        var other = await id.IdRelay.connect(profile, others[i], Object.assign({}, ctx.connect));
        expectEqual(String(other.configuration.chain_id), env.chainId, "the chain id of relay " + (i + 2));
        expectEqual(other.configuration.genesis_hash, env.genesisHash, "the genesis hash of relay " + (i + 2));
      }
      return others.length + 1 + " relays, all held to the pinned chain";
    });

    await step(1, "the indexer is held to the same chain through /indexer/status", { chain: true, needs: ["relay"], provides: "indexer" }, async function () {
      indexer = await id.IdIndexer.connect(profile, env.indexer, Object.assign({ network: relay.configuration.network }, ctx.connect));
      expectEqual(String(indexer.status.chain_id), env.chainId, "the indexer's chain id");
      expectEqual(indexer.status.genesis_hash, env.genesisHash, "the indexer's genesis hash");
      expectEqual(indexer.status.state, "following", "the indexer's state");
      return "indexed " + indexer.status.indexed_block_identifier.index;
    });

    await step(1, "a relay pinned to another genesis is refused (WrongChain)", { chain: true, needs: ["relay"] }, async function () {
      var other = id.profiles.idDevnet({ relays: [env.relay], chainId: env.chainId, genesisHash: toHex(await sha256("another chain")) });
      var error = await refused(function () {
        return id.IdRelay.connect(other, env.relay, Object.assign({}, ctx.connect));
      });
      expect(error && error.code === "WrongChain", "expected WrongChain, got " + describeError(error));
    });

    await step(1, "an indexer pinned to another genesis is refused (WrongChain)", { chain: true, needs: ["indexer"] }, async function () {
      var other = id.profiles.idDevnet({ relays: [env.relay], chainId: env.chainId, genesisHash: toHex(await sha256("another chain")) });
      var error = await refused(function () {
        return id.IdIndexer.connect(other, env.indexer, Object.assign({ network: relay.configuration.network }, ctx.connect));
      });
      expect(error && error.code === "WrongChain", "expected WrongChain, got " + describeError(error));
    });

    // ============================================================================================
    // Case 2: import by phrase
    // ============================================================================================

    var devnetPhrase = env.phrase;

    await step(2, "the fixture phrase derives the three funded accounts of the seed fixture", {}, function () {
      expectEqual(seeds.accounts.length, 3, "accounts in the fixture");
      seeds.accounts.forEach(function (entry) {
        var fromPhrase = phraseKey(devnetPhrase, entry.index);
        var fromSeed = remember(id.IdKey.fromSeed(fromHex(entry.seed)));
        expectEqual(fromPhrase.publicKey, fromSeed.publicKey, entry.label + ": the key of the phrase and of the seed");
        expectEqual(fromPhrase.path, entry.path, entry.label + ": the derivation path");
      });
      return "3 accounts, equal to the seeds the fixture lists";
    });

    await step(2, "the fixture phrase derives the account of each of the 53 fixture validators", {}, function () {
      expectEqual(seeds.validators.length, 53, "validators in the fixture");
      seeds.validators.forEach(function (entry) {
        var index = Number(/\/(\d+)'$/.exec(entry.accountPath)[1]);
        var key = phraseKey(devnetPhrase, index);
        expectEqual(key.path, entry.accountPath, entry.name + ": the derivation path");
        expectEqual(key.publicKey, remember(id.IdKey.fromSeed(fromHex(entry.account))).publicKey, entry.name + ": the account key of the phrase and of the seed");
        var consensus = remember(id.IdKey.fromSeed(fromHex(entry.consensus)));
        var node = remember(id.IdKey.fromSeed(fromHex(entry.node)));
        expect(consensus.keyId !== node.keyId && consensus.keyId !== key.keyId, entry.name + ": the three keys are three keys");
      });
    });

    await step(2, "the funded accounts hold ROOT on the chain", { chain: true, needs: ["relay"], provides: "funded" }, async function () {
      funder = phraseKey(devnetPhrase, env.funderIndex);
      var lines = [];
      for (var i = 0; i < 3; i += 1) {
        var key = phraseKey(devnetPhrase, i);
        var held = await balance(key.address(hrp));
        expect(held >= 1000n * ROOT, "account " + i + " holds " + held + " base units, fewer than 1,000 ROOT");
        lines.push(i + ": " + id.Root.format(held, { maxFraction: 0 }));
      }
      var own = await details(funder.address(hrp));
      expectEqual(own.exists, true, "the funding account exists");
      return "balances in ROOT " + lines.join(", ");
    });

    // ============================================================================================
    // Case 3: a new account, funded by an SDK-built transfer
    // ============================================================================================

    var phrase;
    var alice;
    var bob;

    await step(3, "a new 24-word account and a second address of it", {}, function () {
      phrase = ctx.sdk.Mnemonic.generate();
      expectEqual(phrase.split(" ").length, 24, "words in a new phrase");
      alice = phraseKey(phrase, 0);
      bob = phraseKey(phrase, 1);
      expect(alice.address(hrp) !== bob.address(hrp), "two indexes give two addresses");
      expect(alice.address(hrp).indexOf(hrp + "1") === 0, "the address has the chain's prefix");
    });

    await step(3, "a transfer is built at the fee floor, signed and read back by Heartwood's decoder", { needs: [] }, function () {
      var builder = id.IdBuilder.create(chain, fees, alice.address(hrp), 1n, { memo: "e2e " + ctx.label });
      var draft = builder.transfer([{ address: bob.address(hrp), amount: 3n * ROOT }]);
      expectEqual(draft.summary.fee, draft.summary.feeFloor, "the draft's fee and the fee floor");
      var signed = draft.sign(alice);
      var read = id.IdTransaction.decode(signed.bytes).summary(hrp);
      expectEqual(read.id, draft.id, "the id");
      expectEqual(read.kind, "transfer", "the kind");
      expectEqual(read.nonce, 1n, "the nonce");
      expectEqual(read.carriedKey, true, "the first transaction carries the key");
      expectEqual(read.operation.outputs[0].amount, 3n * ROOT, "the amount");
    });

    await step(3, "the node's fee estimate for the draft's size equals the draft's floor", { chain: true, needs: ["relay"] }, async function () {
      var next = await nextFees();
      var draft = id.IdBuilder.create(chain, next, alice.address(hrp), 1n).transfer([{ address: bob.address(hrp), amount: 1n }]);
      var answer = await relay.request("networkFees", {
        estimates: [{ operation: "TRANSFER", size: draft.summary.length, signatures: draft.summary.signatureCount }],
      });
      expectEqual(BigInt(answer.estimates[0].fee), draft.summary.feeFloor, "the node's estimate and the SDK's floor");
    });

    await step(3, "the funder pays the new account 2,000 ROOT; balances and nonces move exactly", { chain: true, needs: ["funded"], provides: "alice" }, async function () {
      var nonceBefore = BigInt((await details(funder.address(hrp))).nonce);
      var result = await fund(alice.address(hrp), 2000n * ROOT);
      var nonceAfter = BigInt((await details(funder.address(hrp))).nonce);
      expectEqual(nonceAfter - nonceBefore, 1n, "the funder's nonce moved by");
      return "fee " + result.sent.draft.summary.fee + " base units at height " + result.sent.height;
    });

    // (Case 12's stream step runs here, while the chain still forges; it is recorded under case 12.)
    await step(12, "recorded history: negotiate a sealed block and a mixed page", {}, function () {
      return ctx.replayHistory(id, ctx.recorded);
    });

    await step(12, "recorded events: the stream resumes from its cursor with no gap and no repeat", {}, async function () {
      var recordedProfile = id.profiles.idDevnet({
        relays: ["http://127.0.0.1:4003/api"],
        chainId: "27668",
        genesisHash: "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb",
      });
      var frames = (await ctx.recorded("indexer-events.stream.txt")).split("\n\n").filter(function (frame) {
        return frame.indexOf("id: ") === 0;
      });
      var opened = [];
      var inner = recordedTransport();
      var transport = async function (url, init) {
        if (new URL(url).pathname.endsWith("/events")) {
          var headers = {};
          Object.keys(init.headers || {}).forEach(function (name) {
            headers[name.toLowerCase()] = init.headers[name];
          });
          opened.push(headers["last-event-id"]);
          var wanted = opened.length === 1 ? frames.slice(0, 3) : frames.slice(3, 6);
          // A first connection that names no event starts after the newest one: the log of this stream is empty.
          var range = opened.length === 1 ? '"oldest_id":0,"newest_id":0' : '"oldest_id":1,"newest_id":9';
          var hello = 'event: hello\ndata: {"epoch":"0123456789abcdef",' + range + '}\n\n';
          return new Response(hello + wanted.join("\n\n") + "\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
        }
        return inner(url, init);
      };
      var recordedIndexer = await id.IdIndexer.connect(recordedProfile, "http://127.0.0.1:4004/api", { transport: transport });
      var ids = [];
      var cursor;
      for (var connection = 0; connection < 2; connection += 1) {
        var stream = recordedIndexer.events(cursor);
        for await (var output of stream) {
          if (output.kind === "event" && output.id !== null) {
            ids.push(BigInt(output.id));
          }
        }
        cursor = stream.cursor;
      }
      expect(same(ids.map(String), ["1", "2", "3", "4", "5", "6"]), "events read over two connections: " + ids.join(", "));
      expectEqual(opened[1], "3", "the Last-Event-ID of the second connection");
      return "recorded frames of the specification, two connections";
    });

    await step(12, "the event stream resumes from its cursor after a disconnect, with no gap and no repeat", { chain: true, needs: ["indexer"] }, async function () {
      // The stream is live: it is read while the chain still forges, so this step runs early.
      var left = env.maxHeight - (await tip());
      if (left < 12) {
        throw new BoundReached(state.tip, env.maxHeight);
      }
      var ids = [];
      var cursor;
      for (var connection = 0; connection < 2; connection += 1) {
        var stream = indexer.events(cursor, { signal: AbortSignal.timeout(Math.max(env.txTimeoutMs, 90000)) });
        var seen = 0;
        for await (var output of stream) {
          if (output.kind === "event" && output.id !== null) {
            ids.push(BigInt(output.id));
            seen += 1;
            if (seen === 3) {
              break;
            }
          }
        }
        cursor = stream.cursor;
        expect(cursor !== undefined, "the stream has no cursor after its events");
      }
      expectEqual(ids.length, 6, "events read over two connections");
      for (var k = 1; k < ids.length; k += 1) {
        expectEqual(ids[k] - ids[k - 1], 1n, "the step between event " + ids[k - 1] + " and " + ids[k]);
      }
      return "events " + ids[0] + " to " + ids[ids.length - 1];
    });

    // ============================================================================================
    // Case 4: transfers and fee edges
    // ============================================================================================

    await step(4, "256 recipients, a memo and the fee edges build offline at the floor", {}, async function () {
      var builder = id.IdBuilder.create(chain, fees, alice.address(hrp), 1n, { memo: "x" });
      var outputs = [];
      for (var i = 0; i < 256; i += 1) {
        outputs.push({ address: id.IdAddress.text(hrp, await sha256("e2e recipient " + i)), amount: 1000n });
      }
      var draft = builder.transfer(outputs);
      expectEqual(draft.summary.fee, draft.summary.feeFloor, "the fee of 256 recipients");
      var read = id.IdTransaction.decode(draft.sign(alice).bytes).summary(hrp);
      expectEqual(read.operation.outputs.length, 256, "recipients read back");
      var single = id.IdBuilder.create(chain, fees, alice.address(hrp), 1n).transfer(outputs.slice(0, 1));
      var low = id.IdBuilder.create(chain, fees, alice.address(hrp), 1n, { fee: { kind: "unchecked", amount: single.summary.feeFloor - 1n } });
      expectEqual(low.transfer(outputs.slice(0, 1)).summary.fee, single.summary.feeFloor - 1n, "a fee one unit below the floor builds as asked");
      var refusedBuild = await refused(function () {
        return id.IdBuilder.create(chain, fees, alice.address(hrp), 1n, { fee: { kind: "exact", amount: 1n } }).transfer(outputs.slice(0, 1));
      });
      expect(refusedBuild && refusedBuild.code === "FeeBelowFloor", "an exact fee below the floor is FeeBelowFloor, got " + describeError(refusedBuild));
    });

    await step(4, "a transfer to one recipient with a memo", { chain: true, needs: ["alice"], provides: "four-memo" }, async function () {
      var result = await transferFrom(alice, bob.address(hrp), ROOT + ROOT / 2n, { builder: { memo: "e2e memo " + ctx.label } });
      exactMove(result, ROOT + ROOT / 2n, "transfer with a memo");
      var found = await findTransaction(result.sent);
      expectEqual(found.metadata.memo, "e2e memo " + ctx.label, "the memo on the chain");
    });

    await step(4, "a transfer to 256 recipients", { chain: true, needs: ["alice"], provides: "four-wide" }, async function () {
      var outputs = [];
      for (var i = 0; i < 256; i += 1) {
        outputs.push({ address: id.IdAddress.text(hrp, await sha256("e2e " + ctx.label + " recipient " + i)), amount: 1000n });
      }
      var before = await balance(alice.address(hrp));
      var sent = await sendAndWait(alice, function (builder) {
        return builder.transfer(outputs);
      });
      var after = await balance(alice.address(hrp));
      expectEqual(before - after, 256n * 1000n + sent.draft.summary.fee, "the sender's balance moved by");
      for (var pick = 0; pick < 3; pick += 1) {
        var index = [0, 127, 255][pick];
        expectEqual(await balance(outputs[index].address), 1000n, "recipient " + index);
      }
      return "fee " + sent.draft.summary.fee;
    });

    await step(4, "a transaction at the fee floor is accepted", { chain: true, needs: ["alice"] }, async function () {
      var facts = await details(alice.address(hrp));
      var probe = id.IdBuilder.create(chain, await nextFees(), alice.address(hrp), BigInt(facts.mempool_nonce) + 1n).transfer([{ address: bob.address(hrp), amount: 1n }]);
      var floor = probe.summary.feeFloor;
      var sent = await sendAndWait(alice, function (builder) {
        return builder.transfer([{ address: bob.address(hrp), amount: 1n }]);
      }, { builder: { fee: { kind: "exact", amount: floor } } });
      expectEqual(sent.draft.summary.fee, floor, "the fee paid");
    });

    await step(4, "a transaction one unit below the floor is refused with fee_too_low", { chain: true, needs: ["alice"] }, async function () {
      var before = await details(alice.address(hrp));
      var balanceBefore = await balance(alice.address(hrp));
      var schedule = await nextFees();
      var probe = id.IdBuilder.create(chain, schedule, alice.address(hrp), BigInt(before.mempool_nonce) + 1n).transfer([{ address: bob.address(hrp), amount: 1n }]);
      var below = probe.summary.feeFloor - 1n;
      var sent = await send(alice, function (builder) {
        return builder.transfer([{ address: bob.address(hrp), amount: 1n }]);
      }, { builder: { fee: { kind: "unchecked", amount: below } }, allowRefusal: true });
      expectEqual(sent.accepted, false, "the node accepted a fee below the floor");
      expectEqual(refusalOf(sent), "fee_too_low", "the refusal");
      var after = await details(alice.address(hrp));
      expectEqual(after.nonce, before.nonce, "the nonce after the refusal");
      expectEqual(await balance(alice.address(hrp)), balanceBefore, "the balance after the refusal");
    });

    // ============================================================================================
    // Case 5: names
    // ============================================================================================

    function freshName() {
      var letters = "abcdefghijklmnopqrstuvwxyz";
      var buf = new Uint8Array(16);
      var name = "e";
      while (name.length < 12) {
        crypto.getRandomValues(buf);
        for (var i = 0; i < buf.length && name.length < 12; i += 1) {
          if (buf[i] < 234) {
            name += letters[Math.floor(buf[i] / 9)];
          }
        }
      }
      return name;
    }

    function acceptableName() {
      for (var attempt = 0; attempt < 50; attempt += 1) {
        var name = freshName();
        try {
          id.checkName(1, name);
          return name;
        } catch (error) {
          // The name lists refuse it (a banned root by chance): another one.
        }
      }
      fail("no name the name lists accept was found in 50 tries");
    }

    await step(5, "the rules of a new name, on plain strings", {}, async function () {
      id.checkName(1, acceptableName());
      var verdicts = [
        ["iceroot", "name_forbidden_substring"],
        ["myicerootname", "name_forbidden_substring"],
        ["admin", "name_reserved"],
        ["Capital", "bad_name"],
        ["with1digit", "bad_name"],
        ["", "bad_name"],
        ["abcdefghijklmnopqrstu", "bad_name"],
      ];
      for (var i = 0; i < verdicts.length; i += 1) {
        var error = await refused(function () {
          id.checkName(1, verdicts[i][0]);
        });
        expect(
          error !== undefined && error.code === "InvalidName" && error.details && error.details.reason === verdicts[i][1],
          JSON.stringify(verdicts[i][0]) + " should be refused as " + verdicts[i][1] + ", got " + (error === undefined ? "no refusal" : describeError(error)),
        );
      }
      return verdicts.length + " refused names, one accepted";
    });

    var holder;
    var claimant;
    var name = acceptableName();

    await step(5, "a name authorization is built, signed and current against the holder's nonce", {}, function () {
      var h = phraseKey(phrase, 10);
      var c = phraseKey(phrase, 11);
      var authorization = id.NameAuthorization.create(chain, {
        name: name,
        holder: h.address(hrp),
        claimant: c.address(hrp),
        holderNonce: 1n,
        expiry: 500,
      }).sign(h);
      expectEqual(authorization.entries.length, 1, "entries of the authorization");
      authorization.checkCurrent(1n, 2n);
      var stale = (function () {
        try {
          authorization.checkCurrent(2n, 2n);
        } catch (error) {
          return error;
        }
        return undefined;
      })();
      expect(stale && stale.code === "BuildRefused", "a moved holder nonce is BuildRefused, got " + describeError(stale));
    });

    await step(5, "a holder registers a name and it resolves", { chain: true, needs: ["alice"], provides: "name" }, async function () {
      holder = phraseKey(phrase, 10);
      claimant = phraseKey(phrase, 11);
      await fund(holder.address(hrp), 400n * ROOT);
      await fund(claimant.address(hrp), 400n * ROOT);
      await sendAndWait(holder, function (builder) {
        return builder.nameRegister(name);
      });
      var resolved = await relay.request("name", { name: name });
      expectEqual(resolved.name.holder, holder.address(hrp), "the holder of the name");
      var facts = id.nameFacts(resolved, (relay.configuration.milestone || {}).blockTime);
      expectEqual(facts.name, name, "the name in the facts");
      expectEqual(facts.transferCount, 0n, "claims of a new name");
      expectEqual((await details(holder.address(hrp))).name, name, "the name on the account");
    });

    var authorizationOne;
    var authorizationTwo;

    await step(5, "the holder authorizes the claimant; the claimant claims the name", { chain: true, needs: ["name"], provides: "claimed" }, async function () {
      var holderNonce = BigInt((await details(holder.address(hrp))).nonce);
      var height = await tip();
      var make = function () {
        return id.NameAuthorization.create(chain, {
          name: name,
          holder: holder.address(hrp),
          claimant: claimant.address(hrp),
          holderNonce: holderNonce,
          expiry: height + 200,
        }).sign(holder);
      };
      authorizationOne = make();
      authorizationTwo = make();
      authorizationOne.checkCurrent(holderNonce, height + 1);
      await sendAndWait(claimant, function (builder) {
        return builder.nameClaim(authorizationOne, holderNonce, height + 1);
      });
      var resolved = await relay.request("name", { name: name });
      expectEqual(resolved.name.holder, claimant.address(hrp), "the holder after the claim");
      expectEqual(resolved.name.transfer_count, 1, "claims after the claim");
    });

    await step(5, "the second authorization went stale when the holder's nonce moved", { chain: true, needs: ["claimed"] }, async function () {
      var holderNonce = BigInt((await details(holder.address(hrp))).nonce);
      var error = await refused(function () {
        authorizationTwo.checkCurrent(holderNonce, state.tip + 1);
      });
      expect(error && error.code === "BuildRefused", "expected BuildRefused, got " + describeError(error));
      expectEqual(error.details.problem, "stale-authorization", "the problem");
    });

    // ============================================================================================
    // Case 6 and 7: share terms and the declaration memo, from a validator account
    // ============================================================================================

    var validatorEntry = seeds.validators[env.validatorIndex];
    var validatorKey;

    // The browser can vote but has no share declaration builder. Fund its validator on first use.
    async function fundedValidator() {
      if (!validatorKey) {
        var key = phraseKey(devnetPhrase, Number(/\/(\d+)'$/.exec(validatorEntry.accountPath)[1]));
        await fund(key.address(hrp), 100n * ROOT);
        validatorKey = key;
      }
      return validatorKey;
    }

    await step(6, "SHARE_DECLARE is built by a fixture validator's account key and read back", { validators: true }, function () {
      var key = phraseKey(devnetPhrase, Number(/\/(\d+)'$/.exec(validatorEntry.accountPath)[1]));
      var draft = id.IdBuilder.create(chain, fees, key.address(hrp), 1n).shareDeclare(1000, 7, key.address(hrp));
      var read = id.IdTransaction.decode(draft.sign(key).bytes).summary(hrp);
      expectEqual(read.kind, "share-declare", "the kind");
      expectEqual(read.operation.shareBasisPoints, 1000, "the share");
      expectEqual(read.operation.intervalDays, 7, "the interval");
    });

    await step(6, "the validator declares its terms and the node shows them", { chain: true, validators: true, needs: ["alice"], provides: "terms" }, async function () {
      await sendAndWait(await fundedValidator(), function (builder) {
        return builder.shareDeclare(1000, 7, validatorKey.address(hrp));
      });
      var shown = await relay.request("validator", { name: validatorEntry.name });
      var terms = shown.validator.terms;
      expect(terms !== undefined, "the validator shows no terms");
      expectEqual(terms.share_basis_points, 1000, "the share");
      expectEqual(terms.interval_days, 7, "the interval");
      expectEqual(terms.payout_address, validatorKey.address(hrp), "the payout address");
    });

    var memo;

    await step(7, "a declaration memo is built, parsed and carried by a transaction", {}, function () {
      memo = id.IdDeclaration.build({ operator: "E2E Operator " + ctx.label, host: "e2e.example", country: "DE" });
      var parsed = id.IdDeclaration.parse(memo);
      expectEqual(parsed.operator, "E2E Operator " + ctx.label, "the operator");
      expectEqual(parsed.complete, true, "the declaration is complete");
      var key = phraseKey(devnetPhrase, 3);
      var draft = id.IdBuilder.create(chain, fees, key.address(hrp), 1n, { memo: memo }).transfer([{ address: alice.address(hrp), amount: 1n }]);
      expectEqual(id.IdTransaction.decode(draft.sign(key).bytes).summary(hrp).memo, memo, "the memo read back");
    });

    var declaredAt;

    await step(7, "the declaration is read back from the indexer's /validator/declarations", { chain: true, validators: true, needs: ["terms", "indexer"], provides: "declared" }, async function () {
      var sent = await sendAndWait(validatorKey, function (builder) {
        return builder.transfer([{ address: alice.address(hrp), amount: 1n }]);
      }, { builder: { memo: memo } });
      declaredAt = sent.height;
      await waitIndexed(sent.height);
      var found;
      for await (var page of indexer.pages("validatorDeclarations", { validator: { name: validatorEntry.name } })) {
        page.declarations.forEach(function (record) {
          if (record.memo === memo) {
            found = record;
          }
        });
      }
      expect(found !== undefined, "the memo is not among the validator's declarations");
      expectEqual(found.parsed, true, "the record is parsed");
      expectEqual(id.IdDeclaration.parse(found.memo).operator, "E2E Operator " + ctx.label, "the operator read back");
    });

    await step(7, "the declaration is read back by VoteSnapshot.fromIndexer from /validator/snapshot", { chain: true, validators: true, needs: ["declared", "indexer"] }, async function () {
      await waitIndexed(declaredAt);
      // Every page of one read, all at the block of the first (the vote library refuses pages of two blocks).
      var first = await indexer.request("validatorSnapshot", { page: { offset: 0, limit: 100 } });
      expect(first.block_identifier.index >= declaredAt, "the snapshot is at block " + first.block_identifier.index + ", before the declaration's block " + declaredAt);
      var pages = [first];
      var last = first;
      while (last.next_offset !== undefined && last.next_offset !== null) {
        last = await indexer.request("validatorSnapshot", { block: { index: first.block_identifier.index }, page: { offset: last.next_offset, limit: 100 } });
        pages.push(last);
      }
      var snapshot = ctx.vote.VoteSnapshot.deserialize(id.voteSnapshotFromIndexer(pages));
      ctx.vote.VoteSnapshot.validate(snapshot);
      expectEqual(snapshot.source, "indexer", "the source of the snapshot");
      var record = snapshot.records.filter(function (entry) {
        return entry.name === validatorEntry.name;
      })[0];
      expect(record !== undefined, "the validator " + validatorEntry.name + " is not in the snapshot");
      expect(record.declarations !== null && record.declarations !== undefined, "the snapshot shows no declaration for " + validatorEntry.name);
      var declared = id.IdDeclaration.parse(memo);
      expectEqual(record.declarations.operator, declared.operator, "the declared operator in the snapshot");
      expectEqual(record.declarations.hosting, declared.host, "the declared host in the snapshot");
      expectEqual(record.declarations.country, declared.country, "the declared country in the snapshot");
      return snapshot.records.length + " validators at block " + snapshot.height;
    });

    // ============================================================================================
    // Case 8 and 9: a validator and its key updates
    // ============================================================================================

    function seedKey() {
      return remember(id.IdKey.fromSeed(crypto.getRandomValues(new Uint8Array(32))));
    }

    var candidate;
    var candidateName = acceptableName();
    var consensusKey;
    var nodeKey;

    await step(8, "VALIDATOR_REGISTER is built with two seed keys and their proofs", { validators: true }, function () {
      var account = phraseKey(phrase, 20);
      var builder = id.IdBuilder.create(chain, fees, account.address(hrp), 1n);
      var draft = builder.validatorRegister(candidateName, builder.prove("consensus", seedKey()), builder.prove("node", seedKey()));
      var read = id.IdTransaction.decode(draft.sign(account).bytes).summary(hrp);
      expectEqual(read.kind, "validator-register", "the kind");
      expectEqual(read.id, draft.id, "the id");
    });

    await step(8, "the validator registers and the node shows its two keys", { chain: true, validators: true, needs: ["alice"], provides: "candidate" }, async function () {
      candidate = phraseKey(phrase, 20);
      consensusKey = seedKey();
      nodeKey = seedKey();
      await fund(candidate.address(hrp), 800n * ROOT);
      await sendAndWait(candidate, function (builder) {
        return builder.validatorRegister(candidateName, builder.prove("consensus", consensusKey), builder.prove("node", nodeKey));
      });
      var shown = await relay.request("validator", { name: candidateName, includeKeys: true });
      expectEqual(shown.validator.address, candidate.address(hrp), "the validator's address");
      expectEqual(shown.validator.keys.consensus.key_id, consensusKey.keyId, "the consensus key id");
      expectEqual(shown.validator.keys.node.key_id, nodeKey.keyId, "the node key id");
      expectEqual(shown.validator.keys.node.public_key, nodeKey.publicKey, "the node public key");
    });

    await step(9, "VALIDATOR_UPDATE is built for each role", { validators: true }, function () {
      var account = phraseKey(phrase, 21);
      ["node", "consensus"].forEach(function (slot, offset) {
        var builder = id.IdBuilder.create(chain, fees, account.address(hrp), BigInt(2 + offset));
        var draft = builder.validatorUpdate(slot, builder.prove(slot, seedKey()));
        expectEqual(draft.summary.kind, "validator-update", "the kind of the " + slot + " update");
      });
    });

    await step(9, "the node key is replaced and the node shows it", { chain: true, validators: true, needs: ["candidate"], provides: "node-updated" }, async function () {
      var replacement = seedKey();
      await sendAndWait(candidate, function (builder) {
        return builder.validatorUpdate("node", builder.prove("node", replacement));
      });
      var shown = await relay.request("validator", { name: candidateName });
      expectEqual(shown.validator.keys.node.key_id, replacement.keyId, "the node key id after the update");
    });

    await step(9, "the consensus key is replaced and the node shows it, pending or in force", { chain: true, validators: true, needs: ["candidate"] }, async function () {
      var replacement = seedKey();
      await sendAndWait(candidate, function (builder) {
        return builder.validatorUpdate("consensus", builder.prove("consensus", replacement));
      });
      var keys = (await relay.request("validator", { name: candidateName })).validator.keys;
      var shown = keys.pending_consensus ? keys.pending_consensus.key_id : keys.consensus.key_id;
      expectEqual(shown, replacement.keyId, "the consensus key id after the update");
      return keys.pending_consensus ? "pending from round " + keys.pending_consensus.active_from_round : "in force";
    });

    // ============================================================================================
    // Case 10: a 2-of-3 multisig account
    // ============================================================================================

    await step(10, "a 2-of-3 payment is built and signed by two local keys, a member each", {}, function () {
      var account = phraseKey(phrase, 30);
      var members = [id.IdKey.generate(), id.IdKey.generate(), id.IdKey.generate()].map(remember);
      var register = id.IdBuilder.create(chain, fees, account.address(hrp), 1n).multisigRegister(2, members.map(function (member) { return member.publicKey; }));
      expectEqual(id.IdTransaction.decode(register.sign(account).bytes).summary(hrp).kind, "multisig-register", "the registration");
      var builder = id.IdBuilder.create(chain, fees, account.address(hrp), 2n, { signers: [0, 2] });
      var draft = builder.transfer([{ address: alice.address(hrp), amount: 1n }]);
      var first = draft.witness(0, members[0]);
      var second = draft.witness(2, members[2]);
      var transaction = draft.attach([first, second]);
      expectEqual(id.IdTransaction.decode(transaction.bytes).summary(hrp).signatureCount, 2, "signatures");
      expect(draft.summary.fee > id.IdBuilder.create(chain, fees, account.address(hrp), 2n).transfer([{ address: alice.address(hrp), amount: 1n }]).summary.fee, "two signatures cost more than one");
    });

    var multisig;
    var members;

    await step(10, "the account becomes 2 of 3 and pays with two member keys", { chain: true, needs: ["alice"], provides: "multisig" }, async function () {
      multisig = phraseKey(phrase, 30);
      members = [id.IdKey.generate(), id.IdKey.generate(), id.IdKey.generate()].map(remember);
      await fund(multisig.address(hrp), 300n * ROOT);
      await sendAndWait(multisig, function (builder) {
        return builder.multisigRegister(2, members.map(function (member) { return member.publicKey; }));
      });
      var record = (await details(multisig.address(hrp))).authentication;
      expectEqual(record.state, "multisig", "the authentication state");
      expectEqual(record.threshold, 2, "the threshold");
      expectEqual(record.members.length, 3, "the members");
      var amount = 5n * ROOT;
      var before = [await balance(multisig.address(hrp)), await balance(bob.address(hrp))];
      var sent = await sendAndWait(multisig, function (builder) {
        return builder.transfer([{ address: bob.address(hrp), amount: amount }]);
      }, { builder: { signers: [0, 2] }, signers: [[0, members[0]], [2, members[2]]] });
      var after = [await balance(multisig.address(hrp)), await balance(bob.address(hrp))];
      expectEqual(before[0] - after[0], amount + sent.draft.summary.fee, "the account's balance moved by");
      expectEqual(after[1] - before[1], amount, "the recipient's balance moved by");
    });

    await step(10, "a payment with one signature is refused", { chain: true, needs: ["multisig"] }, async function () {
      var before = await details(multisig.address(hrp));
      var sent = await send(multisig, function (builder) {
        return builder.transfer([{ address: bob.address(hrp), amount: 1n }]);
      }, { builder: { signers: [1] }, signers: [[1, members[1]]], allowRefusal: true });
      expectEqual(sent.accepted, false, "the node accepted one signature of a 2-of-3 account");
      expectEqual(refusalOf(sent), "witness_members", "the refusal");
      expectEqual((await details(multisig.address(hrp))).nonce, before.nonce, "the nonce after the refusal");
    });

    // ============================================================================================
    // Case 11: a vote
    // ============================================================================================

    await step(11, "the rules of a vote, on plain counts", {}, async function () {
      var builder = id.IdBuilder.create(chain, fees, alice.address(hrp), 1n);
      function entries(count, share) {
        var list = [];
        for (var i = 0; i < count; i += 1) {
          list.push({ validator: "validator" + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)), basisPoints: share });
        }
        return list;
      }
      expectEqual(builder.vote(entries(20, 500)).summary.kind, "vote", "20 entries of 500 basis points");
      expectEqual(builder.vote([]).summary.kind, "vote", "a withdrawal");
      var tooFew = await refused(function () {
        builder.vote(entries(19, 500));
      });
      var tooMany = await refused(function () {
        builder.vote(entries(54, 100));
      });
      var tooMuch = await refused(function () {
        builder.vote(entries(20, 501));
      });
      [
        ["19 entries (too few)", tooFew, "count_out_of_range"],
        ["54 entries (too many)", tooMany, "count_out_of_range"],
        ["20 entries of 501 basis points (a share over 500)", tooMuch, "vote_share_range"],
      ].forEach(function (verdict) {
        var error = verdict[1];
        expect(
          error !== undefined && error.code === "BuildRefused" && error.details && error.details.reason === verdict[2],
          "a vote of " + verdict[0] + " should be refused as " + verdict[2] + ", got " + (error === undefined ? "no refusal" : describeError(error)),
        );
      });
    });

    var voted;

    await step(11, "twenty validators at 500 basis points each: the node shows the vote", { chain: true, needs: ["alice"], provides: "vote" }, async function () {
      var listed = await relay.request("validatorList", { statuses: ["active"], page: { offset: 0, limit: 25 } });
      var names = listed.validators.map(function (entry) {
        return entry.name;
      });
      expect(names.length >= 20, "the node lists " + names.length + " active validators");
      voted = names.slice(0, 20).map(function (validator) {
        return { validator: validator, basisPoints: 500 };
      });
      await sendAndWait(alice, function (builder) {
        return builder.vote(voted);
      });
      var shown = (await details(alice.address(hrp))).vote;
      expect(shown !== undefined, "the account shows no vote");
      expectEqual(shown.length, 20, "entries in the vote");
      expect(shown.every(function (entry) { return entry.basis_points === 500; }), "every entry is 500 basis points");
      expect(same(shown.map(function (entry) { return entry.validator; }).sort(), voted.map(function (entry) { return entry.validator; }).sort()), "the validators voted for");
    });

    await step(11, "a validator account's vote is refused (validator_cannot_vote)", { chain: true, needs: ["vote"] }, async function () {
      var sent = await send(await fundedValidator(), function (builder) {
        return builder.vote(voted);
      }, { allowRefusal: true });
      expectEqual(sent.accepted, false, "the node accepted a vote of a validator");
      expectEqual(refusalOf(sent), "validator_cannot_vote", "the refusal");
    });

    // ============================================================================================
    // Case 12: history and the event stream
    // ============================================================================================

    await step(12, "the transactions of the earlier cases are in the indexer's search", { chain: true, needs: ["vote", "indexer"] }, async function () {
      // The search shows a transaction once the indexer has indexed its block: wait for the highest block of any
      // transaction the earlier cases sent (the tip when one of them has no block recorded) and for the tip as it
      // is now, so an indexer that has stalled behind the node fails here and does not pass.
      var wanted = await tip();
      for (var h = 0; h < state.sent.length; h += 1) {
        wanted = Math.max(wanted, state.sent[h].height === undefined ? 0 : state.sent[h].height);
      }
      await waitIndexed(wanted);
      var missing = [];
      for (var j = 0; j < state.sent.length; j += 1) {
        var hash = state.sent[j].hash;
        var found = await indexer.request("searchTransactions", { transaction: hash });
        var hit = found.transactions.some(function (entry) {
          return entry.transaction.transaction_identifier.hash === hash;
        });
        if (!hit) {
          missing.push(hash);
        }
      }
      expectEqual(missing.length, 0, "transactions the indexer does not show (" + missing.join(", ") + ")");
      return state.sent.length + " transactions found";
    });

    // ============================================================================================
    // Case 13: build in one instance, sign in another
    // ============================================================================================

    async function secondInstance(from, outputs, nonce, memoText, schedule) {
      schedule = schedule || fees;
      var builder = id.IdBuilder.create(chain, schedule, from.address(hrp), nonce, { memo: memoText });
      var draft = builder.transfer(outputs);
      var request = {
        network: networkJson,
        fees: schedule.toJSON(),
        sender: from.address(hrp),
        nonce: String(nonce),
        memo: memoText,
        outputs: outputs.map(function (o) { return { address: o.address, amount: String(o.amount) }; }),
        phrase: phrase,
        index: 0,
        expectedId: draft.id,
        expectedPayload: toHex(draft.signingPayload),
      };
      var answer = await ctx.signer(request);
      return { draft: draft, answer: answer };
    }

    await step(13, "the second instance rebuilds the draft, finds the same id and payload, and signs", {}, async function () {
      var outputs = [{ address: bob.address(hrp), amount: 7n }];
      var made = await secondInstance(alice, outputs, 1n, "two instances " + ctx.label);
      expectEqual(made.answer.id, made.draft.id, "the id the second instance made");
      expectEqual(made.answer.payload, toHex(made.draft.signingPayload), "the payload the second instance signed");
      var read = id.IdTransaction.decode(made.answer.hex).summary(hrp);
      expectEqual(read.id, made.draft.id, "the signed transaction's id");
      expectEqual(read.sender, alice.address(hrp), "the signer is the account");
      if (ctx.probe) {
        expectEqual(await ctx.probe(), false, "the signing instance reached the network");
      }
    });

    await step(13, "the first instance submits what the second signed", { chain: true, needs: ["alice"] }, async function () {
      var facts = await details(alice.address(hrp));
      var nonce = BigInt(facts.mempool_nonce) + 1n;
      var made = await secondInstance(alice, [{ address: bob.address(hrp), amount: 9n }], nonce, "two instances " + ctx.label, await nextFees());
      var before = await balance(bob.address(hrp));
      var answer = await relay.request("submit", { transactions: [made.answer.hex] });
      expect(answer.accepted.some(function (entry) { return entry.hash === made.draft.id; }), "the node did not accept the transaction the second instance signed");
      state.sent.push({ hash: made.draft.id, kind: "transfer", address: alice.address(hrp) });
      await until("the nonce to move", async function () {
        return BigInt((await details(alice.address(hrp))).nonce) >= nonce;
      });
      expectEqual((await balance(bob.address(hrp))) - before, 9n, "the recipient's balance moved by");
    });

    // ============================================================================================
    // Case 14: sign-in version 2
    // ============================================================================================

    var artifacts = {};

    await step(14, "a sign-in message is built, checked, signed on the checked path and refused on the plain path", {}, async function () {
      var key = phraseKey(devnetPhrase, 1);
      var origin = "https://validators.example";
      var now = new Date();
      var nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
      var message = id.IdSignIn.build(chain, {
        origin: origin,
        publicKey: key.publicKey,
        nonce: nonce,
        issuedAt: now,
        expiresAt: new Date(now.getTime() + 300000),
      });
      var expected = { origin: origin, publicKey: key.publicKey, address: key.address(hrp), now: now };
      var fields = id.IdSignIn.parse(chain, message, expected);
      expectEqual(fields.nonce, nonce, "the nonce read back");
      var signature = id.IdSignIn.sign(key, chain, message, { origin: origin, now: now });
      expectEqual(signature.publicKey, key.publicKey, "the public key of the signature");
      var plain = await refused(function () {
        return id.IdMessages.sign(key, chain, message);
      });
      expect(plain && plain.code === "InvalidArgument", "the plain path signed sign-in text, got " + describeError(plain));
      var otherOrigin = await refused(function () {
        return id.IdSignIn.sign(key, chain, message, { origin: "https://other.example", now: now });
      });
      expect(otherOrigin && otherOrigin.code === "InvalidSignIn" && otherOrigin.details.reason === "mismatch", "a challenge for another origin: " + describeError(otherOrigin));
      var later = await refused(function () {
        return id.IdSignIn.parse(chain, message, { origin: origin, publicKey: key.publicKey, address: key.address(hrp), now: new Date(now.getTime() + 301000) });
      });
      expect(later && later.code === "InvalidSignIn" && later.details.reason === "expired", "a lapsed challenge: " + describeError(later));
      var another = phraseKey(devnetPhrase, 2);
      var wrongIdentity = await refused(function () {
        return id.IdSignIn.parse(chain, message, { origin: origin, publicKey: another.publicKey, address: another.address(hrp), now: now });
      });
      expect(wrongIdentity && wrongIdentity.code === "InvalidSignIn", "a challenge for another account: " + describeError(wrongIdentity));
      var text = "e2e message " + ctx.label;
      var signed = id.IdMessages.sign(key, chain, text);
      artifacts = {
        label: ctx.label,
        network: networkJson,
        signIn: { message: message, origin: origin, now: now.toISOString(), nowMs: now.getTime(), signature: signature },
        message: { text: text, signature: signed },
      };
    });

    // ============================================================================================
    // Case 16: the endpoint
    // ============================================================================================

    await step(16, "the connection through the app-wiring endpoint reads the same chain and balance", { chain: true, needs: ["funded"] }, async function () {
      if (!env.endpoint) {
        throw new Skip("not set", "ICEROOT_E2E_ENDPOINT is not set");
      }
      var through = await id.IdRelay.connect(profile, env.endpoint, Object.assign({ headers: headers(env.endpointToken) }, ctx.connect));
      expectEqual(through.configuration.genesis_hash, env.genesisHash, "the genesis hash through the endpoint");
      var address = funder.address(hrp);
      var direct = await balance(address);
      var viaEndpoint = BigInt((await through.request("accountBalance", { address: address })).balances[0].value);
      expectEqual(viaEndpoint, direct, "the balance through the endpoint and directly");
      return "tip " + (await through.request("networkStatus", {})).current_block_identifier.index;
    });

    // ---- the end ----

    released.forEach(function (key) {
      try {
        key.release();
      } catch (error) {
        // A key released twice does nothing.
      }
    });
    if (relay) {
      try {
        report.tips.push({ at: "end", height: await tip() });
      } catch (error) {
        report.tips.push({ at: "end", error: describeError(error) });
      }
    }
    report.artifacts = artifacts;
    void flags;
    return tracker.finish();
  }

  globalThis.IceRootE2e = { run: run, recount: recount, createIndexedWaiter: createIndexedWaiter, TITLES: TITLES, PASS: PASS, FAIL: FAIL, NOT_RUN: NOT_RUN };
})();
