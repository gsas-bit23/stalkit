/** Timelocked admin changes (programs/solperp propose_change / apply_change / cancel_change).
 *  pnpm tsx scripts/admin-changes.ts            lists pending proposals and when each can be applied
 *  pnpm tsx scripts/admin-changes.ts --apply    applies every proposal whose delay has passed (anyone may)
 *  pnpm tsx scripts/admin-changes.ts --cancel <kind>   withdraws one (admin): delays | validators | keeper | admin | maxPriceAge:<market>
 *  An admin handover (`adminChange.admin`) is applied by the new admin, e.g. as a Squads multisig transaction. */
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import * as perp from "../lib/perp";
import { deployer, ix, program, send } from "./lib";

const describe = perp.describeAdminChange;

export const pending = () => perp.fetchAdminChanges(program);

/** Proposes `change` unless the same one is already pending. Returns a line for the log. */
export async function proposeOnce(change: perp.AdminChange) {
  const have = await program.account.proposal.fetchNullable(perp.proposalPda(change));
  if (have) return `already proposed (${describe(have.change as perp.AdminChange)}), ready ${new Date(have.readyAt.toNumber() * 1000).toISOString()}`;
  const sig = await send(`propose ${describe(change)}`, [ix.proposeChange(deployer.publicKey, change)], deployer);
  return `proposed ${describe(change)}; can be applied after ${perp.ADMIN_DELAY / 3600} h (${sig})`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: a } = parseArgs({ options: { apply: { type: "boolean" }, cancel: { type: "string" } } });
  const { admin } = await program.account.protocol.fetch(perp.PROTOCOL);
  const now = Math.floor(Date.now() / 1000);
  const list = await pending();
  if (!list.length) console.log("no pending admin changes");
  for (const p of list) {
    const ready = p.readyAt <= now;
    console.log(`${ready ? "READY  " : "waiting"} ${describe(p.change)} (from ${new Date(p.readyAt * 1000).toISOString()})`);
    if (a.apply && ready && !("admin" in p.change)) await send(`apply ${describe(p.change)}`, [ix.applyChange(admin, p.change)], deployer);
    if (a.cancel && (perp.changeKind(p.change) === a.cancel || `maxPriceAge:${"maxPriceAge" in p.change ? p.change.maxPriceAge.market : ""}` === a.cancel)) {
      await send(`cancel ${describe(p.change)}`, [ix.cancelChange(deployer.publicKey, p.change)], deployer);
    }
  }
}
