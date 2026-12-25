// Replays the specification vectors of the IceRoot chain's formats (the classes I01, I02, I03,
// I07, I09, I10 and I14 under test/vectors/id) through `@iceroot-network/sdk/id`, and builds,
// signs and decodes three transactions in any JavaScript context.
//
// A classic script with no imports, like legacy-checks.js. It defines one global,
// IceRootIdChecks, whose run(ctx) resolves to a report instead of throwing:
//
//   ctx.sdk     the package's root (for profiles)
//   ctx.id      the package's id entry point
//   ctx.files   the text of the vector files by name: I01 ... I14, "phrase", "seeds" and "native"
//               (the native Rust results of test/vectors/wasm-native-id.json)
//
// What it compares, record by record:
//   - I02 tx_encode: for each of the 11 types the SDK builds, the transaction id, the unsigned
//     bytes, the length and the signature count of the draft the SDK makes from the record's
//     fields; the transaction made by attaching the record's stored witness entries equals the
//     stored bytes; Heartwood's decoder reads those bytes with the same id, kind, fee and nonce.
//     (Signatures of ML-DSA-65 are hedged, so a signature the SDK makes cannot equal a stored one.)
//   - I03: the signing payloads of the stored transactions, and the name-transfer messages.
//   - I01 addresses, I07 name verdicts, I09 fee floors, I10 ceremony ids, I14 amounts.
//   - the three transactions of the native results: the draft the module builds equals the one
//     native Rust builds (id, unsigned bytes, signing payload, fee, floor, length), and the
//     transaction signed in the module decodes in Heartwood's decoder as what it was built as.
//   - the rest of the surface, with plain values: a key from the platform's generator, a proof of
//     possession for each role (inside the transactions that carry them), a ceremony from a chain,
//     an authorization's currency, the chain's identity and address checks.
//
// The report's `signed` lists every transaction the module signed (hex, with the phrase account
// that signs it or the ceremony it is under). scripts/check-id-signatures.mjs hands the list to
// native Rust, which verifies each signature and each proof of possession with Heartwood's
// verifier: the signatures made in WebAssembly are checked there, not only decoded.

(function () {
  "use strict";

  var GENESIS = "5c97bf2648551e10290801149f85a3fdd5c874d9dc2b1522e834152fb2e6b0f5";
  var BUILT = [
    "TRANSFER",
    "BURN",
    "VOTE",
    "SECOND_KEY_REGISTER",
    "KEY_ROTATE",
    "MULTISIG_REGISTER",
    "NAME_REGISTER",
    "NAME_CLAIM",
    "SHARE_DECLARE",
    "VALIDATOR_REGISTER",
    "VALIDATOR_UPDATE",
  ];
  var EXPECTED_BUILT = {
    BURN: 1,
    KEY_ROTATE: 1,
    MULTISIG_REGISTER: 1,
    NAME_CLAIM: 1,
    NAME_REGISTER: 2,
    SECOND_KEY_REGISTER: 1,
    SHARE_DECLARE: 1,
    TRANSFER: 8,
    VALIDATOR_REGISTER: 6,
    VALIDATOR_UPDATE: 2,
    VOTE: 2,
  };

  function records(text) {
    return text
      .trim()
      .split("\n")
      .slice(1)
      .map(function (line) {
        return JSON.parse(line);
      });
  }

  function hexToBytes(hex) {
    var bytes = new Uint8Array(hex.length / 2);
    for (var i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return bytes;
  }

  function bytesToHex(bytes) {
    return Array.prototype.map
      .call(bytes, function (byte) {
        return byte.toString(16).padStart(2, "0");
      })
      .join("");
  }

  async function sha256Hex(bytes) {
    return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  }

  function utf8(hex) {
    return new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(hex));
  }

  // The validator's own builders are in the Node build only: the browser's builds (the web entry and
  // the classic scripts) have none, and refuse the proofs of a validator's keys.
  // What the stored vectors hold without the validator's transactions: no genesis transaction is built
  // (the genesis block registers validators) and 13 signing payloads are compared.
  var VALIDATOR_TYPES = ["SHARE_DECLARE", "VALIDATOR_REGISTER", "VALIDATOR_UPDATE"];
  var GENESIS_WITHOUT_VALIDATORS = 0;
  var COMPARED_WITHOUT_VALIDATORS = 13;

  async function run(ctx) {
    var id = ctx.id;
    var sdk = ctx.sdk;
    var validators = typeof id.IdBuilder.prototype.validatorRegister === "function";
    var failures = [];
    var tally = {};
    var signed = [];
    var profile = sdk.profiles.idDevnet({ relays: ["http://127.0.0.1:4003/api"] });

    function count(name, by) {
      tally[name] = (tally[name] || 0) + (by === undefined ? 1 : by);
    }

    function show(value) {
      return JSON.stringify(value, function (_key, item) {
        return typeof item === "bigint" ? item.toString() : item;
      });
    }

    function equal(label, actual, expected) {
      if (show(actual) !== show(expected)) {
        failures.push(label + ": " + show(actual) + " is not " + show(expected));
        return false;
      }
      return true;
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

    function chainFor(genesisHash) {
      return id.IdChain.load(profile, {
        name: "iceroot-devnet",
        chainId: 27668,
        hrp: "tice",
        genesisHash: genesisHash,
        epoch: "2026-01-01T00:00:00Z",
        token: { symbol: "ROOT", decimals: 18 },
        slip44: 1,
      });
    }

    // ---- the draft of an I02 record's fields ------------------------------------------------

    function draftOf(chain, fields, under) {
      var kind = fields.type_name;
      if (BUILT.indexOf(kind) < 0) {
        return undefined;
      }
      var body = fields.body;
      var sender = chain.addressText(fields.sender);
      var options = {
        memo: utf8(fields.memo_hex),
        fee: { kind: "unchecked", amount: BigInt(fields.fee) },
        signers: fields.witness.map(function (entry) {
          return entry.member;
        }),
      };
      var builder =
        under.ceremony === undefined
          ? id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender, fields.nonce, options)
          : id.IdBuilder.forCeremony(under.ceremony, sender, fields.nonce, options);
      var proven = function (entry) {
        return { publicKey: entry.public_key, proof: entry.proof };
      };
      switch (kind) {
        case "TRANSFER":
          return builder.transfer(
            body.outputs.map(function (line) {
              return { address: chain.addressText(line.recipient), amount: BigInt(line.amount) };
            }),
          );
        case "BURN":
          return builder.burn(BigInt(body.amount));
        case "VOTE":
          return builder.vote(
            body.votes.map(function (entry) {
              return { validator: entry.validator, basisPoints: entry.basis_points };
            }),
          );
        case "SECOND_KEY_REGISTER":
          return builder.secondKeyRegister(proven(body));
        case "KEY_ROTATE":
          return builder.keyRotate(body.target === 0 ? "account" : "second", proven(body));
        case "MULTISIG_REGISTER":
          return builder.multisigRegister(
            body.threshold,
            body.members.map(function (member) {
              return member.public_key;
            }),
          );
        case "NAME_REGISTER":
          return builder.nameRegister(body.name);
        case "NAME_CLAIM": {
          var authorization = id.NameAuthorization.create(chain, {
            name: body.name,
            holder: chain.addressText(body.holder),
            claimant: sender,
            holderNonce: body.holder_nonce,
            expiry: body.expiry,
          }).withEntries(
            body.authorization.map(function (entry) {
              return { member: entry.member, signature: entry.signature };
            }),
          );
          return builder.nameClaim(authorization, body.holder_nonce, "1");
        }
        case "SHARE_DECLARE":
          if (!validators) {
            return undefined;
          }
          return builder.shareDeclare(body.share_basis_points, body.interval_days, chain.addressText(body.payout));
        case "VALIDATOR_REGISTER":
          if (!validators) {
            return undefined;
          }
          return builder.validatorRegister(body.name === "" ? undefined : body.name, proven(body.keys[0]), proven(body.keys[1]));
        case "VALIDATOR_UPDATE":
          if (!validators) {
            return undefined;
          }
          return builder.validatorUpdate(body.role === 2 ? "consensus" : "node", proven(body));
        default:
          return undefined;
      }
    }

    function storedWitness(fields) {
      return fields.witness.map(function (entry) {
        var witness = { member: entry.member, signature: entry.signature };
        if (typeof entry.public_key === "string") {
          witness.publicKey = entry.public_key;
        }
        return witness;
      });
    }

    var i02 = records(ctx.files.I02);
    var i03 = records(ctx.files.I03);

    // The ceremony id each genesis transaction was signed under, from I03.
    var ceremonies = new Map();
    i03.forEach(function (record) {
      if (record.op === "tx_signing_message" && record.note.indexOf("ceremony id as context") >= 0) {
        ceremonies.set(record.input.t, record.input.context);
      }
    });
    var firstChain = chainFor(GENESIS);

    // ---- I02: the transactions the SDK builds are the stored bytes ---------------------------

    var built = {};
    var inGenesis = 0;
    var stored = new Map();
    i02.forEach(function (record) {
      if (record.op !== "tx_encode") {
        return;
      }
      stored.set(record.output.t, record);
      var fields = record.input.fields;
      var output = record.output;
      var ceremonyId = ceremonies.get(output.t);
      var under = ceremonyId === undefined ? {} : { ceremony: id.IdCeremony.fromId(firstChain, ceremonyId) };
      var draft = draftOf(firstChain, fields, under);
      if (draft === undefined) {
        return;
      }
      inGenesis += ceremonyId === undefined ? 0 : 1;
      var note = "I02 " + record.note;
      equal(note + " (id)", draft.id, output.txid);
      equal(note + " (unsigned bytes)", bytesToHex(draft.unsignedBytes), output.u);
      equal(note + " (length)", draft.summary.length, output.length);
      equal(note + " (signatures)", draft.summary.signatureCount, output.signatures);
      var signed = draft.attach(storedWitness(fields));
      equal(note + " (stored witness attached)", signed.hex, output.t);
      var read = id.IdTransaction.decode(hexToBytes(output.t));
      equal(note + " (decoded bytes)", read.hex, signed.hex);
      var summary = read.summary("tice");
      equal(note + " (decoded id)", summary.id, output.txid);
      equal(note + " (decoded kind)", summary.kind, fields.type_name.toLowerCase().replace(/_/g, "-"));
      equal(note + " (decoded fee)", summary.fee, fields.fee);
      equal(note + " (decoded nonce)", summary.nonce, fields.nonce);
      built[fields.type_name] = (built[fields.type_name] || 0) + 1;
    });
    var expectedTypes = Object.keys(EXPECTED_BUILT).filter(function (name) { return validators || VALIDATOR_TYPES.indexOf(name) < 0; });
    equal("I02 transactions built by type", Object.keys(built).sort().map(function (name) { return [name, built[name]]; }), expectedTypes.sort().map(function (name) { return [name, EXPECTED_BUILT[name]]; }));
    equal("I02 transactions of the genesis block", inGenesis, validators ? 5 : GENESIS_WITHOUT_VALIDATORS);
    count("I02 transactions", Object.keys(built).reduce(function (sum, name) { return sum + built[name]; }, 0));

    // ---- I03: signing payloads and the name-transfer message ---------------------------------

    var compared = 0;
    var genesisPayloads = 0;
    i03.forEach(function (record) {
      if (record.op !== "tx_signing_message") {
        return;
      }
      var source = stored.get(record.input.t);
      if (source === undefined) {
        return;
      }
      var ceremonyId = ceremonies.get(record.input.t);
      var chain = chainFor(ceremonyId === undefined ? record.input.context : GENESIS);
      var under = ceremonyId === undefined ? {} : { ceremony: id.IdCeremony.fromId(firstChain, ceremonyId) };
      var draft = draftOf(chain, source.input.fields, under);
      if (draft === undefined) {
        return;
      }
      equal("I03 " + record.note + " (id)", draft.id, record.output.txid);
      equal("I03 " + record.note + " (payload)", bytesToHex(draft.signingPayload), record.output.message);
      compared += 1;
      genesisPayloads += ceremonyId === undefined ? 0 : 1;
    });
    equal("I03 signing payloads compared", [compared, genesisPayloads], validators ? [22, 5] : [COMPARED_WITHOUT_VALIDATORS, GENESIS_WITHOUT_VALIDATORS]);
    count("I03 signing payloads", compared);

    var messages = 0;
    i03.forEach(function (record) {
      if (record.op !== "name_transfer_signing_message") {
        return;
      }
      var input = record.input;
      var chain = chainFor(input.context);
      var authorization = id.NameAuthorization.create(chain, {
        name: input.name,
        holder: chain.addressText(input.holder),
        claimant: chain.addressText(input.recipient),
        holderNonce: input.holder_nonce,
        expiry: input.expiry,
      });
      equal("I03 " + record.note, bytesToHex(authorization.message), record.output.message);
      messages += 1;
    });
    equal("I03 name-transfer messages", messages, 4);

    // ---- I01: addresses in both directions, the refusals in order ----------------------------

    var addresses = { encoded: 0, parsed: 0, refused: 0, keys: 0 };
    records(ctx.files.I01).forEach(function (record) {
      var input = record.input;
      if (record.op === "address_text_encode") {
        equal("I01 " + record.note, id.IdAddress.text(input.prefix, input.address), record.output.text);
        addresses.encoded += 1;
      } else if (record.op === "address_text_parse") {
        var error;
        var bytes;
        try {
          bytes = bytesToHex(id.IdAddress.bytes(input.network_prefix, input.text));
        } catch (caught) {
          error = caught;
        }
        if (record.output.refusal !== undefined) {
          if (error === undefined) {
            failures.push("I01 " + record.note + ": expected a refusal");
          } else {
            equal("I01 " + record.note + " (code)", error.code, "InvalidAddress");
            equal("I01 " + record.note + " (reason)", error.details.reason, record.output.refusal);
          }
          addresses.refused += 1;
        } else {
          equal("I01 " + record.note, error === undefined ? bytes : String(error), record.output.address);
          if (input.network_prefix === "tice") {
            equal("I01 " + record.note + " (chain parse)", bytesToHex(firstChain.parseAddress(input.text)), record.output.address);
            count("chain.parseAddress");
          }
          addresses.parsed += 1;
        }
      } else if (record.op === "address_from_key") {
        equal("I01 " + record.note + " (ice)", id.IdAddress.ofPublicKey("ice", input.public_key), record.output.text_mainnet);
        equal("I01 " + record.note + " (tice)", id.IdAddress.ofPublicKey("tice", input.public_key), record.output.text_other);
        addresses.keys += 1;
      }
    });
    equal("I01 counts", [addresses.encoded, addresses.keys, addresses.parsed + addresses.refused], [22, 36, 53]);
    count("I01 records", addresses.encoded + addresses.keys + addresses.parsed + addresses.refused);

    // ---- I07: the name lists judge every record ----------------------------------------------

    var names = { accepted: 0, refused: 0 };
    records(ctx.files.I07).forEach(function (record) {
      if (record.op !== "name_syntax") {
        return;
      }
      var verdict;
      if (typeof record.input.text !== "string") {
        verdict = "bad_name";
      } else {
        try {
          id.checkName(1, record.input.text);
        } catch (error) {
          verdict = error.details.reason;
        }
      }
      if (record.output.refusal !== undefined) {
        equal("I07 " + record.note, verdict, record.output.refusal);
        names.refused += 1;
      } else {
        equal("I07 " + record.note + " (accepted)", verdict === "bad_name", false);
        names.accepted += 1;
      }
    });
    equal("I07 counts", [names.accepted, names.refused], [36, 42]);
    count("I07 records", names.accepted + names.refused);

    // ---- I09: the fee floor of every record --------------------------------------------------

    var floors = { judged: 0, unmakable: 0 };
    records(ctx.files.I09).forEach(function (record) {
      if (record.op !== "fee_floor") {
        return;
      }
      var input = record.input;
      var operation = input.operation === undefined ? "TRANSFER" : input.operation;
      var values = function (addon) {
        return { minFee: input.min_fee, witnessAllowance: input.allowance, addonBytes: addon };
      };
      var schedule;
      try {
        var surcharge = {};
        surcharge[operation] = input.addon_bytes;
        try {
          schedule = id.FeeSchedule.fromValues(values(surcharge));
        } catch (error) {
          // A burn and a resignation have no surcharge to set.
          if (error.details.problem !== "no-surcharge") {
            throw error;
          }
          equal("I09 " + record.note + " (no surcharge)", input.addon_bytes, 0);
          schedule = id.FeeSchedule.fromValues(values({}));
        }
      } catch (error) {
        // A surcharge above 2^40 is no milestone value; the record's verdict is the floor's overflow.
        equal("I09 " + record.note + " (verdict)", record.output.refusal, "amount_overflow");
        floors.unmakable += 1;
        floors.judged += 1;
        return;
      }
      var floor;
      var error;
      try {
        floor = schedule.floor(operation.toLowerCase().replace(/_/g, "-"), input.length, input.signatures);
      } catch (caught) {
        error = caught;
      }
      if (record.output.refusal !== undefined) {
        equal("I09 " + record.note + " (refusal)", error === undefined ? "none" : error.code, "InvalidFee");
      } else {
        equal("I09 " + record.note, error === undefined ? floor : String(error), record.output.fee);
      }
      floors.judged += 1;
    });
    equal("I09 counts", [floors.judged, floors.unmakable], [80, 1]);
    count("I09 records", floors.judged);

    // ---- I10: the ceremony id of every record ------------------------------------------------

    var ceremonyIds = { made: 0, refused: 0 };
    records(ctx.files.I10).forEach(function (record) {
      if (record.op !== "ceremony_id") {
        return;
      }
      var input = record.input;
      var ceremony;
      var error;
      try {
        ceremony = id.IdCeremony.derive({
          chainId: input.chain_id,
          hrp: "tice",
          networkName: input.network_name,
          epochSeconds: input.epoch,
          nonce: input.nonce,
        });
      } catch (caught) {
        error = caught;
      }
      if (record.output.refusal !== undefined) {
        equal("I10 " + record.note + " (refused)", error !== undefined, true);
        ceremonyIds.refused += 1;
      } else {
        equal("I10 " + record.note, ceremony === undefined ? String(error) : ceremony.id, record.output.ceremony_id);
        ceremonyIds.made += 1;
      }
    });
    equal("I10 counts", [ceremonyIds.made, ceremonyIds.refused], [13, 2]);
    count("I10 records", ceremonyIds.made + ceremonyIds.refused);

    // ---- I14: amounts and asset ids ----------------------------------------------------------

    var amounts = { parsed: 0, formatted: 0, assets: 0 };
    records(ctx.files.I14).forEach(function (record) {
      var input = record.input;
      var outcome = function (f) {
        try {
          return { value: f() };
        } catch (error) {
          return { error: error };
        }
      };
      if (record.op === "amount_text_parse") {
        var read = outcome(function () { return id.Root.checkBaseUnits(input.text); });
        if (record.output.refusal !== undefined) {
          equal("I14 " + record.note + " (code)", read.error === undefined ? "none" : read.error.code, "InvalidAmount");
        } else {
          equal("I14 " + record.note, read.value === undefined ? String(read.error) : read.value, record.output.amount);
        }
        amounts.parsed += 1;
      } else if (record.op === "amount_text_format") {
        equal("I14 " + record.note, id.Root.checkBaseUnits(input.amount), record.output.text);
        // The text is the decimal text of the number, and the display form reads back as the amount.
        equal("I14 " + record.note + " (decimal text)", BigInt(input.amount).toString(), record.output.text);
        equal("I14 " + record.note + " (display form)", id.Root.parse(id.Root.format(BigInt(input.amount))), BigInt(input.amount));
        amounts.formatted += 1;
      } else if (record.op === "asset_id_parse") {
        var asset = outcome(function () { return id.Root.checkAssetId(input.text); });
        if (record.output.refusal !== undefined) {
          equal("I14 " + record.note + " (code)", asset.error === undefined ? "none" : asset.error.code, "InvalidAsset");
        } else {
          equal("I14 " + record.note, asset.value === "ROOT", record.output.is_root);
        }
        amounts.assets += 1;
      }
    });
    equal("I14 counts", [amounts.parsed, amounts.formatted, amounts.assets], [39, 17, 12]);
    count("I14 records", amounts.parsed + amounts.formatted + amounts.assets);
    equal("ROOT amounts in display form", [id.Root.parse("1.5"), id.Root.parse("0.000000000000000001"), id.Root.format(1500000000000000000n), id.Root.format(1234567890123456789n, { maxFraction: 2, grouping: true })], [1500000000000000000n, 1n, "1.5", "1.23"]);

    // ---- keys from the development phrase and seeds ------------------------------------------

    var native = JSON.parse(ctx.files.native);
    var seeds = JSON.parse(ctx.files.seeds);
    var phrase = ctx.files.phrase.trim();
    var keys = [];
    for (var index = 0; index < 3; index++) {
      var key = id.IdKey.fromPhrase(phrase, profile, { account: 0, index: index });
      keys.push(key);
      var expected = native.accounts[index];
      equal("account " + index + " (path)", key.path, expected.path);
      equal("account " + index + " (address)", key.address("tice"), expected.address);
      equal("account " + index + " (address bytes)", key.addressBytes, expected.addressBytes);
      equal("account " + index + " (key id)", key.keyId, expected.keyId);
      equal("account " + index + " (node id)", key.nodeId, expected.nodeId);
      equal("account " + index + " (public key)", await sha256Hex(key.publicKeyBytes), expected.publicKeySha256);
      var seed = hexToBytes(seeds.accounts[index].seed);
      var fromSeed = id.IdKey.fromSeed(seed);
      equal("account " + index + " (seed key)", fromSeed.publicKey, key.publicKey);
      equal("account " + index + " (seed wiped)", Array.prototype.every.call(seed, function (byte) { return byte === 0; }), true);
      var givenAgain = null;
      try { id.IdKey.fromSeed(seed).release(); } catch (error) { givenAgain = error; }
      equal("account " + index + " (a wiped seed is refused)", givenAgain && givenAgain.code + " " + givenAgain.details.reason, "InvalidSeed wiped");
      fromSeed.release();
      count("accounts");
    }
    seeds.validators.slice(0, 3).forEach(function (validator) {
      var accountKey = id.IdKey.fromSeed(hexToBytes(validator.account));
      var phraseKey = id.IdKey.fromPhrase(phrase, profile, { account: 0, index: parseInt(validator.accountPath.split("/").pop(), 10) });
      equal("validator " + validator.name + " (account key)", accountKey.publicKey, phraseKey.publicKey);
      var consensus = id.IdKey.fromSeed(hexToBytes(validator.consensus));
      var node = id.IdKey.fromSeed(hexToBytes(validator.node));
      equal("validator " + validator.name + " (distinct keys)", new Set([accountKey.publicKey, consensus.publicKey, node.publicKey]).size, 3);
      [accountKey, phraseKey, consensus, node].forEach(function (held) { held.release(); });
      count("validator keys");
    });

    // ---- the three transactions: built as native Rust built them, signed, decoded -------------

    var chain = chainFor(native.network.genesisHash);
    for (var n = 0; n < native.builds.length; n++) {
      var build = native.builds[n];
      var scenario = build.scenario;
      var signer = keys[scenario.sender];
      var label = scenario.name;
      var builder = id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), signer.address("tice"), scenario.nonce, scenario.options);
      var draft;
      if (scenario.kind === "transfer") {
        draft = builder.transfer(
          scenario.outputs.map(function (line) {
            return { address: line.address, amount: BigInt(line.amount) };
          }),
        );
      } else if (scenario.kind === "name-register") {
        draft = builder.nameRegister(scenario.nameToRegister);
      } else {
        draft = builder.vote(scenario.entries);
      }
      equal(label + " (id)", draft.id, build.id);
      equal(label + " (unsigned bytes)", bytesToHex(draft.unsignedBytes), build.unsignedHex);
      equal(label + " (signing payload)", bytesToHex(draft.signingPayload), build.signingPayload);
      equal(label + " (payload in summary)", draft.summary.signingPayload, build.signingPayload);
      equal(label + " (fee)", draft.summary.fee, build.fee);
      equal(label + " (fee floor)", draft.summary.feeFloor, build.feeFloor);
      equal(label + " (length)", draft.summary.length, build.length);
      equal(label + " (signatures)", draft.summary.signatureCount, build.signatureCount);
      equal(label + " (members)", draft.summary.members, build.members);

      var transaction = draft.sign(signer);
      signed.push({ label: label, hex: transaction.hex, account: scenario.sender, ceremony: null });
      var again = draft.sign(signer);
      equal(label + " (signed id)", transaction.id, build.id);
      equal(label + " (signed length)", transaction.bytes.length, build.length);
      equal(label + " (a second signing keeps the id)", again.id, build.id);
      count(transaction.hex === again.hex ? "signatures equal on a second signing" : "signatures hedged");

      // Heartwood's decoder reads the bytes the module signed.
      var decoded = id.IdTransaction.decode(transaction.bytes);
      var summary = decoded.summary("tice");
      equal(label + " (decoded id)", decoded.id, build.id);
      equal(label + " (decoded kind)", summary.kind, scenario.kind);
      equal(label + " (decoded sender)", summary.sender, signer.address("tice"));
      equal(label + " (decoded nonce)", summary.nonce, scenario.nonce);
      equal(label + " (decoded fee)", summary.fee, build.fee);
      equal(label + " (decoded memo)", summary.memo, scenario.options.memo === undefined ? "" : scenario.options.memo);
      equal(label + " (decoded carried key)", summary.carriedKey, scenario.nonce === "1");
      equal(label + " (decoded length)", summary.length, build.length);
      if (scenario.kind === "transfer") {
        equal(label + " (decoded outputs)", summary.operation.outputs.map(function (line) { return [line.address, line.amount.toString()]; }), scenario.outputs.map(function (line) { return [line.address, line.amount]; }));
      } else if (scenario.kind === "name-register") {
        equal(label + " (decoded name)", summary.operation.name, scenario.nameToRegister);
      } else {
        equal(label + " (decoded votes)", summary.operation.entries, scenario.entries);
      }
      count("transactions signed and decoded");
    }

    // ---- the rest of the surface, with plain values -------------------------------------------

    // A key from the platform's generator signs; its transaction carries the key and is checked
    // natively against it.
    var made = id.IdKey.generate();
    var sibling = id.IdKey.generate();
    var third = id.IdKey.generate();
    equal("a generated key (address bytes)", bytesToHex(chain.parseAddress(made.address("tice"))), made.addressBytes);
    equal("a generated key differs from another", made.publicKey !== sibling.publicKey, true);
    var generatedBuilder = id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), made.address("tice"), 1n);
    var generatedDraft = generatedBuilder.burn(5n);
    var generatedTx = generatedDraft.sign(made);
    equal("a generated key signs (id)", generatedTx.id, generatedDraft.id);
    equal("a generated key signs (carried key)", id.IdTransaction.decode(generatedTx.bytes).summary("tice").carriedKey, true);
    signed.push({ label: "burn by a generated key", hex: generatedTx.hex, account: null, ceremony: null });
    count("generated keys signed");

    // A proof of possession for each role, inside the transaction that carries it.
    var sender1 = id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), made.address("tice"), 1n);
    var proofs = [
      ["second", sender1.secondKeyRegister(sender1.prove("second", sibling))],
      ["account (rotation)", sender1.keyRotate("account", sender1.prove("account", sibling))],
      ["second (rotation)", sender1.keyRotate("second", sender1.prove("second", sibling))],
    ];
    if (validators) {
      proofs.push(["consensus (update)", sender1.validatorUpdate("consensus", sender1.prove("consensus", sibling))]);
      proofs.push(["node (update)", sender1.validatorUpdate("node", sender1.prove("node", sibling))]);
    } else {
      // A browser build has no validator function: no builder of one, and no proof of a validator's key.
      ["shareDeclare", "validatorRegister", "validatorUpdate", "validatorResign"].forEach(function (name) {
        equal("the browser's builder has no " + name, typeof sender1[name], "undefined");
      });
      ["consensus", "node"].forEach(function (role) {
        var refused = refusal("a proof for the validator's " + role + " key", function () {
          sender1.prove(role, sibling);
        });
        if (refused !== undefined) {
          equal("a proof for the " + role + " key (code)", refused.code, "InvalidArgument");
        }
      });
    }
    proofs.forEach(function (entry) {
      var proof = sender1.prove(entry[0].split(" ")[0], sibling);
      equal("a proof (" + entry[0] + ") is a signature of the key's size", [proof.publicKey.length, proof.proof.length > 0], [3904, true]);
      var tx = entry[1].sign(made);
      equal("a proof (" + entry[0] + ") reads back", id.IdTransaction.decode(tx.bytes).id, entry[1].id);
      signed.push({ label: "proof of the role " + entry[0], hex: tx.hex, account: null, ceremony: null });
      count("proofs");
    });

    // An account that already holds a name registers without one: the draft, the signed transaction and its bytes
    // all show an empty name, as the node's view does.
    if (validators) {
      var proven = [sender1.prove("consensus", sibling), sender1.prove("node", third)];
      var named = sender1.validatorRegister("alpha", proven[0], proven[1]).preview("tice", made).detail;
      equal("a registration with a name shows it", [named.kind, named.name], ["validator-register", "alpha"]);
      var unnamed = sender1.validatorRegister(undefined, proven[0], proven[1]);
      var unnamedTx = unnamed.sign(made);
      [
        ["draft", unnamed.preview("tice", made)],
        ["signed transaction", unnamedTx.summary("tice")],
        ["transaction read back", id.IdTransaction.decode(unnamedTx.bytes).summary("tice")],
      ].forEach(function (entry) {
        equal("a registration without a name (" + entry[0] + ")", entry[1].detail, {
          kind: "validator-register",
          name: "",
          consensusKeyId: named.consensusKeyId,
          nodeKeyId: named.nodeKeyId,
        });
      });
    }

    // Both proofs of a validator's registration, in the genesis block under the ceremony.
    var ceremonyNonce = "09".repeat(32);
    var ceremony = id.IdCeremony.forChain(chain, ceremonyNonce);
    var genesis = id.IdBuilder.forCeremony(ceremony, made.address("tice"), 1n);
    if (validators) {
      var registration = genesis.validatorRegister("alpha", genesis.prove("consensus", sibling), genesis.prove("node", third));
      signed.push({ label: "validator registration in the genesis block", hex: registration.sign(made).hex, account: null, ceremony: ceremony.id });
      count("proofs", 2);
    }

    // The ceremony of a chain is the ceremony its fields derive.
    var derived = id.IdCeremony.derive({
      chainId: chain.summary.chainId,
      hrp: "tice",
      networkName: chain.summary.name,
      epochSeconds: chain.summary.epochSeconds,
      nonce: ceremonyNonce,
    });
    equal("IdCeremony.forChain equals IdCeremony.derive", ceremony.id, derived.id);
    equal("IdCeremony.fromId reads the id back", id.IdCeremony.fromId(chain, ceremony.id).id, ceremony.id);

    // An authorization holds while the holder's nonce is unchanged and the height is below the expiry.
    var lapse = id.NameAuthorization.create(chain, {
      name: "alice",
      holder: keys[0].address("tice"),
      claimant: keys[1].address("tice"),
      holderNonce: 5n,
      expiry: 100,
    });
    lapse.checkCurrent(5n, 99n);
    count("authorization checks");
    [
      ["a holder's nonce that moved on", 6n, 99n, "stale-authorization"],
      ["a height at the expiry", 5n, 100n, "authorization-expired"],
    ].forEach(function (entry) {
      var error = refusal(entry[0], function () {
        lapse.checkCurrent(entry[1], entry[2]);
      });
      if (error !== undefined) {
        equal(entry[0] + " (code)", error.code, "BuildRefused");
        equal(entry[0] + " (problem)", error.details.problem, entry[3]);
      }
      count("authorization checks");
    });

    // The chain's identity: its own values hold, another stored chain's genesis hash is refused.
    chain.checkIdentity("27668", native.network.genesisHash);
    var otherChain = refusal("the genesis hash of another chain", function () {
      chain.checkIdentity("27668", "745c690eeb2919b8eb82643a220ac49d880e8765d9bc134aa88ca69e0c7d30eb");
    });
    if (otherChain !== undefined) {
      equal("the genesis hash of another chain (code)", otherChain.code, "ChainMismatch");
    }
    var otherId = refusal("the id of another chain", function () {
      chain.checkIdentity("27669", native.network.genesisHash);
    });
    if (otherId !== undefined) {
      equal("the id of another chain (code)", otherId.code, "ChainMismatch");
    }
    equal("chain.parseAddress reads an account's address", bytesToHex(chain.parseAddress(native.accounts[0].address)), native.accounts[0].addressBytes);
    equal("chain.addressText writes it back", chain.addressText(native.accounts[0].addressBytes), native.accounts[0].address);
    var foreign = refusal("an address of another prefix", function () {
      chain.parseAddress(id.IdAddress.text("ice", native.accounts[0].addressBytes));
    });
    if (foreign !== undefined) {
      equal("an address of another prefix (code)", foreign.code, "InvalidAddress");
    }

    // A schedule serialized with JSON.stringify makes the same schedule again.
    var first = id.FeeSchedule.firstMilestone();
    var again = id.FeeSchedule.fromValues(JSON.stringify(first));
    equal("a fee schedule round trip", again.toJSON(), first.toJSON());
    equal("a fee schedule round trip (floor)", again.floor("transfer", 5426, 1), first.floor("transfer", 5426, 1));
    count("fee schedule round trips");

    made.release();
    sibling.release();
    third.release();

    // ---- ordinary refusals of well-formed requests -------------------------------------------

    var sender = keys[1];
    var plain = id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender.address("tice"), 1n);
    var recipient = [{ address: keys[2].address("tice"), amount: 1n }];
    var floorDraft = plain.transfer(recipient);
    var low = refusal("a fee below the floor", function () {
      id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender.address("tice"), 1n, {
        fee: { kind: "exact", amount: floorDraft.summary.feeFloor - 1n },
      }).transfer(recipient);
    });
    if (low !== undefined) {
      equal("a fee below the floor (code)", low.code, "FeeBelowFloor");
      equal("a fee below the floor (floor)", low.details.floor, floorDraft.summary.feeFloor.toString());
    }
    var zero = refusal("nonce zero", function () {
      id.IdBuilder.create(chain, id.FeeSchedule.firstMilestone(), sender.address("tice"), 0n).burn(1n);
    });
    if (zero !== undefined) {
      equal("nonce zero (problem)", zero.details.problem, "nonce-zero");
    }
    var reserved = refusal("a name on the reserved list", function () {
      id.checkName(1, "admin");
    });
    if (reserved !== undefined) {
      equal("a name on the reserved list (code)", reserved.code, "InvalidName");
    }
    var released = id.IdKey.fromPhrase(phrase, profile, { account: 0, index: 1 });
    var releasedDraft = plain.burn(1n);
    released.release();
    equal("a released key keeps its address", released.address("tice"), sender.address("tice"));
    var gone = refusal("signing with a released key", function () {
      releasedDraft.sign(released);
    });
    if (gone !== undefined) {
      equal("signing with a released key (code)", gone.code, "KeyReleased");
    }
    // Whole numbers that do not fit the integer an argument is read as are refused, not wrapped.
    [
      ["a member past 255", function () { plain.burn(1n).witness(256, sender); }],
      ["a negative member", function () { plain.burn(1n).witness(-1, sender); }],
      ["a fractional member", function () { plain.burn(1n).witness(1.5, sender); }],
      ["a length past 2^32 - 1", function () { id.FeeSchedule.firstMilestone().floor("transfer", 5426 + 4294967296, 1); }],
      ["a name list version past 2^32 - 1", function () { id.checkName(4294967297, "abc"); }],
    ].forEach(function (entry) {
      var error = refusal(entry[0], entry[1]);
      if (error !== undefined) {
        equal(entry[0] + " (code)", error.code, "InvalidArgument");
      }
    });
    count("ordinary refusals", 10);

    keys.forEach(function (held) {
      held.release();
    });

    return { ok: failures.length === 0, failures: failures.slice(0, 20), failureCount: failures.length, tally: tally, signed: signed };
  }

  globalThis.IceRootIdChecks = { run: run };
})();
