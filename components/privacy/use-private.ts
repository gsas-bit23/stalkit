"use client";
/** Private-mode state for the app: venue preference, TEE tokens (owner + session key), attestation,
 *  and token-scoped connections. Tokens live in memory/sessionStorage and only go to the TEE. */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Keypair, PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { cachedTeeToken, getTeeToken, teeConnection, verifyTee, type SignMessage } from "@/lib/private-er";

export type FastVenue = "private" | "public";
const PREF = "stalkit-fast-venue";

export function usePrivate(publicKey: PublicKey | null, signMessage: SignMessage | undefined, agentKey: Keypair | null) {
  const [fastVenue, setFastVenueState] = useState<FastVenue>("private");
  const [token, setToken] = useState<string | null>(null);
  const [agentToken, setAgentToken] = useState<string | null>(null);
  const [integrity, setIntegrity] = useState<{ ok: boolean; detail: string } | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(PREF) : null;
    if (v === "public" || v === "private") setFastVenueState(v);
  }, []);
  const setFastVenue = useCallback((v: FastVenue) => { setFastVenueState(v); localStorage.setItem(PREF, v); }, []);

  useEffect(() => { setToken(publicKey ? cachedTeeToken(publicKey) : null); }, [publicKey]);
  // The session key signs its own TEE login locally: no wallet popup.
  useEffect(() => {
    setAgentToken(null);
    if (!agentKey) return;
    let live = true;
    getTeeToken(agentKey.publicKey, async (m) => nacl.sign.detached(m, agentKey.secretKey)).then((t) => live && setAgentToken(t), () => {});
    return () => { live = false; };
  }, [agentKey]);

  /** One wallet signature (cached until the token expires). Also runs the TEE attestation check. */
  const unlock = useCallback(async () => {
    if (!publicKey || !signMessage) throw new Error("Connect a wallet that can sign messages");
    setUnlocking(true);
    try {
      void verifyTee().then(setIntegrity);
      const t = await getTeeToken(publicKey, signMessage);
      setToken(t);
      return t;
    } finally {
      setUnlocking(false);
    }
  }, [publicKey, signMessage]);

  const teeConn = useMemo(() => (token ? teeConnection(token) : null), [token]);
  const agentTeeConn = useMemo(() => (agentToken ? teeConnection(agentToken) : null), [agentToken]);
  /** Connection that may send a transaction paid by `feePayer`: the session key uses its own token. */
  const teeConnFor = useCallback((feePayer: PublicKey) => (agentKey && feePayer.equals(agentKey.publicKey) && agentTeeConn ? agentTeeConn : teeConn), [agentKey, agentTeeConn, teeConn]);

  return { fastVenue, setFastVenue, token, teeConn, teeConnFor, unlock, unlocking, integrity };
}
export type PrivateState = ReturnType<typeof usePrivate>;
