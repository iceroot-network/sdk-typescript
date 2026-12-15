// A relay and an indexer backed by the pinned Core responses. The two captures have different
// genesis blocks. Supply each identity in the existing configuration example at connection time.
export async function historyServer(id, recorded, role, configured = true) {
  const indexer = role === "indexer";
  const base = `http://127.0.0.1:${indexer ? 4004 : 4003}/api`;
  const read = (file) => recorded(`sealed-v1/${file}.json`);
  const original = async (n) => {
    const capture = await recorded(`sealed-v1/unchanged-off/api-${n}`);
    return capture.slice(capture.indexOf("\n") + 1);
  };
  const config = JSON.parse(await recorded("network-configuration.answer.json"));
  const status = JSON.parse(await read("indexer-status.sealing"));
  if (indexer && configured) {
    config.genesis_hash = status.genesis_hash;
    config.ceremony_id = status.ceremony_id;
  } else if (!indexer) {
    config.genesis_hash = JSON.parse(await original(2)).genesis_block_identifier.hash;
  }

  const server = { configured, sealed: true, sent: [] };
  const transport = async (url, init) => {
    const path = url.slice(base.length);
    const body = JSON.parse(init.body);
    server.sent.push({ path, body: init.body, version: body.history_version });
    const reply = async (name, status = 200) => new Response(await read(name), { status });
    if (path === "/network/configuration") return new Response(JSON.stringify(config));
    if (path === "/indexer/status") return server.configured ? reply("indexer-status.sealing") : new Response(await recorded("indexer-status.answer.json"));
    if (path === "/network/options") return reply(`options.${server.configured ? "history" : "unconfigured"}.${role}`);
    const search = path === "/search/transactions";
    const prefix = search ? "error-search-" : "error-";
    if (!server.configured) {
      if ("history_version" in body) return reply(prefix + "unknown-field", 400);
      if (search) return new Response(await recorded("indexer-search-transactions.answer.json"));
      if (path === "/block") return new Response(await original(7));
      if (path === "/block/transaction") return new Response(await original(8));
    } else {
      if (body.history_version !== 1) return reply(prefix + "history-version-required", 400);
      if (search) {
        if (!server.sealed) return reply("search.full-negotiated");
        return reply(body.transaction_identifier ? "search.sealed" : "search.mixed");
      }
      if (path === "/block") {
        if (indexer) return reply(server.sealed ? "block.mixed" : "block.mixed-full");
        return reply(server.sealed ? "block.sealed" : "block.full-negotiated");
      }
      if (path === "/block/transaction") {
        if (indexer) return reply("block-transaction.sealed-unknown-size");
        return reply(server.sealed ? "block-transaction.sealed" : "block-transaction.full-negotiated");
      }
    }
    throw new Error(`unexpected route ${path}`);
  };
  const profile = id.profiles.idDevnet({ relays: [base], chainId: String(config.chain_id), genesisHash: config.genesis_hash });
  const client = indexer ? id.IdIndexer : id.IdRelay;
  server.client = await client.connect(profile, base, { transport, network: config.network, rateLimit: false });
  server.sent.length = 0;
  return server;
}

// This step uses the same WebAssembly entry as the rest of each run, including in Chromium.
export async function replayHistory(id, recorded) {
  const relay = await historyServer(id, recorded, "relay", false);
  const indexer = await historyServer(id, recorded, "indexer");
  const args = { block: { index: 2 }, includeRaw: true };
  await relay.client.request("networkOptions");
  const original = (await relay.client.request("block", { ...args, historyVersion: 1 })).block;
  if (relay.sent.at(-1).version !== undefined) throw new Error("unadvertised history version");
  relay.configured = true;
  const sealed = (await relay.client.request("block", args)).block;
  const first = id.readActivity(sealed.transactions[0]);
  if (first.witnessStatus !== "sealed" || first.id !== id.readActivity(original.transactions[0]).id ||
      !id.isBlockLevel(sealed.transactions[1])) throw new Error("sealed block differs from original");
  const lookup = await relay.client.request("blockTransaction", {
    block: sealed.block_identifier, transaction: first.id, includeRaw: true,
  });
  if (lookup.transaction.metadata.raw !== undefined) throw new Error("signed bytes on a sealed transaction");
  try {
    id.IdTransaction.decode(lookup.transaction);
    throw new Error("sealed transaction decoded as signed");
  } catch (error) {
    if (!(error instanceof id.SealedTransaction)) throw error;
  }
  const search = await indexer.client.request("searchTransactions", { minBlock: 2 });
  const rows = search.transactions.map(({ transaction }) => id.readActivity(transaction));
  if (rows.map((row) => row.witnessStatus).join() !== "sealed,full,sealed,sealed" ||
      rows[0].size !== null || rows[2].size !== null || rows[3].carriedKey === undefined) {
    throw new Error("mixed page lost witness or size information");
  }
  if (indexer.sent.map(({ path }) => path).join() !== "/search/transactions,/network/options,/search/transactions" ||
      indexer.sent[0].version !== undefined || indexer.sent[2].version !== 1) throw new Error("indexer negotiation");
  return "original relay, sealed block and lookup, mixed indexer page";
}
