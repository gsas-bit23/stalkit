/** Private mUSDC balance in Helius' Solana Privacy Rings (devnet beta). Runs in the browser: keys and decryption stay here.
 *
 *  What this hides: the amount of private transfers, and the balance that stays inside.
 *  What it does not hide: the wallets involved, and the amounts going in and out. */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { MINT, tokenAccount } from "./perp";

/** Fixed text: the same wallet always gets the same private key back. */
export const UNLOCK_MESSAGE = "Unlock my Stalkit private balance (devnet)\n\nOnly sign this on Stalkit. Whoever has this signature can spend the private balance.";
/** Id of our mUSDC mint in the ring, assigned when scripts/init-ring.ts registered it. */
const ASSET_ID = 826n;
/** The private key pays for its own transactions, so it needs a little SOL. */
const FEE_FLOAT = 10_000_000, FEE_LOW = 5_000_000;

type Urls = { solanaRpcUrl: string; indexerUrl?: string; proverUrl?: string };

export async function openShielded(signature: Uint8Array, urls: Urls) {
  // Big (WASM hashing), so only load it when someone uses it.
  const [spr, client$, iface, tx$, kit] = await Promise.all([
    import("@heliuslabs/spr"), import("@heliuslabs/spr/client"), import("@heliuslabs/spr/interface"), import("@heliuslabs/spr/transaction"), import("@solana/kit"),
  ]);
  const client = await spr.createSprClient({ ...urls, proverTee: client$.SignedTeePolicy.forNetwork("devnet") });
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(signature)));
  const key = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(seed as never));
  const signer = key.toSolanaSigner(), address = key.shieldedAddress(), mint = kit.address(MINT.toBase58());
  const wallet = new spr.Wallet({ identity: address, registry: new tx$.AssetRegistry([[ASSET_ID, mint]]) });
  const keys = spr.LocalKeys.fromKeypair(key, client.proofService);

  const sync = async () => {
    await spr.syncWallet({ wallet, keys: spr.LocalShieldedKeys.fromKeypair(key), client });
    return Number(wallet.balance(mint).amount) / 1e6;
  };
  async function run(build: Promise<Parameters<typeof kit.signTransactionWithSigners>[1]>) {
    const signed = await kit.signTransactionWithSigners([signer], await build);
    const sig = await client.solanaRpc.sendTransaction(kit.getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
    await client.confirmPrivateTransaction(sig);
    return String(sig);
  }
  const base = { client, wallet, keys, feePayer: signer.address, asset: mint };
  const units = (n: number) => BigInt(Math.round(n * 1e6));

  return {
    /** Public key of the private wallet. Visible on chain. */
    owner: new PublicKey(signer.address),
    /** Give this to someone so they can send to you privately. */
    privateAddress: bs58.encode(address.toBytes()),
    sync,
    /** Fee money for the private key, if it is running low. The user's normal wallet signs. */
    async topUp(from: PublicKey): Promise<TransactionInstruction[]> {
      const left = Number(await client.getBalance(signer.address));
      return left >= FEE_LOW ? [] : [SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(signer.address), lamports: FEE_FLOAT - left })];
    },
    /** Also signed by the normal wallet. */
    async deposit(from: PublicKey, amount: number): Promise<TransactionInstruction> {
      const i = await iface.depositInstruction({
        tree: client.tree, depositor: kit.createNoopSigner(kit.address(from.toBase58())),
        deposits: [{
          asset: iface.DepositAsset.spl({ mint, sourceTokenAccount: kit.address(tokenAccount(from).toBase58()), tokenProgram: spr.SPL_TOKEN_PROGRAM_ID }),
          viewTag: address.confidentialViewTag(), recipientOwnerHash: address.ownerHash(), amount: units(amount),
        }],
      });
      return new TransactionInstruction({
        programId: new PublicKey(i.programAddress), data: Buffer.from(i.data!),
        keys: i.accounts!.map((a) => ({ pubkey: new PublicKey(a.address), isSigner: kit.isSignerRole(a.role), isWritable: kit.isWritableRole(a.role) })),
      });
    },
    /** To another private wallet. The amount is encrypted. */
    send: (to: string, amount: number) => run(spr.buildTransferTransaction({ ...base, recipient: spr.ShieldedAddress.fromBytes(bs58.decode(to)), amount: units(amount) })),
    /** To a normal wallet. Amount and wallets are public. */
    withdraw: (to: PublicKey, amount: number) => run(spr.buildWithdrawalTransaction({ ...base, recipient: kit.address(to.toBase58()), amount: units(amount) })),
  };
}
export type Shielded = Awaited<ReturnType<typeof openShielded>>;
