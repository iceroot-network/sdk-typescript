/**
 * The node API client's transport and options.
 *
 * The client is sans-IO: the Rust crates build each request and decode each answer, and the host
 * performs the HTTP call through a transport with the signature of `fetch`. Tauri apps pass the
 * HTTP plugin's `fetch`, so requests leave from Rust.
 *
 * @module
 */

export type { Capabilities } from "./profiles.js";

/** A function with the signature of `fetch` that performs the SDK's HTTP requests. */
export type Transport = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** A request allowance: at most `requests` per `windowMs` milliseconds. */
export interface RateLimit {
  /** Requests allowed per window: a whole number from 1 to 2^32 - 1. */
  readonly requests: number;
  /** The window in milliseconds: a number from 1 to 2^31 - 1 (about 24.8 days). */
  readonly windowMs: number;
}

/** Options of `connect`. */
export interface ConnectOptions {
  /**
   * The transport; `globalThis.fetch` by default. The SDK asks it not to follow redirects
   * (`redirect: "manual"`, and `maxRedirections: 0` for the Tauri HTTP plugin's `fetch`) and skips
   * a relay that answers with one, so a request, its headers and its body reach the relays only.
   * A transport that follows redirects anyway sends them to the redirect's target. An answer
   * larger than 8 MiB is refused with `BadResponse` (the next relay is then asked): before any of
   * it is read when its `content-length` says so, and otherwise as soon as more than 8 MiB has
   * arrived, without reading further. The answer is read chunk by chunk from the response's
   * `body`, a web stream or any other async iterable of bytes (such as the Node.js stream of
   * `node-fetch`). Only a response with no such `body` (some fetch polyfills and custom
   * transports) is read whole with `arrayBuffer()` and checked afterwards, so only a transport
   * that gives the body in chunks keeps the bound before a whole answer is in memory.
   */
  readonly transport?: Transport;
  /**
   * Extra headers for every request, for a relay behind a proxy that needs a token. A name is an
   * HTTP token and a value is text of visible ASCII characters, spaces and tabs; `connect` refuses
   * anything else with `InvalidArgument`, naming the header and never showing its value.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * The request allowance to keep to: 100 requests per 60 seconds by default. A node allows each
   * client address 300 per 60 seconds unless its operator changed that. A request over the
   * allowance waits for its turn. `false` sends requests without a budget; HTTP 429 is still
   * retried with backoff.
   */
  readonly rateLimit?: RateLimit | false;
  /** Time allowed for one request, in milliseconds: a number from 1 to 2^31 - 1; 15,000 by default. */
  readonly timeoutMs?: number;
}
