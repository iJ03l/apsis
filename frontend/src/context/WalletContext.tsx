import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { USDC_ISSUER } from "@/lib/stellar";

const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
const STORAGE_KEY = "apsis_testnet_burner_secret_v2";
const MODE_KEY = "apsis_wallet_mode";

type WalletMode = "burner" | "freighter" | null;

interface FreighterApi {
  isConnected?: () => Promise<boolean>;
  requestAccess?: () => Promise<{ address?: string; error?: string } | string>;
  getPublicKey?: () => Promise<string>;
  signTransaction?: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ) => Promise<{ signedTxXdr?: string; error?: string } | string>;
}

function getFreighter(): FreighterApi | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { freighterApi?: FreighterApi; varial?: FreighterApi };
  return w.freighterApi ?? w.varial ?? null;
}

interface WalletState {
  publicKey: string | null;
  secretKey: string | null;
  mode: WalletMode;
  usdcBalance: string | null;
  xlmBalance: string | null;
  isFunding: boolean;
  error: string | null;
  connectBurner: () => Promise<void>;
  connectFreighter: () => Promise<void>;
  claimUsdcFaucet: () => Promise<void>;
  signExternalTx: (xdr: string) => Promise<string>;
  refreshBalance: () => Promise<void>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletState>({
  publicKey: null,
  secretKey: null,
  mode: null,
  usdcBalance: null,
  xlmBalance: null,
  isFunding: false,
  error: null,
  connectBurner: async () => {},
  connectFreighter: async () => {},
  claimUsdcFaucet: async () => {},
  signExternalTx: async () => "",
  refreshBalance: async () => {},
  disconnect: () => {},
});

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [secretKey, setSecretKey] = useState<string | null>(null);
  const [mode, setMode] = useState<WalletMode>(null);
  const [usdcBalance, setUsdcBalance] = useState<string | null>(null);
  const [xlmBalance, setXlmBalance] = useState<string | null>(null);
  const [isFunding, setIsFunding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBalances = useCallback(async (pub: string) => {
    try {
      const server = new Horizon.Server(TESTNET_HORIZON);
      const account = await server.loadAccount(pub);
      const native = account.balances.find((b) => b.asset_type === "native");
      const usdc = account.balances.find(
        (b) =>
          (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") &&
          "asset_code" in b &&
          b.asset_code === "USDC" &&
          b.asset_issuer === USDC_ISSUER,
      );
      setXlmBalance(native ? Number(native.balance).toFixed(1) : "0.0");
      setUsdcBalance(usdc ? Number(usdc.balance).toFixed(2) : "0.00");
      return Boolean(usdc);
    } catch {
      setXlmBalance("0.0");
      setUsdcBalance("0.00");
      return false;
    }
  }, []);

  const ensureUsdcTrustlineBurner = useCallback(async (kp: Keypair) => {
    const server = new Horizon.Server(TESTNET_HORIZON);
    const account = await server.loadAccount(kp.publicKey());
    const hasTrust = account.balances.some(
      (b) =>
        "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER,
    );
    if (hasTrust) return;

    const tx = new TransactionBuilder(account, {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.changeTrust({
          asset: new Asset("USDC", USDC_ISSUER),
        }),
      )
      .setTimeout(60)
      .build();
    tx.sign(kp);
    await server.submitTransaction(tx);
  }, []);

  const requestFaucet = useCallback(async (addr: string) => {
    const res = await fetch("/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: addr, amount: 1000 }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || "USDC faucet failed");
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedMode = localStorage.getItem(MODE_KEY) as WalletMode;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (savedMode === "burner" && saved) {
      try {
        const kp = Keypair.fromSecret(saved);
        setSecretKey(saved);
        setPublicKey(kp.publicKey());
        setMode("burner");
        fetchBalances(kp.publicKey());
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, [fetchBalances]);

  const connectBurner = useCallback(async () => {
    setIsFunding(true);
    setError(null);
    try {
      let secret = localStorage.getItem(STORAGE_KEY);
      let kp: Keypair;
      let isNew = false;
      if (secret) {
        kp = Keypair.fromSecret(secret);
      } else {
        kp = Keypair.random();
        secret = kp.secret();
        isNew = true;
        const fb = await fetch(
          `https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`,
        );
        if (!fb.ok) throw new Error("Friendbot funding failed — retry in a moment.");
        localStorage.setItem(STORAGE_KEY, secret);
      }
      localStorage.setItem(MODE_KEY, "burner");
      await ensureUsdcTrustlineBurner(kp);
      const hasUsdc = await fetchBalances(kp.publicKey());
      if (isNew || !hasUsdc) {
        await requestFaucet(kp.publicKey());
      }
      setSecretKey(secret);
      setPublicKey(kp.publicKey());
      setMode("burner");
      await fetchBalances(kp.publicKey());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to setup Testnet Burner");
    } finally {
      setIsFunding(false);
    }
  }, [ensureUsdcTrustlineBurner, fetchBalances, requestFaucet]);

  const connectFreighter = useCallback(async () => {
    setIsFunding(true);
    setError(null);
    try {
      const api = getFreighter();
      if (!api) {
        throw new Error(
          "Freighter / Varial wallet extension not detected. Install Varial or use 1-Click Testnet Burner.",
        );
      }
      let pub = "";
      if (api.requestAccess) {
        const res = await api.requestAccess();
        pub = typeof res === "string" ? res : res.address ?? "";
      } else if (api.getPublicKey) {
        pub = await api.getPublicKey();
      }
      if (!pub) throw new Error("Wallet connection rejected.");
      localStorage.setItem(MODE_KEY, "freighter");
      setSecretKey(null);
      setPublicKey(pub);
      setMode("freighter");
      await fetchBalances(pub);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to connect wallet");
    } finally {
      setIsFunding(false);
    }
  }, [fetchBalances]);

  const signExternalTx = useCallback(
    async (xdrStr: string): Promise<string> => {
      const api = getFreighter();
      if (!api?.signTransaction || !publicKey) {
        throw new Error("Freighter / Varial signer unavailable");
      }
      const res = await api.signTransaction(xdrStr, {
        networkPassphrase: Networks.TESTNET,
        address: publicKey,
      });
      if (typeof res === "string") return res;
      if (res.error) throw new Error(res.error);
      if (!res.signedTxXdr) throw new Error("Empty signed XDR");
      return res.signedTxXdr;
    },
    [publicKey],
  );

  const claimUsdcFaucet = useCallback(async () => {
    if (!publicKey) return;
    setIsFunding(true);
    setError(null);
    try {
      if (mode === "burner" && secretKey) {
        await ensureUsdcTrustlineBurner(Keypair.fromSecret(secretKey));
      } else if (mode === "freighter") {
        // Ensure trustline for external wallet if missing
        const server = new Horizon.Server(TESTNET_HORIZON);
        const account = await server.loadAccount(publicKey);
        const hasTrust = account.balances.some(
          (b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER,
        );
        if (!hasTrust) {
          const tx = new TransactionBuilder(account, {
            fee: "100000",
            networkPassphrase: Networks.TESTNET,
          })
            .addOperation(Operation.changeTrust({ asset: new Asset("USDC", USDC_ISSUER) }))
            .setTimeout(60)
            .build();
          const signedXdr = await signExternalTx(tx.toXDR());
          const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
          await server.submitTransaction(signedTx);
        }
      }
      await requestFaucet(publicKey);
      await fetchBalances(publicKey);
    } catch (e) {
      setError(e instanceof Error ? e.message : "USDC faucet failed");
    } finally {
      setIsFunding(false);
    }
  }, [publicKey, mode, secretKey, ensureUsdcTrustlineBurner, signExternalTx, requestFaucet, fetchBalances]);

  const refreshBalance = useCallback(async () => {
    if (publicKey) await fetchBalances(publicKey);
  }, [publicKey, fetchBalances]);

  const disconnect = useCallback(() => {
    localStorage.removeItem(MODE_KEY);
    setSecretKey(null);
    setPublicKey(null);
    setMode(null);
    setUsdcBalance(null);
    setXlmBalance(null);
  }, []);

  return (
    <WalletContext.Provider
      value={{
        publicKey,
        secretKey,
        mode,
        usdcBalance,
        xlmBalance,
        isFunding,
        error,
        connectBurner,
        connectFreighter,
        claimUsdcFaucet,
        signExternalTx,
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
