// The module handles behind the sessions of the ID entry, for the files that hand a session to the
// module (the wait for finality). A session keeps its handle private; it registers it here, and only
// the files of this package can read it back.

import type { IdIndexerSessionHandle, IdSessionHandle } from "./id-bindings.js";

const relays = new WeakMap<object, IdSessionHandle>();
const indexers = new WeakMap<object, IdIndexerSessionHandle>();

/** Records the handle of a relay's session. */
export function registerRelaySession(session: object, handle: IdSessionHandle): void {
  relays.set(session, handle);
}

/** Records the handle of an indexer's session. */
export function registerIndexerSession(session: object, handle: IdIndexerSessionHandle): void {
  indexers.set(session, handle);
}

/** The handle of a relay's session. */
export function relaySessionHandle(session: object): IdSessionHandle | undefined {
  return relays.get(session);
}

/** The handle of an indexer's session. */
export function indexerSessionHandle(session: object): IdIndexerSessionHandle | undefined {
  return indexers.get(session);
}
