# Devnet

A devnet is a private chain of the IceRoot network's own formats, started to develop against. The SDK has one profile, `id-devnet`. See the public [run-a-node guide](https://docs.iceroot.com/network/run-a-node/) for how a devnet is started; this page says what an application sees of one.

## The public devnet

The IceRoot network runs a public devnet that `profiles.idDevnet()` (without options) reaches. It is served over HTTPS with a public certificate, on the standard port:

| Service | Base URL |
|---|---|
| Node API (relay) | `https://api-devnet.iceroot.com/api` |
| Indexer | `https://api-devnet.iceroot.com/indexer/api` (the event stream is `GET /indexer/api/events`) |

The edge answers CORS for any origin and passes only `POST` and, for `api.json` and the event stream, `GET`; every other path is a 404. Public testnet (`api-testnet.iceroot.com`, `chain_id: 17668`) uses the same HTTPS layout with sealed genesis (`v0.1.0-testnet.1`) and bootstrap nodes live at height 1 ahead of block production on Friday, 11 December 2026 at 18:00 UTC. Mainnet (`api-mainnet.iceroot.com`) is planned for Friday, 5 February 2027 (subject to public testnet results and independent security audits). The older plain-HTTP addresses of the devnet, on ports 27669 and 27670, work for now and will be closed: switch to the HTTPS addresses.

## What a devnet is

| Fact | Value | Read it from |
|---|---|---|
| Addresses | Bech32m, prefix `tice` (the main network's is `ice`) | `chain.hrp` |
| Token | ROOT, 18 decimals (1 ROOT is `1000000000000000000n` base units) | `Root.parse`, `Root.format` |
| Keys | ML-DSA-65; accounts from a recovery phrase, validator keys from 32-byte seeds | `IdKey` |
| Blocks | 8 seconds, 53 validator seats | `networkConfiguration`, `networkStatus` |
| Votes | 20 to 53 entries, at most 500 basis points each, summing to 10,000; an empty vote withdraws | `IdBuilder.vote` |
| Names | 1 to 20 lowercase letters; a registration costs a surcharge | `checkName`, `IdBuilder.nameRegister` |
| Fees | A floor that follows the size and the signatures, set by the milestone in force | `FeeSchedule`, `networkFees` |
| Message signatures | ML-DSA-65 over the chain id, the genesis hash and the text | `IdMessages.sign` |

These values are for orientation. An application reads them from the SDK and from the node, because the milestones change them.

## The profile and the pin

<!-- sample: verified 0.1.0 -->
```ts
import { profiles } from "@iceroot-network/sdk/id";

// The relay URL is the node's origin plus the base path /api; the indexer has its own URL.
const profile = profiles.idDevnet({
  relays: [process.env["ICEROOT_RELAY"] ?? "https://api-devnet.iceroot.com/api"],
  chainId: process.env["ICEROOT_CHAIN_ID"],           // undefined on first contact
  genesisHash: process.env["ICEROOT_GENESIS_HASH"],   // undefined on first contact
});
console.log(profile.id, profile.chain);
```

A profile that carries the chain id and the genesis hash holds every relay and indexer to that chain: one of another chain is refused with `WrongChain` before anything it says is used. A profile without them pins the first relay it checks; keep what it pinned (`relay.session.pin`) and pass it back next time. A devnet that is reset has a new genesis, so the pinned profile refuses it: tell the holder the network changed, and pin again only with their consent.

## The development genesis and its public phrase

A devnet started from the development genesis funds three accounts and registers 53 validators, all derived from one public recovery phrase, `test/vectors/id/devnet-fixtures/devnet-phrase.txt` of the SDK repository. The accounts of that phrase are at `m/44'/1'/0'/0'/N'`:

| Index | Label | Holds |
|---|---|---|
| 0 | `team-placeholder-1` | a funded test account. The name is a fixed label in `devnet-seeds.json` and does not stand for a team allocation |
| 1 | `genesis-1` | a funded account |
| 2 | `genesis-2` | a funded account |
| 3 to 55 | the accounts of the 53 validators | the validators' own accounts; their consensus and node keys are the seeds in `devnet-seeds.json` |

The phrase is public: it protects nothing, on any network. Use it for tests and nowhere else. The [end-to-end run](e2e.md) drives a devnet with it.

## Check that a node answers

<!-- sample: plain -->
```sh
curl -s -X POST https://api-devnet.iceroot.com/api/network/list -H 'content-type: application/json' -d '{}'
```

The answer names the network (`iceroot-devnet`); the next call, `/network/configuration`, gives the chain id and the genesis hash to pin.

## Reading and writing

Reads go to the relay (`IdRelay`) and, for history and measurements, to the indexer (`IdIndexer`). A transaction is built with `IdBuilder`, signed, and sent with the relay's `submit` operation; once the account's confirmed nonce has reached its nonce, something in a block has used that nonce: this transaction, another one of the account, a swap with an offer the account signed, or a name claim for it. So look for its id in the blocks. The pages [The IceRoot chain's formats](id.md) and the [Node quickstart](quickstart/node.md) show each step.

## The asset release on a local devnet

A local devnet of Heartwood can switch the asset release on from its first block. Start it with the milestone entries below (the binary is Heartwood's `heartwood devnet`), and the five nodes answer on the addresses of the prefix you gave:

<!-- sample: plain -->
```sh
heartwood devnet --dir devnet init --validators 5 --address-prefix 127.28.113 --rounds-by-slot --fields-from \
  --milestone-entry 1:finality.rulesFrom=true \
  --milestone-entry 1:seedbed.assets=true --milestone-entry 1:seedbed.timeLocks=true \
  --milestone-entry 1:seedbed.htlc=true --milestone-entry 1:seedbed.swaps=true \
  --milestone-entry 1:timeLocks.maxEntries=256 --milestone-entry 1:timeLocks.minEntryWholeUnits=1 \
  --milestone-entry 1:htlc.minLockBlocks=10 \
  --milestone-entry '1:dynamicFees.addonBytes={"assetCreate":2400000,"assetMetadataUpdate":32000,"authorityPropose":32000,"authorityAccept":32000,"authorityCancel":32000,"authorityRenounce":32000,"timeLockTransfer":32000,"timeLockClaim":0,"htlcLock":32000,"htlcClaim":0,"htlcRefund":0,"swap":0,"assetExit":0}'
heartwood devnet --dir devnet start
```

`test/live/asset-release.mjs` then builds, signs and submits every user type of the release with the built package (`npm run build` first), checks the refusals that need a chain, and reads the history back:

<!-- sample: plain -->
```sh
ICEROOT_LIVE_RELAY=http://127.28.113.11:27669/api ICEROOT_LIVE_GENESIS_HASH=<genesis_hash of /network/configuration, asked after the start> \
  node test/live/asset-release.mjs
```

It takes about twenty minutes on a new devnet: the refund of a hash lock waits for the expiry to be final, and a time lock for its round to end. Run it once per devnet. It uses the accounts 0, 1 and 2 of the development genesis and keys of the fixture phrase from index 100 on. A fixture key below that index may already belong to a validator, and the node then refuses it as a second key (`key_in_use`). The validator operations are not part of this script: they are for desktop wallets, and the [end-to-end run](e2e.md) covers them.
