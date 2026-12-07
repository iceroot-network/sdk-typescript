// src/Overview.tsx
import { useEffect, useState } from "react";
import { Root } from "@iceroot-network/sdk/id";
import { balanceOf, type Session } from "./chain";

export function Overview({ session, address }: { session: Session; address: string }) {
  const [balance, setBalance] = useState<bigint | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const read = () =>
      balanceOf(session, address).then(
        (value) => live && (setBalance(value), setFailed(false)),
        () => live && setFailed(true),
      );
    void read();
    const timer = setInterval(read, 8000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [session, address]);

  return (
    <section>
      <h2>Account</h2>
      <dl>
        <dt>Address</dt>
        <dd className="mono">{address}</dd>
        <dt>Balance</dt>
        <dd>{balance === null ? "..." : `${Root.format(balance, { maxFraction: 4 })} ROOT`}</dd>
      </dl>
      {failed && <p role="alert">The network is unavailable. Try again in a moment.</p>}
    </section>
  );
}
