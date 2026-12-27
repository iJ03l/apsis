"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Keypair, Horizon } from "@stellar/stellar-sdk";

const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
const STORAGE_KEY = "apsis_testnet_burner_secret";

interface WalletState {
  publicKey: string | null;
  secretKey: string | null;
  xlmBalance: string | null;
  isFunding: boolean;
  error: string | null;
  connectBurner: () => Promise<void>;
  refreshBalance: () => Promise<void>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletState>({
  publicKey: null,
  secretKey: null,
  xlmBalance: null,
  isFunding: false,
  error: null,
  connectBurner: async () => {},
  refreshBalance: async () => {},
  disconnect: () => {},
});

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [secretKey, setSecretKey] = useState<string | null>(null);
  const [xlmBalance, setXlmBalance] = useState<string | null>(null);
  const [isFunding, setIsFunding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBalance = useCallback(async (pub: string) => {
    try {
      const server = new Horizon.Server(TESTNET_HORIZON);
      const account = await server.loadAccount(pub);
      const native = account.balances.find((b) => b.asset_type === "native");
      setXlmBalance(native ? Number(native.balance).toFixed(2) : "0.00");
    } catch {
      setXlmBalance("0.00");
    }
  }, []);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (saved) {
      try {
        const kp = Keypair.fromSecret(saved);
        setSecretKey(saved);
        setPublicKey(kp.publicKey());
        fetchBalance(kp.publicKey());
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, [fetchBalance]);

  const connectBurner = useCallback(async () => {
    setIsFunding(true);
    setError(null);
    try {
      let secret = localStorage.getItem(STORAGE_KEY);
      let kp: Keypair;
      if (secret) {
        kp = Keypair.fromSecret(secret);
      } else {
        kp = Keypair.random();
        secret = kp.secret();
        localStorage.setItem(STORAGE_KEY, secret);
        const res = await fetch(
          `https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`,
        );
        if (!res.ok) {
          throw new Error("Friendbot funding failed — retry in a moment.");
        }
      }
      setSecretKey(secret);
      setPublicKey(kp.publicKey());
      await fetchBalance(kp.publicKey());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to initialize Testnet Burner");
    } finally {
      setIsFunding(false);
    }
  }, [fetchBalance]);

  const refreshBalance = useCallback(async () => {
    if (publicKey) await fetchBalance(publicKey);
  }, [publicKey, fetchBalance]);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setSecretKey(null);
    setPublicKey(null);
    setXlmBalance(null);
  }, []);

  return (
    <WalletContext.Provider
      value={{
        publicKey,
        secretKey,
        xlmBalance,
        isFunding,
        error,
        connectBurner,
        refreshBalance,
        disconnect,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  return useContext(WalletContext);
}
