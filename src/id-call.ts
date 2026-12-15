// One prepared call of the node API (version 2) and the forms it crosses in: the request to send,
// the response a host got, and the node's answer in its own field names. The sessions of the relay
// and of the indexer (id.ts, id-indexer.ts) prepare these.

import { InvalidArgument } from "./errors.js";
import { NodeError } from "./id-errors.js";
import { idCall, type IdCallHandle } from "./internal/id-bindings.js";
import type { Answer, Relays } from "./internal/http.js";
import { parse } from "./internal/bindings.js";
import { U16, uint } from "./internal/id-wire.js";

/** A request as the client writes it: a `POST` of a JSON body to `target` under the relay's base path. */
export interface IdRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly query: readonly (readonly [string, string])[];
  readonly body?: string;
  /** The path with its encoded query string, to append to the relay URL. */
  readonly target: string;
  readonly headers: readonly (readonly [string, string])[];
}

/** What a transport got back. */
export interface IdResponse {
  readonly status: number;
  /** The headers the client reads (`retry-after`, `x-block-height`); others are ignored. */
  readonly headers?: readonly (readonly [string, string])[];
  /** The body, as bytes or text. */
  readonly body: Uint8Array | string;
}

/** A node's answer in its own field names. The routes' answers are described by the specification's tables. */
export type IdAnswer = Readonly<Record<string, unknown>>;

/** The versions advertised by this server, absent when history negotiation is off. */
export interface IdNetworkOptions extends IdAnswer {
  readonly history_versions?: readonly number[];
}

export function pairsJson(headers: IdResponse["headers"]): string {
  return JSON.stringify(headers ?? []);
}

export function bodyBytes(body: Uint8Array | string): Uint8Array {
  return typeof body === "string" ? new TextEncoder().encode(body) : body;
}

/** One prepared call: the request to send and the decoder of its answer. */
export class IdCall<T = IdAnswer> {
  readonly #handle: IdCallHandle;
  /** The request to send. */
  readonly request: IdRequest;

  /** @internal */
  constructor(handle: IdCallHandle) {
    this.#handle = handle;
    this.request = Object.freeze(parse<IdRequest>(idCall(() => handle.request())));
  }

  /** `/network/list`: the name of the network a relay serves, the one thing to ask before a session exists. */
  static networkList(): IdCall<{ readonly network_identifiers: readonly { readonly blockchain: string; readonly network: string }[] }> {
    return new IdCall(idCall((module) => module.IdCall.networkList()));
  }

  /**
   * Decodes the answer a host got. A refusal is an error with its code: `RateLimited` (HTTP 429;
   * `details.retryAfterSeconds` when the node named a wait: send again once, never more),
   * `Node` (an error of the node's table, with its `retriable` flag), `WrongChain`,
   * `RelayNotChecked` or `BadResponse`.
   */
  decode(response: IdResponse): T {
    const body = bodyBytes(response.body);
    const status = uint(response.status, U16, "the status");
    return parse<T>(idCall(() => this.#handle.decode(status, pairsJson(response.headers), body)));
  }
}

// Only a checked session can negotiate. Keep the original serialized arguments so a retry
// cannot pick up mutations to a caller's block selector, filters or paging options.
interface HistorySession {
  prepare(operation: "networkOptions"): IdCall<IdNetworkOptions>;
}

const historyCalls = new WeakMap<IdCall<unknown>, { session: HistorySession; rebuild?: () => IdRequest }>();

/** @internal */
export function prepareIdCall<T>(session: HistorySession, operation: string, prepare: () => IdCallHandle): IdCall<T> {
  const build = () => new IdCall<T>(idCall(prepare));
  const call = build();
  if (operation === "networkOptions") {
    historyCalls.set(call, { session });
  } else if (operation === "block" || operation === "blockTransaction" || operation === "searchTransactions") {
    historyCalls.set(call, { session, rebuild: () => build().request });
  }
  return call;
}

/** @internal */
export function responseOf(answer: Answer): IdResponse {
  return { status: answer.status, headers: JSON.parse(answer.headers) as [string, string][], body: answer.body };
}

/** Send one read, sharing a single retry between rate limiting and history negotiation.
 * @internal
 */
export async function sendIdCall<T>(relays: Relays, url: string, session: HistorySession, call: IdCall<T>): Promise<T> {
  const history = historyCalls.get(call);
  if (history !== undefined && history.session !== session) {
    throw new InvalidArgument("prepare history and network options on the session that sends them");
  }
  // A caller can keep a prepared read across a downgrade or an options refresh. Use
  // the session's current version even if it has changed since preparation.
  const request = history?.rebuild?.() ?? call.request;
  let attempts = 0;
  try {
    return await relays.sendTo(url, request, (answer) => {
      attempts++;
      return call.decode(responseOf(answer));
    });
  } catch (error) {
    if (attempts !== 1 || history?.rebuild === undefined ||
        !(error instanceof NodeError) || error.historyRefusal !== "history_version_required") {
      throw error;
    }
    // Decode outside sendTo after the refusal. Every exchange spends the usual request
    // allowance, but a 429 during refresh or retry cannot start another attempt.
    const options = session.prepare("networkOptions");
    const advertised = options.decode(await relays.sendTo(url, options.request, responseOf));
    if (!advertised.history_versions?.includes(1)) {
      throw error;
    }
    return call.decode(await relays.sendTo(url, history.rebuild(), responseOf));
  }
}
