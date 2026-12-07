// src/SignIn.tsx
import { useState } from "react";
import { IdSignIn, type IdKey } from "@iceroot-network/sdk/id";
import type { Session } from "./chain";

export function SignIn({ session, keyOf }: { session: Session; keyOf: IdKey }) {
  const [message, setMessage] = useState("");
  const [origin, setOrigin] = useState("");
  const [answer, setAnswer] = useState("");
  const [problem, setProblem] = useState("");

  function sign() {
    try {
      // The origin is the website's own as the browser reports it; the SDK checks the message for it,
      // for this account and for this chain before it signs.
      const signed = IdSignIn.sign(keyOf, session.chain, message, { origin, now: new Date() });
      setAnswer(signed.signature);
      setProblem("");
    } catch (error) {
      setAnswer("");
      setProblem(error instanceof Error ? error.message : "The message could not be signed.");
    }
  }

  return (
    <section>
      <h2>Sign in to a website</h2>
      <label>
        Website origin
        <input type="text" value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder="https://validators.example" />
      </label>
      <label>
        Sign-in message
        <textarea value={message} onChange={(event) => setMessage(event.target.value)} spellCheck={false} />
      </label>
      <button onClick={sign} disabled={message === "" || origin === ""}>Sign</button>
      {answer !== "" && <p className="mono">{answer}</p>}
      {problem !== "" && <p role="alert">{problem}</p>}
    </section>
  );
}
