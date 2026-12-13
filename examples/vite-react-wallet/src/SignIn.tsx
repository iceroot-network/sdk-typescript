// src/SignIn.tsx
import { useEffect, useState } from "react";
import { IdSignIn, type IdKey } from "@iceroot-network/sdk/id";
import type { Session } from "./chain";

/** A sign-in request that a website sent: the origin is the one the browser attached to the message. */
interface Request {
  readonly origin: string;
  readonly message: string;
  readonly site: Window;
}

/**
 * Sign in to a website. The website opens this wallet in a window and talks to it with
 * `postMessage`:
 *
 *   { type: "iceroot.signin.identity" }              -> { type: "iceroot.signin.identity", publicKey, address }
 *   { type: "iceroot.signin.request", message }      -> { type: "iceroot.signin.signature", signature }
 *
 * The website needs the identity to build its challenge (`IdSignIn.build`); the wallet signs the
 * challenge only for the origin the browser reports for the message (`event.origin`), never for
 * a name that the holder or the message supplies. `IdSignIn.sign` checks the message against that
 * origin, this account and this chain before it signs.
 */
export function SignIn({ session, keyOf }: { session: Session; keyOf: IdKey }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [answer, setAnswer] = useState("");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    function onMessage(event: MessageEvent<unknown>) {
      // Only the window that opened this wallet is heard, and an opaque origin has no name to sign for.
      const site = window.opener as Window | null;
      if (site === null || event.source !== site || event.origin === "null") return;
      const data = event.data as { type?: unknown; message?: unknown } | null;
      if (data?.type === "iceroot.signin.identity") {
        site.postMessage(
          { type: "iceroot.signin.identity", publicKey: keyOf.publicKey, address: keyOf.address(session.chain.hrp) },
          { targetOrigin: event.origin },
        );
      } else if (data?.type === "iceroot.signin.request" && typeof data.message === "string") {
        setRequest({ origin: event.origin, message: data.message, site });
        setAnswer("");
        setProblem("");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [keyOf, session]);

  function sign() {
    if (request === null) return;
    try {
      const signed = IdSignIn.sign(keyOf, session.chain, request.message, { origin: request.origin, now: new Date() });
      request.site.postMessage({ type: "iceroot.signin.signature", signature: signed.signature }, { targetOrigin: request.origin });
      setAnswer(signed.signature);
      setProblem("");
      setRequest(null);
    } catch (error) {
      setAnswer("");
      setProblem(error instanceof Error ? error.message : "The message could not be signed.");
    }
  }

  return (
    <section>
      <h2>Sign in to a website</h2>
      {request === null ? (
        <p>No website is asking. A website opens this wallet and sends its request; the wallet names the website as the browser reports it.</p>
      ) : (
        <div className="notice">
          <p>
            <span className="mono">{request.origin}</span> asks you to sign in.
          </p>
          <textarea value={request.message} readOnly spellCheck={false} />
          <button onClick={sign}>Sign</button>
        </div>
      )}
      {answer !== "" && <p className="mono">{answer}</p>}
      {problem !== "" && <p role="alert">{problem}</p>}
    </section>
  );
}
