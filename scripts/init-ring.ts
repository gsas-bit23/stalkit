/** One time: registers the mUSDC mint with Helius' Solana Privacy Rings (permissionless) and prints its asset id,
 *  which goes into lib/shielded.ts. */
import { createNoopSigner, address, isSignerRole, isWritableRole } from "@solana/kit";
import { SPL_TOKEN_PROGRAM_ID } from "@heliuslabs/spr";
import { getSplAssetRegistryAddress, getSplAssetVaultAddress } from "@heliuslabs/spr/addresses";
import { getCreateSplInterfaceInstructionAsync } from "@heliuslabs/spr/instructions";
import { PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { MINT } from "../lib/perp";
import { connection, deployer, send } from "./lib";

const mint = address(MINT.toBase58());
const vault = new PublicKey(await getSplAssetVaultAddress(mint)), registry = new PublicKey(await getSplAssetRegistryAddress(mint));
if (!(await connection.getAccountInfo(vault))) {
  const i = await getCreateSplInterfaceInstructionAsync({ authority: createNoopSigner(address(deployer.publicKey.toBase58())), mint, tokenProgram: SPL_TOKEN_PROGRAM_ID });
  const ix = new TransactionInstruction({
    programId: new PublicKey(i.programAddress), data: Buffer.from(i.data!),
    keys: i.accounts!.map((a) => ({ pubkey: new PublicKey(a.address), isSigner: isSignerRole(a.role), isWritable: isWritableRole(a.role) })),
  });
  const before = await connection.getBalance(deployer.publicKey);
  const sim = await connection.simulateTransaction(new Transaction().add(ix), [deployer], [deployer.publicKey]);
  if (sim.value.err) throw new Error(`simulation failed: ${JSON.stringify(sim.value.err)}\n${sim.value.logs?.join("\n")}`);
  const cost = (before - sim.value.accounts![0]!.lamports) / 1e9;
  console.log(`cost ${cost} SOL`);
  if (cost > 0.05) throw new Error("More rent than expected, stopping");
  await send("register mUSDC with Privacy Rings", [ix], deployer);
}
const data = (await connection.getAccountInfo(registry))!.data;
console.log("asset registry account", registry.toBase58(), data.length, "bytes", data.toString("hex"));
