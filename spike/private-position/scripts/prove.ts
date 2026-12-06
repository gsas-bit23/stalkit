/**
 * THROWAWAY SPIKE: prove a perp position on a MagicBlock Private ER (TEE) is unreadable by outsiders.
 * Run: npx tsx scripts/prove.ts   (logs to /workspace/solperp-notes/privacy-spike/prove.log + results.json)
 * Secrets: keypairs are loaded by path only; auth tokens are redacted from every log line.
 */
import fs from "node:fs";
import { AnchorProvider, BorshAccountsCoder, Program, Wallet, type Idl } from "@coral-xyz/anchor";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
} from "@solana/web3.js";
import { getAuthToken, verifyTeeRpcIntegrity } from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";

const SECRETS = "/workspace/solperp-notes/secrets";
const OUT = "/workspace/solperp-notes/privacy-spike";
const LOG = `${OUT}/prove.log`;
const L1 = "https://api.devnet.solana.com";
const TEE = "https://devnet-tee.magicblock.app";
const PUBLIC_ER = "https://devnet-as.magicblock.app";
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const PERMISSION_PROGRAM = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
const DELEGATION_PROGRAM = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");

const idl = JSON.parse(
  fs.readFileSync(new URL("../target/idl/private_position.json", import.meta.url), "utf8"),
) as Idl;
const PROGRAM_ID = new PublicKey((idl as any).address);
const coder = new BorshAccountsCoder(idl);

const load = (n: string) =>
  Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(`${SECRETS}/${n}.json`, "utf8"))));
const alice = load("e2e-owner");
const mallory = load("e2e-thief");
const bob = load("e2e-backup");

const secretsToRedact: string[] = [];
const redact = (s: string) => secretsToRedact.reduce((acc, t) => acc.split(t).join("<TOKEN>"), s);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(LOG, `# prove.ts run ${new Date().toISOString()}\n`);
const log = (...a: unknown[]) => {
  const line = redact(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  console.log(line);
  fs.appendFileSync(LOG, line + "\n");
};
const results: Record<string, unknown> = {};
const sigs: { step: string; layer: "L1" | "ER"; sig: string; ms?: number; err?: unknown }[] = [];

/** Raw JSON-RPC so we can record exactly what each observer gets back (HTTP status + body). */
async function rpc(url: string, method: string, params: unknown[]) {
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await r.text();
    return { http: r.status, body: text.length > 1500 ? text.slice(0, 1500) + `...(${text.length}b)` : text };
  } catch (e: any) {
    return { http: 0, body: `fetch error: ${e?.message ?? e}` };
  }
}

function decodePos(b64: string | undefined) {
  if (!b64) return null;
  try {
    const p: any = coder.decode("PrivatePosition", Buffer.from(b64, "base64"));
    return {
      owner: p.owner.toBase58(), slot_id: p.slotId.toString(), is_open: p.isOpen,
      side: p.long ? "LONG" : "SHORT/none", size: Number(p.size) / 1e6,
      entry_price: Number(p.entryPrice) / 1e6, margin: Number(p.margin) / 1e6,
      liq_price: Number(p.liqPrice) / 1e6,
    };
  } catch (e: any) {
    return { decodeError: e.message };
  }
}
/** Pull base64 account data out of a raw getAccountInfo body and decode it. */
function decodeBody(body: string) {
  try {
    const j = JSON.parse(body);
    const v = j?.result?.value;
    if (!v) return { value: v ?? null, error: j?.error ?? null };
    return { owner: v.owner, lamports: v.lamports, dataLen: Buffer.from(v.data[0], "base64").length, decoded: decodePos(v.data[0]) };
  } catch {
    return { raw: body };
  }
}

async function token(kp: Keypair) {
  const t = await getAuthToken(TEE, kp.publicKey, async (m) => nacl.sign.detached(m, kp.secretKey));
  secretsToRedact.push(t.token);
  return t.token;
}

// ---------- program client (instruction builder only) ----------
const l1 = new Connection(L1, "confirmed");
const program = new Program(idl, new AnchorProvider(l1, new Wallet(alice), {}));
const SLOT_ID = BigInt(Date.now() % 1_000_000_000);
const slotLe = Buffer.alloc(8);
slotLe.writeBigUInt64LE(SLOT_ID);
const [pda] = PublicKey.findProgramAddressSync([Buffer.from("ppos"), alice.publicKey.toBuffer(), slotLe], PROGRAM_ID);
const [permissionPda] = PublicKey.findProgramAddressSync([Buffer.from("permission:"), pda.toBuffer()], PERMISSION_PROGRAM);

async function send(step: string, conn: Connection, layer: "L1" | "ER", ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(...ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const conf = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  const ms = Math.round(performance.now() - t0);
  sigs.push({ step, layer, sig, ms, err: conf.value.err ?? undefined });
  log(`[${layer}] ${step}: ${sig} (${ms} ms)${conf.value.err ? " ERR " + JSON.stringify(conf.value.err) : ""}`);
  if (conf.value.err) {
    const t = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
    log("  logs:", t?.meta?.logMessages ?? "n/a");
    throw new Error(`${step} failed`);
  }
  return sig;
}

const permAccounts = { owner: alice.publicKey, position: pda, permission: permissionPda };

async function observe(label: string, url: string, openSig: string) {
  const out: Record<string, unknown> = {};
  const acct = await rpc(url, "getAccountInfo", [pda.toBase58(), { encoding: "base64", commitment: "confirmed" }]);
  out.getAccountInfo = { http: acct.http, ...decodeBody(acct.body), rawBody: acct.body.slice(0, 400) };
  out.getTransaction = await rpc(url, "getTransaction", [openSig, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  out.getSignaturesForAddress_PDA = await rpc(url, "getSignaturesForAddress", [pda.toBase58(), { limit: 20 }]);
  out.getSignaturesForAddress_owner = await rpc(url, "getSignaturesForAddress", [alice.publicKey.toBase58(), { limit: 20 }]);
  const gpa = await rpc(url, "getProgramAccounts", [PROGRAM_ID.toBase58(), { encoding: "base64", commitment: "confirmed" }]);
  let gpaDecoded: unknown = null;
  try {
    const j = JSON.parse(gpa.body);
    if (Array.isArray(j.result)) gpaDecoded = j.result.map((a: any) => ({ pubkey: a.pubkey, decoded: decodePos(a.account.data[0]) }));
  } catch { /* truncated body */ }
  out.getProgramAccounts = { ...gpa, gpaDecoded };
  const perm = await rpc(url, "getAccountInfo", [permissionPda.toBase58(), { encoding: "base64" }]);
  out.getAccountInfo_permissionPda = perm;
  log(`\n=== OBSERVER ${label} @ ${url.replace(/\?token=.*/, "?token=<TOKEN>")} ===`);
  for (const [k, v] of Object.entries(out)) log(`  ${k}:`, v);
  return out;
}

/** websocket spy: subscribe to the PDA + program logs and record any notifications. */
function spy(label: string, wsUrl: string) {
  const seen: unknown[] = [];
  const opened: string[] = [];
  let ws: WebSocket | null = null;
  try {
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      opened.push("open");
      ws!.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "accountSubscribe", params: [pda.toBase58(), { encoding: "base64", commitment: "confirmed" }] }));
      ws!.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "logsSubscribe", params: [{ mentions: [PROGRAM_ID.toBase58()] }, { commitment: "confirmed" }] }));
      ws!.send(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "programSubscribe", params: [PROGRAM_ID.toBase58(), { encoding: "base64", commitment: "confirmed" }] }));
    };
    ws.onmessage = (ev) => {
      const s = String(ev.data);
      let decoded: unknown = undefined;
      try {
        const j = JSON.parse(s);
        const d = j?.params?.result?.value?.data?.[0] ?? j?.params?.result?.value?.account?.data?.[0];
        if (d) decoded = decodePos(d);
      } catch { /* ignore */ }
      seen.push({ msg: s.slice(0, 600), decoded });
    };
    ws.onerror = (e: any) => seen.push({ error: String(e?.message ?? e?.type ?? e) });
    ws.onclose = (e: any) => seen.push({ close: e?.code, reason: e?.reason });
  } catch (e: any) {
    seen.push({ ctorError: e.message });
  }
  return { label, seen, opened, close: () => ws?.close() };
}

async function main() {
  log(`program ${PROGRAM_ID.toBase58()}  alice ${alice.publicKey.toBase58()}  mallory ${mallory.publicKey.toBase58()}  bob ${bob.publicKey.toBase58()}`);
  log(`slot_id ${SLOT_ID}  PDA ${pda.toBase58()}  permission PDA ${permissionPda.toBase58()}`);
  const bal0 = await l1.getBalance(alice.publicKey);

  // 1. L1 initialize + delegate
  await send("initialize", l1, "L1", [
    await program.methods.initialize(new (await import("bn.js")).default(SLOT_ID.toString()))
      .accountsPartial({ owner: alice.publicKey, position: pda }).instruction(),
  ], [alice]);
  await send("delegate", l1, "L1", [
    await program.methods.delegate(new (await import("bn.js")).default(SLOT_ID.toString()))
      .accountsPartial({ owner: alice.publicKey, position: pda, validator: TEE_VALIDATOR }).instruction(),
  ], [alice]);
  const l1PreAcct = await rpc(L1, "getAccountInfo", [pda.toBase58(), { encoding: "base64" }]);
  log("L1 PDA right after delegate:", decodeBody(l1PreAcct.body));

  // 2. TEE integrity + tokens
  const t0 = performance.now();
  try {
    await verifyTeeRpcIntegrity(TEE);
    results.teeIntegrity = `PASS (${Math.round(performance.now() - t0)} ms)`;
  } catch (e: any) {
    results.teeIntegrity = `FAIL: ${e.message}`;
  }
  log("verifyTeeRpcIntegrity:", results.teeIntegrity);
  const [tA, tM, tB] = [await token(alice), await token(mallory), await token(bob)];
  log("auth tokens obtained for alice, mallory, bob (redacted)");
  const teeAlice = `${TEE}?token=${tA}`, teeMallory = `${TEE}?token=${tM}`, teeBob = `${TEE}?token=${tB}`;
  const erA = new Connection(teeAlice, { commitment: "confirmed", wsEndpoint: `wss://devnet-tee.magicblock.app?token=${tA}` });

  // wait for the delegated account to show up on the TEE
  for (let i = 0; i < 30; i++) {
    const r = decodeBody((await rpc(teeAlice, "getAccountInfo", [pda.toBase58(), { encoding: "base64" }])).body) as any;
    if (r.owner) { log(`PDA visible to alice on TEE after ~${i}s, owner ${r.owner}`); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }

  // 3. ER: init_permission (created private, owner-only) + set_privacy(true, [])
  await send("init_permission", erA, "ER", [await program.methods.initPermission().accountsPartial(permAccounts).instruction()], [alice]);
  await send("set_privacy(true, [])", erA, "ER", [await program.methods.setPrivacy(true, []).accountsPartial(permAccounts).instruction()], [alice]);

  // websocket spies BEFORE opening the position
  const spies = [
    spy("mallory-token", `wss://devnet-tee.magicblock.app?token=${tM}`),
    spy("no-token", `wss://devnet-tee.magicblock.app`),
    spy("alice-token(control)", `wss://devnet-tee.magicblock.app?token=${tA}`),
  ];
  await new Promise((r) => setTimeout(r, 2500));

  // 4. open LONG 2.5 @ 97,000, margin 5,000
  const BN = (await import("bn.js")).default;
  const openSig = await send("open_position LONG 2.5 @ 97000 margin 5000", erA, "ER", [
    await program.methods.openPosition(true, new BN(2_500_000), new BN(97_000_000_000), new BN(5_000_000_000))
      .accountsPartial({ owner: alice.publicKey, position: pda }).instruction(),
  ], [alice]);
  results.openLatencyMs = sigs.at(-1)!.ms;
  await new Promise((r) => setTimeout(r, 3000));

  // 5. observers
  results.obs_a_L1 = await observe("a. public L1 devnet", L1, openSig);
  results.obs_b_noToken = await observe("b. TEE no token", TEE, openSig);
  results.obs_c_mallory = await observe("c. TEE Mallory token", teeMallory, openSig);
  results.obs_d_alice = await observe("d. TEE Alice token", teeAlice, openSig);
  results.obs_e_publicER = await observe("e. public ER devnet-as", PUBLIC_ER, openSig);
  results.obs_bob_before_grant = await observe("Bob token BEFORE grant", teeBob, openSig);
  results.explorerUrl = `https://explorer.solana.com/tx/${openSig}?cluster=custom&customUrl=${encodeURIComponent(TEE)}`;
  log("f. explorer (no token -> cannot fetch):", results.explorerUrl);

  // 6. selective reveal to Bob, then revoke
  await send("set_privacy(true, [Bob]) GRANT", erA, "ER", [await program.methods.setPrivacy(true, [bob.publicKey]).accountsPartial(permAccounts).instruction()], [alice]);
  await new Promise((r) => setTimeout(r, 1500));
  results.obs_bob_granted = await observe("Bob token AFTER grant", teeBob, openSig);
  results.obs_mallory_while_bob_granted = await observe("Mallory token while Bob granted", teeMallory, openSig);
  await send("set_privacy(true, []) REVOKE", erA, "ER", [await program.methods.setPrivacy(true, []).accountsPartial(permAccounts).instruction()], [alice]);
  await new Promise((r) => setTimeout(r, 1500));
  results.obs_bob_revoked = await observe("Bob token AFTER revoke", teeBob, openSig);

  for (const s of spies) s.close();
  results.websocketSpies = spies.map((s) => ({ label: s.label, opened: s.opened, notifications: s.seen }));
  log("\n=== websocket spies ===");
  for (const s of spies) log(`  ${s.label}: opened=${s.opened.length > 0}`, s.seen);

  // 7. close + undelegate
  await send("close_position (zero fields)", erA, "ER", [await program.methods.closePosition().accountsPartial({ owner: alice.publicKey, position: pda }).instruction()], [alice]);
  let undelegated = false;
  try {
    await send("undelegate (commit_and_undelegate PDA)", erA, "ER", [await program.methods.undelegate().accountsPartial({ owner: alice.publicKey, position: pda }).instruction()], [alice]);
    undelegated = true;
  } catch (e: any) {
    log("undelegate failed, trying close_permission first:", e.message);
    await send("close_permission", erA, "ER", [await program.methods.closePermission().accountsPartial(permAccounts).instruction()], [alice]);
    await send("undelegate (retry)", erA, "ER", [await program.methods.undelegate().accountsPartial({ owner: alice.publicKey, position: pda }).instruction()], [alice]);
    undelegated = true;
  }
  if (undelegated) {
    for (let i = 0; i < 60; i++) {
      const r = decodeBody((await rpc(L1, "getAccountInfo", [pda.toBase58(), { encoding: "base64" }])).body) as any;
      if (r.owner === PROGRAM_ID.toBase58()) {
        results.l1AfterUndelegate = { afterSeconds: i * 2, ...r };
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    log("L1 PDA after undelegate:", results.l1AfterUndelegate ?? "still delegated after 120s");
  }

  // 8. what IS visible on L1
  results.l1SignaturesForPda = await rpc(L1, "getSignaturesForAddress", [pda.toBase58(), { limit: 20 }]);
  log("L1 getSignaturesForAddress(PDA):", results.l1SignaturesForPda);

  const bal1 = await l1.getBalance(alice.publicKey);
  results.aliceSolSpent = (bal0 - bal1) / 1e9;
  results.sigs = sigs;
  results.pda = pda.toBase58();
  results.permissionPda = permissionPda.toBase58();
  results.slotId = SLOT_ID.toString();
  results.l1PreAfterDelegate = decodeBody(l1PreAcct.body);
  fs.writeFileSync(`${OUT}/results.json`, redact(JSON.stringify(results, null, 2)));
  log(`\nalice SOL spent: ${results.aliceSolSpent}`);
  log("DONE");
}

main().then(() => process.exit(0)).catch((e) => {
  log("FATAL:", e?.stack ?? String(e));
  results.sigs = sigs;
  fs.writeFileSync(`${OUT}/results.json`, redact(JSON.stringify(results, null, 2)));
  process.exit(1);
});
