// A model of the chain's node API and indexer for the harness's own tests: enough of the routes, and of
// the rules of a transfer, a name registration and a vote, that the live steps of cases.js run through
// the real client (IdRelay, IdIndexer) in a process. It is not a chain and proves nothing about the
// chain: it is there so that a mistake in the harness (a wrong name, a wrong wait, a wrong sum) is found
// before a run against a devnet. What it does not model (validators' keys, multisig, name claims, the
// event stream) makes those steps fail or not run in the tests, which do not ask for them.
//
// Every request a client makes counts; every third request a block is made from the pool.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT_UNIT = 10n ** 18n;
const ZERO = "0".repeat(64);

/** The model's transport: a function with the shape of `fetch`, and the state behind it. */
export function modelChain({ id, phrase, fixtures, seeds, genesisHash, indexerReadsPerBlock, indexerStopsAtLastTransaction }) {
  const read = (name) => JSON.parse(readFileSync(join(fixtures, name), "utf8"));
  const configuration = read("network-configuration.full-milestone.answer.json");
  const feesFixture = read("network-fees.answer.json");
  const schedule = id.FeeSchedule.fromNextBlockFees(feesFixture);
  const profile = id.profiles.idDevnet({ relays: ["http://relay.model/api"], chainId: String(configuration.chain_id), genesisHash });
  const chain = id.IdChain.load(profile, {
    name: configuration.network,
    chainId: configuration.chain_id,
    hrp: configuration.hrp,
    genesisHash,
    epoch: configuration.epoch,
    token: configuration.token,
    slip44: 1,
  });
  const hrp = chain.hrp;
  const accounts = new Map();
  const names = new Map();
  const votes = new Map();
  const terms = new Map();
  const events = [];
  const declarations = new Map();
  const network = { blockchain: "iceroot", network: "iceroot-devnet" };
  const blocks = [{ index: 1, hash: genesisHash, transactions: [] }];
  const pool = [];
  const model = { requests: 0, streams: 0, accounts, names, blocks, pool, refusals: [] };
  // The indexer follows the node at once, unless `indexerReadsPerBlock` says it takes that many status reads to
  // index one more block (Infinity: it never indexes another block). It then lags behind, as a real one does.
  // With `indexerStopsAtLastTransaction` it indexes no block after the last one that holds a transaction (it has
  // stalled there while the node goes on).
  let indexed = 1;
  let statusReads = 0;
  let lastTransactionBlock = 1;

  const hashOf = (index) => (index === 1 ? genesisHash : index.toString(16).padStart(64, "0"));
  const tipIdentifier = () => ({ index: blocks.at(-1).index, hash: blocks.at(-1).hash });
  const stamp = () => ({ block_identifier: tipIdentifier(), timestamp: 1767225600000 + blocks.at(-1).index * 8000 });
  const account = (address) => {
    if (!accounts.has(address)) {
      accounts.set(address, { balance: 0n, nonce: 0n, exists: false });
    }
    return accounts.get(address);
  };
  const pendingNonce = (address) => pool.filter((entry) => entry.sender === address).reduce((most, entry) => (entry.nonce > most ? entry.nonce : most), account(address).nonce);

  // The development genesis: three funded accounts and the 53 validators.
  const funded = [34_000_000n, 33_000_000n, 33_000_000n];
  funded.forEach((amount, index) => {
    const key = id.IdKey.fromPhrase(phrase, profile, { index });
    Object.assign(account(key.address(hrp)), { balance: amount * ROOT_UNIT, exists: true });
    key.release();
  });
  const validators = JSON.parse(seeds).validators.map((entry, index) => {
    const key = id.IdKey.fromPhrase(phrase, profile, { index: 3 + index });
    const address = key.address(hrp);
    key.release();
    names.set(entry.name, { holder: address, registration_height: 1, transfer_count: 0, last_claim_height: 0, validator: true });
    return { name: entry.name, address, status: "active", registration_height: 1, keys: { consensus: { key_id: ZERO, since_height: 1 }, node: { key_id: ZERO, since_height: 1 } }, ranking: { round: 1, rank: index + 1, seated: true, vote_weight: "0", voters: 0 } };
  });

  function mine() {
    const index = blocks.at(-1).index + 1;
    const block = { index, hash: hashOf(index), transactions: [] };
    for (const entry of pool.splice(0)) {
      const sender = account(entry.sender);
      const total = entry.fee + (entry.outputs ?? []).reduce((sum, output) => sum + output.amount, 0n);
      sender.balance -= total;
      sender.nonce = entry.nonce;
      sender.exists = true;
      for (const output of entry.outputs ?? []) {
        const recipient = account(output.address);
        recipient.balance += output.amount;
        recipient.exists = true;
      }
      if (entry.kind === "name-register") {
        names.set(entry.name, { holder: entry.sender, registration_height: index, transfer_count: 0, last_claim_height: 0, validator: false });
        sender.name = entry.name;
      }
      if (entry.kind === "share-declare") {
        terms.set(entry.sender, {
          share_basis_points: entry.operation.shareBasisPoints,
          interval_days: entry.operation.intervalDays,
          payout_address: entry.operation.payout,
          change_height: index,
        });
      }
      if (entry.kind === "vote") {
        votes.set(entry.sender, entry.entries);
      }
      if (entry.memo && validators.some((validator) => validator.address === entry.sender)) {
        const list = declarations.get(entry.sender) ?? [];
        let declared;
        try {
          declared = id.IdDeclaration.parse(entry.memo);
        } catch {
          declared = undefined;
        }
        list.push({
          block_identifier: { index, hash: hashOf(index) },
          timestamp: 1767225600000 + index * 8000,
          transaction_identifier: { hash: entry.id },
          memo: entry.memo,
          parsed: declared !== undefined,
          ...(declared ?? {}),
        });
        declarations.set(entry.sender, list);
      }
      block.transactions.push({
        transaction_identifier: { hash: entry.id },
        operations: [],
        metadata: {
          kind: "transaction",
          position: 0,
          format: 1,
          type_group: 1,
          type: 6,
          type_name: entry.kind.toUpperCase().replaceAll("-", "_"),
          nonce: String(entry.nonce),
          sender: entry.sender,
          fee: String(entry.fee),
          memo: entry.memo,
          size: 5400,
          body: { asset_id: ZERO },
          witness: [],
          confirmations: 1,
        },
      });
    }
    blocks.push(block);
    if (block.transactions.length > 0) {
      lastTransactionBlock = index;
    }
    const at = { index: block.index, hash: block.hash };
    events.push({ id: events.length + 1, name: "block.applied", data: { network_identifier: network, block_identifier: at, timestamp: 1767225600000 + index * 8000, number_of_transactions: block.transactions.length } });
    block.transactions.forEach((entry, position) => {
      events.push({
        id: events.length + 1,
        name: "transaction.applied",
        data: { network_identifier: network, block_identifier: at, transaction_identifier: entry.transaction_identifier, position, type_name: entry.metadata.type_name, sender: entry.metadata.sender },
      });
    });
  }

  function summaryOf(entry) {
    const operation = entry.operation ?? {};
    return {
      id: entry.id,
      kind: entry.kind,
      sender: entry.sender,
      nonce: entry.nonce,
      fee: entry.fee,
      memo: entry.memo,
      outputs: (operation.outputs ?? []).map((output) => ({ address: output.address, amount: output.amount })),
      name: operation.name,
      entries: operation.entries,
    };
  }

  function refusal(index, hash, code) {
    model.refusals.push(code);
    return {
      status: 422,
      body: { accepted: [], broadcast: [], excess: [], invalid: [{ index, transaction_identifier: { hash }, error: { code: 3000, message: "transaction_refused", retriable: false, details: { refusal: code } } }] },
    };
  }

  function submit(body) {
    const accepted = [];
    const invalid = [];
    body.transactions.forEach((submission, index) => {
      const transaction = id.IdTransaction.decode(submission.signed_transaction);
      const summary = transaction.summary(hrp);
      const entry = { ...summaryOf({ ...summary, operation: summary.operation }), operation: summary.operation };
      const sender = account(entry.sender);
      const floor = schedule.floor(summary.kind, transaction.bytes.length, summary.signatureCount);
      let code;
      if (summary.nonce !== pendingNonce(entry.sender) + 1n) code = "bad_nonce";
      else if (summary.fee < floor) code = "fee_too_low";
      else if (sender.balance < summary.fee + entry.outputs.reduce((sum, output) => sum + output.amount, 0n)) code = "insufficient_balance";
      else if (summary.kind === "name-register" && names.has(entry.name)) code = "name_taken";
      else if (summary.kind === "vote" && validators.some((validator) => validator.address === entry.sender)) code = "validator_cannot_vote";
      if (code) {
        model.refusals.push(code);
        invalid.push({ index, transaction_identifier: { hash: summary.id }, error: { code: 3000, message: "transaction_refused", retriable: false, details: { refusal: code } } });
      } else {
        pool.push({ ...entry, outputs: entry.outputs, entries: entry.entries, name: entry.name });
        accepted.push({ hash: summary.id });
      }
    });
    return { status: accepted.length > 0 ? 200 : 422, body: { accepted, broadcast: accepted, excess: [], invalid } };
  }

  function route(path, body) {
    switch (path) {
      case "/network/list":
        return { body: { network_identifiers: [{ blockchain: "iceroot", network: configuration.network }] } };
      case "/network/configuration":
        return { body: { ...configuration, genesis_hash: genesisHash } };
      case "/network/status": {
        const status = read("network-status.answer.json");
        const tip = tipIdentifier();
        return { body: { ...status, current_block_identifier: tip, sync_status: { ...status.sync_status, current_index: tip.index, target_index: tip.index } } };
      }
      case "/network/fees": {
        const answer = { ...feesFixture, ...stamp() };
        if (body.estimates) {
          answer.estimates = body.estimates.map((estimate) => {
            const fee = schedule.floor(estimate.operation.toLowerCase().replaceAll("_", "-"), estimate.size, estimate.signatures);
            return { operation: estimate.operation, size: estimate.size, signatures: estimate.signatures, fee_units: Number(fee / BigInt(feesFixture.fees.min_fee)), fee: String(fee) };
          });
        } else {
          delete answer.estimates;
        }
        return { body: answer };
      }
      case "/account/details": {
        const address = body.account_identifier.address;
        const state = account(address);
        const details = { ...stamp(), address, exists: state.exists, nonce: String(state.nonce), mempool_nonce: String(pendingNonce(address)), authentication: { state: state.exists ? "key" : "none" }, ever_validator: false };
        if (state.name) details.name = state.name;
        if (votes.has(address)) details.vote = votes.get(address).map((entry) => ({ validator: entry.validator, basis_points: entry.basisPoints }));
        return { body: details };
      }
      case "/account/balance": {
        const state = account(body.account_identifier.address);
        return { body: { ...stamp(), balances: [{ value: String(state.balance), currency: { symbol: "ROOT", decimals: 18, metadata: { asset_id: ZERO } } }], metadata: { nonce: String(state.nonce), exists: state.exists } } };
      }
      case "/transaction/submit":
        return submit(body);
      case "/block": {
        const wanted = body.block_identifier?.index ?? blocks.at(-1).index;
        const block = blocks.find((entry) => entry.index === wanted);
        if (!block) return { status: 404, body: { code: 4000, message: "block_not_found", retriable: false } };
        const template = read("block-two.answer.json").block;
        const own = block.transactions.map((entry, position) => ({ ...entry, metadata: { ...entry.metadata, position } }));
        return {
          body: {
            block: {
              ...template,
              block_identifier: { index: block.index, hash: block.hash },
              parent_block_identifier: { index: Math.max(block.index - 1, 1), hash: hashOf(Math.max(block.index - 1, 1)) },
              timestamp: 1767225600000 + block.index * 8000,
              transactions: [...own, template.transactions[0]],
              metadata: { ...template.metadata, number_of_transactions: own.length },
            },
          },
        };
      }
      case "/name": {
        const found = names.get(body.name);
        if (!found) return { status: 404, body: { code: 4000, message: "name_not_found", retriable: false } };
        return { body: { ...stamp(), name: { name: body.name, ...found } } };
      }
      case "/validator": {
        const found = validators.find((validator) => validator.name === body.validator_identifier?.name);
        if (!found) return { status: 404, body: { code: 4000, message: "validator_not_found", retriable: false } };
        return { body: { ...stamp(), validator: { ...found, ...(terms.has(found.address) ? { terms: terms.get(found.address) } : {}) } } };
      }
      case "/validator/list": {
        const offset = body.offset ?? 0;
        const limit = body.limit ?? 100;
        const page = validators.slice(offset, offset + limit);
        const answer = { ...stamp(), validators: page, total_count: validators.length };
        if (offset + page.length < validators.length) answer.next_offset = offset + page.length;
        return { body: answer };
      }
      case "/indexer/status": {
        const status = read("indexer-status.answer.json");
        const tip = tipIdentifier();
        statusReads += 1;
        if (indexerReadsPerBlock === undefined) {
          indexed = tip.index;
        } else if (indexed < tip.index && statusReads % indexerReadsPerBlock === 0) {
          indexed += 1;
        }
        if (indexerStopsAtLastTransaction) {
          indexed = Math.min(indexed, lastTransactionBlock);
        }
        const own = { index: indexed, hash: hashOf(indexed) };
        return { body: { ...status, genesis_hash: genesisHash, indexed_block_identifier: own, relay: { tip_index: tip.index, synced: true }, events: { oldest_id: 1, newest_id: tip.index } } };
      }
      case "/validator/declarations": {
        const found = validators.find((validator) => validator.name === body.validator_identifier?.name);
        const list = found ? declarations.get(found.address) ?? [] : [];
        return { body: { ...stamp(), ...(list.length > 0 ? { current: list.at(-1) } : {}), declarations: list, total_count: list.length } };
      }
      case "/validator/snapshot": {
        // The snapshot at the block asked for (the tip without one), ordered by name, a page at a time.
        const at = body.block_identifier?.index ?? blocks.at(-1).index;
        const ordered = [...validators].sort((a, b) => (a.name < b.name ? -1 : 1));
        const offset = body.offset ?? body.page?.offset ?? 0;
        const limit = body.limit ?? body.page?.limit ?? 100;
        const page = ordered.slice(offset, offset + limit).map((validator) => {
          const stated = (declarations.get(validator.address) ?? []).filter((entry) => entry.parsed).at(-1);
          return {
            name: validator.name,
            address: validator.address,
            status: validator.status,
            registration_height: validator.registration_height,
            rank: validator.ranking.rank,
            seated: validator.ranking.seated,
            seated_seconds: 0,
            vote_weight: "0",
            voters: 0,
            production: { forged: 0, assigned: 0 },
            ...(stated ? { declarations: { operator: stated.operator, host: stated.host, country: stated.country, complete: stated.complete === true } } : {}),
            self_funded_bp: 0,
          };
        });
        const answer = {
          block_identifier: { index: at, hash: hashOf(at) },
          timestamp: 1767225600000 + at * 8000,
          window_days: 30,
          seats: validators.length,
          block_time_seconds: 8,
          source: "indexer",
          validators: page,
          total_count: ordered.length,
        };
        if (offset + page.length < ordered.length) answer.next_offset = offset + page.length;
        return { body: answer };
      }
      case "/search/transactions": {
        const hits = blocks.flatMap((block) => block.transactions.filter((entry) => entry.transaction_identifier.hash === body.transaction_identifier?.hash).map((entry) => ({ block_identifier: { index: block.index, hash: block.hash }, transaction: entry })));
        return { body: { ...stamp(), transactions: hits, total_count: hits.length } };
      }
      default:
        return { status: 404, body: { code: 4000, message: "not_supported", retriable: false } };
    }
  }

  /** The event stream: a first connection starts at the newest event, a resumed one after the event named. */
  function stream(url, init) {
    const query = new URL(url).searchParams;
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    const named = headers["last-event-id"] ?? query.get("after");
    let sent = named === undefined || named === null ? events.length : Number(named);
    let timer;
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        if (query.has("epoch")) {
          controller.enqueue(encoder.encode(`event: hello\ndata: ${JSON.stringify({ epoch: "0123456789abcdef", oldest_id: 1, newest_id: events.length })}\n\n`));
        }
        const flush = () => {
          while (sent < events.length) {
            const event = events[sent];
            sent += 1;
            controller.enqueue(encoder.encode(`id: ${event.id}\nevent: ${event.name}\ndata: ${JSON.stringify(event.data)}\n\n`));
          }
        };
        flush();
        timer = setInterval(() => {
          mine();
          flush();
        }, 2);
      },
      cancel() {
        clearInterval(timer);
      },
    });
    model.streams += 1;
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }

  model.transport = async (url, init) => {
    model.requests += 1;
    if ((init.method ?? "GET") === "GET" && new URL(url).pathname.endsWith("/events")) {
      return stream(url, init);
    }
    if (model.requests % 3 === 0) {
      mine();
    }
    const path = new URL(url).pathname.replace(/^\/api/, "");
    const text = typeof init.body === "string" ? init.body : init.body === undefined ? "{}" : Buffer.from(init.body).toString("utf8");
    const body = JSON.parse(text);
    if (path === "/network/options") {
      const role = new URL(url).hostname === "indexer.model" ? "indexer" : "relay";
      return Response.json(read(`sealed-v1/options.unconfigured.${role}.json`));
    }
    if ("history_version" in body) {
      return Response.json(read("sealed-v1/error-unknown-field.json"), { status: 400 });
    }
    const answer = route(path, body);
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "Content-Type": "application/json" } });
  };
  model.mine = mine;
  model.refusal = refusal;
  return model;
}
