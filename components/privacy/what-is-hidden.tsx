/** Plain statement of what private mode hides and what it does not. Keep in sync with
 *  ../solperp-notes/privacy-full/STATUS.md; never claim more than the devnet proof shows. */
import { Card } from "@/components/ui";

export function WhatIsHidden() {
  return (
    <Card title="Private positions (MagicBlock · Private): what is hidden, and what is not">
      <ul className="list-disc space-y-2 pl-5 text-sm text-dim [&_b]:font-medium [&_b]:text-ink">
        <li><b>Hidden while the session runs:</b> each position&apos;s size, side, entry price, margin, liquidation price and profit, your free collateral during the session, and the details of every private trade. The private rollup (Intel TDX, attested) returns nothing to wallets that are not on your list.</li>
        <li><b>Who can see them:</b> you, your backup wallet (so a rescue always works), the liquidation keeper (so unsafe positions can still be closed), your 1-click session key, and up to 8 viewers you choose. Your profile&apos;s visibility setting fills the viewer list.</li>
        <li><b>Harder to link:</b> position accounts are not derived from your wallet, and with a session key your main wallet never creates or touches them.</li>
        <li><b>Still public:</b> that your wallet started and ended a private session and when; your trading account and deposits and withdrawals on Solana; that private transactions happened and when (their contents stay hidden).</li>
        <li><b>Public when you leave:</b> your net balance after the session and per-market pool and open-interest totals. Open positions can never be sent to Solana in plaintext; you must close them first.</li>
        <li><b>Emergency exception:</b> if your backup rescues you, the rescued positions are moved to Solana in plaintext so the backup can manage them.</li>
        <li><b>Trust:</b> privacy relies on MagicBlock&apos;s TEE hardware and operator. This is devnet software.</li>
      </ul>
    </Card>
  );
}
