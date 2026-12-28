# Quickstart: Next.js explorer or portal

Next.js 15 apps use the SDK in two places: server code (route handlers and server components) with the Node build, and client components with the web build. This page builds a validators page read on the server, an address search box checked in the browser, and the server side of a wallet sign-in.

An application can use a Rust backend to read the network. In that setup the Next.js side needs no SDK for reads: the backend uses the [Rust SDK](rust-backend.md) and Next.js keeps proxying its API. Use this page for what runs in Next.js itself: client-side checks, and server routes where there is no Rust backend.

Requirements: Node.js 22 or later, Next.js 15 with the App Router, and a devnet (see [Devnet](../devnet.md)).

## 1. Install and configure

<!-- sample: pending; needs: release-tarball -->
```sh
npm install https://github.com/iceroot-network/sdk-typescript/releases/download/v0.1.0/iceroot-network-sdk-0.1.0.tgz
```

Keep the SDK out of the server bundle, so Node loads its Node build and `.wasm` files directly:

<!-- sample: verified 0.1.0 -->
```ts
// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@iceroot-network/sdk"],
};
export default nextConfig;
```

If the app sends a Content Security Policy header, add `'wasm-unsafe-eval'` to `script-src` for pages whose client components load the SDK.

## 2. One connection for server code

Route handlers that use the SDK run on the Node.js runtime, never the Edge runtime. Share one connection per server process, held to the chain your deployment pins:

<!-- sample: verified 0.1.0 -->
```ts
// lib/iceroot.server.ts
// Server code only: import it from route handlers and server components.
import { IdChain, IdRelay, profiles } from "@iceroot-network/sdk/id";

export interface Connection {
  readonly relay: IdRelay;
  readonly chain: IdChain;
}

let connection: Promise<Connection> | null = null;

export function iceroot(): Promise<Connection> {
  connection ??= (async () => {
    const url = process.env["ICEROOT_RELAY"] ?? "https://api-devnet.iceroot.com/api";
    const profile = profiles.idDevnet({
      relays: [url],
      ...(process.env["ICEROOT_CHAIN_ID"] ? { chainId: process.env["ICEROOT_CHAIN_ID"] } : {}),         // pin the devnet in deployment settings
      ...(process.env["ICEROOT_GENESIS_HASH"] ? { genesisHash: process.env["ICEROOT_GENESIS_HASH"] } : {}),
    });
    const relay = await IdRelay.connect(profile, url);
    const live = relay.configuration;
    const chain = IdChain.load(profile, {
      name: live.network,
      chainId: Number(live.chain_id),
      hrp: live.hrp,
      genesisHash: live.genesis_hash,
      epoch: live.epoch,
      token: live.token,
      slip44: 1,
    });
    return { relay, chain };
  })().catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** JSON cannot hold bigint: send base units as decimal strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));
}
```

## 3. A server route: validators

<!-- sample: verified 0.1.0 -->
```ts
// app/api/validators/route.ts
import { IceRootError } from "@iceroot-network/sdk";
import { iceroot } from "../../../lib/iceroot.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { relay, chain } = await iceroot();
    const list = await relay.request("validatorList", { statuses: ["active"], page: { offset: 0, limit: 100 } });
    return Response.json(
      { data: list["validators"], meta: { network: chain.summary.name } },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const code = error instanceof IceRootError ? error.code : "Unexpected";
    return Response.json({ error: { code, message: "The network is unavailable. Please try again." } }, { status: 503 });
  }
}
```

A server component can call `iceroot()` the same way and render the list directly. A list of many validators is read page after page with the `page` argument (`offset`, `limit`); the answer's `next_offset` names the next page.

## 4. A client component: address search

Client components load the chain's module with `initId()`. Here a search box tells an address from a block height or a validator name, without a request:

<!-- sample: verified 0.1.0 -->
```tsx
// components/Search.tsx
"use client";
import { useEffect, useState } from "react";
import { IdAddress, initId } from "@iceroot-network/sdk/id";

export function Search({ onSearch }: { onSearch: (kind: "address" | "height" | "name", value: string) => void }) {
  const [ready, setReady] = useState(false);
  const [text, setText] = useState("");
  useEffect(() => {
    void initId().then(() => setReady(true));
  }, []);
  function isAddress(value: string): boolean {
    try {
      IdAddress.bytes("tice", value);   // a refusal is InvalidAddress, with the reason in details.reason
      return true;
    } catch {
      return false;
    }
  }
  function submit() {
    const value = text.trim();
    if (/^\d+$/.test(value)) return onSearch("height", value);
    if (ready && isAddress(value)) return onSearch("address", value);
    onSearch("name", value.toLowerCase());
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Address, block height or validator" />
    </form>
  );
}
```

The prefix is the chain's: `tice` on a devnet, `ice` on the main network. Read it from the connection (`chain.hrp`) where you can, and pass it down.

## 5. Wallet sign-in: the server's side

The server builds a single-use challenge with `IdSignIn.build`. The wallet checks it with `IdSignIn.parse` and signs it with `IdSignIn.sign`, which checks the requesting page's origin and the account. When the signed answer comes back, the server checks the message again with `IdSignIn.parse` and compares the nonce with the one it issued. The WebAssembly module does not verify ML-DSA-65 signatures (the verifier would add about 600,000 bytes to the module): the signature itself is verified by the [Rust SDK](rust-backend.md), in the backend that already serves your API, or by a small service of its own.

<!-- sample: verified 0.1.0 -->
```ts
// lib/signin.server.ts
// Server code only.
import { randomBytes } from "node:crypto";
import { IdSignIn } from "@iceroot-network/sdk/id";
import { iceroot } from "./iceroot.server";

const ORIGIN = process.env["PUBLIC_ORIGIN"] ?? "";   // for example https://validators.example

export async function issueChallenge(publicKey: string) {
  const { chain } = await iceroot();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + 5 * 60_000);
  const message = IdSignIn.build(chain, { origin: ORIGIN, publicKey, nonce: randomBytes(32).toString("hex"), issuedAt, expiresAt });
  // Store { message, publicKey, expiresAt } under a random challenge id, bound to this browser, usable once.
  return { message, network: chain.summary.name, expiresAt: expiresAt.toISOString() };
}

/** Checks the stored message again and returns its nonce, to compare with the one issued. */
export async function checkMessage(stored: { message: string; publicKey: string; address: string }) {
  const { chain } = await iceroot();
  const fields = IdSignIn.parse(chain, stored.message, { origin: ORIGIN, publicKey: stored.publicKey, address: stored.address, now: new Date() });
  return fields.nonce;
}
```

<!-- sample: verified 0.1.0 -->
```ts
// app/api/auth/challenge/route.ts
import { IceRootError } from "@iceroot-network/sdk";
import { issueChallenge } from "../../../../lib/signin.server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { publicKey?: unknown } | null;
  const publicKey = body?.publicKey;
  if (typeof publicKey !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(publicKey)) {
    return Response.json({ error: "Send a public key as hexadecimal text." }, { status: 400 });
  }
  try {
    return Response.json(await issueChallenge(publicKey), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof IceRootError && error.code === "InvalidPublicKey") {
      return Response.json({ error: "This public key cannot sign in here." }, { status: 400 });
    }
    // The network does not answer, or this server's own settings (PUBLIC_ORIGIN, the pinned chain) are wrong.
    return Response.json({ error: "Sign-in is not available. Please try again." }, { status: 503 });
  }
}
```

Keep the usual protections around the check: bind the challenge to the browser, store the exact message, consume it once, expire it after five minutes, and rate-limit.

## 6. Check it

Run `npm run dev` (Turbopack) and `npm run build && npm start` (webpack): both must load the SDK. Open `/api/validators`: the response lists the devnet's active validators in rank order, with vote weights as decimal strings.
