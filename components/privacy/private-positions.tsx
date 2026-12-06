"use client";
/** A wallet's private positions, read straight from the MagicBlock TEE with the VIEWER's own token.
 *  Members (the owner, backup, keeper and viewers the owner chose) see the numbers; everyone else gets
 *  null from the TEE and sees a placeholder. Nothing here goes through our server. */
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import { useApp } from "@/components/app-state";
import { PositionTable } from "@/components/positions";
import { Button, Card, Empty } from "@/components/ui";
import { fetchPositions, getProgram, traderPda, type Position } from "@/lib/perp";
import { teeConnection } from "@/lib/private-er";
import { delegationVenue } from "@/lib/privacy/venue";

export function PrivatePositions({ wallet }: { wallet: string }) {
  const { connection } = useConnection();
  const { me, priv } = useApp();
  const [isPrivate, setIsPrivate] = useState<boolean | null>(null);
  const [seen, setSeen] = useState<Position[] | null>(null);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      const venue = await delegationVenue(connection, traderPda(new PublicKey(wallet))).catch(() => null);
      if (!live) return;
      setIsPrivate(venue === "private");
      if (venue !== "private" || !priv.token) return setSeen(null);
      const list = await fetchPositions(getProgram(teeConnection(priv.token)), { owner: new PublicKey(wallet) }).catch(() => []);
      if (live) setSeen(list.filter((p) => p.size > 0));
    };
    void tick();
    const t = setInterval(tick, 10_000);
    return () => { live = false; clearInterval(t); };
  }, [connection, wallet, priv.token]);

  if (!isPrivate) return null;
  return (
    <Card title="Private positions" aside={<span className="rounded bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">MagicBlock · Private</span>}>
      {!priv.token ? (
        <div className="py-4 text-center">
          <p className="mb-4 text-sm text-dim">This wallet trades in a private rollup. If the owner shared positions with you, sign in to the rollup to see them.</p>
          {me && <Button tone="primary" disabled={priv.unlocking} onClick={() => priv.unlock()}>Sign in to the private rollup</Button>}
        </div>
      ) : seen === null ? <Empty>Loading from the private rollup…</Empty> : seen.length ? (
        <><PositionTable positions={seen} /><p className="mt-3 text-xs text-dim">{wallet === me ? "Only you, your backup, the keeper and your chosen viewers can see these." : "The owner shared these with your wallet. Nobody outside the owner's list can read them."}</p></>
      ) : (
        <div className="py-6 text-center" data-testid="private-hidden">
          <p className="font-medium">Private position — hidden on-chain</p>
          <p className="mt-2 text-sm text-dim">The private rollup returns nothing to your wallet. Only the owner and wallets they chose can see size, side, entry, margin and PnL.</p>
        </div>
      )}
    </Card>
  );
}
