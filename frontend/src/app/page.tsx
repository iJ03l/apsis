import React, { useCallback, useEffect, useState } from "react";
import { ApsisLogo } from "@/components/ApsisLogo";
import { CurveTrader, type MarketSpec, type PlacedPosition } from "@/components/CurveTrader";
import { PositionsTab } from "@/components/PositionsTab";
import { CompareTab } from "@/components/CompareTab";
import { useWallet } from "@/context/WalletContext";
import { decayedK, type CurveParams } from "@/lib/amm";
import {
  APSIS_CONTRACT_ID,
  fetchAllOnChainMarkets,
  submitClaimOnTestnet,
  submitTradeSizedOnTestnet,
  type OnChainMarket,
} from "@/lib/stellar";

const BASE_METADATA: Record<
  string,
  {
    title: string;
    category: "Fast Round" | "Crypto" | "Macro";
    unit: string;
    suffix?: string;
    yieldApy: string;
    rangeHalf: number;
  }
> = {
  "XLM-5M": {
    title: "XLM/USD Fast Settlement Round (Settle & Claim Demo)",
    category: "Fast Round",
    unit: "$",
    yieldApy: "5.2% Blend",
    rangeHalf: 0.15,
  },
  "XLM-USD": {
    title: "XLM/USD Continuous Price Distribution (7d)",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.8% T-Bill",
    rangeHalf: 0.25,
  },
  "BTC-USD": {
    title: "BTC/USD Year-End Continuous Range",
    category: "Crypto",
    unit: "$",
    yieldApy: "5.1% Blend",
    rangeHalf: 22000,
  },
  "ETH-USD": {
    title: "ETH/USD Continuous Price Distribution (7d)",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.9% DeFindex",
    rangeHalf: 950,
  },
  "SOL-USD": {
    title: "SOL/USD Continuous Volatility Curve (7d)",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.6% DeFindex",
    rangeHalf: 60,
  },
  "FED-BPS": {
    title: "Next FOMC Fed Rate Cut (bps)",
    category: "Macro",
    unit: "",
    suffix: " bps",
    yieldApy: "4.8% T-Bill",
    rangeHalf: 50,
  },
};

const FALLBACK_MARKETS: MarketSpec[] = [
  {
    id: 6,
    symbol: "XLM-5M",
    title: "XLM/USD Fast Settlement Round (Settle & Claim Demo)",
    category: "Fast Round",
    unit: "$",
    minPrice: 0.27,
    maxPrice: 0.57,
    marketCurve: { mu: 0.42, sigma: 0.035, skew: 0 },
    kPool: 40,
    decayRatio: 0.92,
    yieldApy: "5.2% Blend",
    oracleMedian: 0.42,
    oracleSources: ["Coinbase", "Kraken", "CoinGecko"],
  },
  {
    id: 1,
    symbol: "XLM-USD",
    title: "XLM/USD Continuous Price Distribution (7d)",
    category: "Crypto",
    unit: "$",
    minPrice: 0.2,
    maxPrice: 0.7,
    marketCurve: { mu: 0.45, sigma: 0.055, skew: 0.2 },
    kPool: 50,
    decayRatio: 0.95,
    yieldApy: "4.8% T-Bill",
    oracleMedian: 0.42,
    oracleSources: ["Coinbase", "Kraken", "CoinGecko"],
  },
  {
    id: 2,
    symbol: "BTC-USD",
    title: "BTC/USD Year-End Continuous Range",
    category: "Crypto",
    unit: "$",
    minPrice: 75000,
    maxPrice: 120000,
    marketCurve: { mu: 96500, sigma: 5500, skew: 0.15 },
    kPool: 120,
    decayRatio: 0.95,
    yieldApy: "5.1% Blend",
    oracleMedian: 96500,
    oracleSources: ["Coinbase", "Kraken", "CoinGecko"],
  },
  {
    id: 4,
    symbol: "ETH-USD",
    title: "ETH/USD Continuous Price Distribution (7d)",
    category: "Crypto",
    unit: "$",
    minPrice: 2500,
    maxPrice: 4400,
    marketCurve: { mu: 3450, sigma: 240, skew: 0.1 },
    kPool: 100,
    decayRatio: 0.95,
    yieldApy: "4.9% DeFindex",
    oracleMedian: 3450,
    oracleSources: ["Coinbase", "Kraken", "CoinGecko"],
  },
  {
    id: 3,
    symbol: "SOL-USD",
    title: "SOL/USD Continuous Volatility Curve (7d)",
    category: "Crypto",
    unit: "$",
    minPrice: 140,
    maxPrice: 260,
    marketCurve: { mu: 198, sigma: 14, skew: -0.05 },
    kPool: 80,
    decayRatio: 0.95,
    yieldApy: "4.6% DeFindex",
    oracleMedian: 198,
    oracleSources: ["Coinbase", "Kraken", "CoinGecko"],
  },
  {
    id: 5,
    symbol: "FED-BPS",
    title: "Next FOMC Fed Rate Cut (bps)",
    category: "Macro",
    unit: "",
    suffix: " bps",
    minPrice: -25,
    maxPrice: 75,
    marketCurve: { mu: 25, sigma: 15, skew: -0.1 },
    kPool: 60,
    decayRatio: 0.96,
    yieldApy: "4.8% T-Bill",
    oracleMedian: 25,
    oracleSources: ["CME FedWatch", "Polymarket"],
  },
];

function mapOnChainToSpec(
  m: OnChainMarket,
  livePrices: Record<string, { median: number; spreadPct: number; sources: { source: string }[] }>,
): MarketSpec {
  const meta = BASE_METADATA[m.symbol] ?? {
    title: `${m.symbol} Continuous Belief Market`,
    category: "Crypto" as const,
    unit: "$",
    yieldApy: "4.8% T-Bill",
    rangeHalf: Math.max(m.sigma * 4, m.mu * 0.25),
  };
  const priceBundle = livePrices[m.symbol];
  const center = priceBundle?.median ?? m.mu;
  const nowMs = Date.now();
  const kNow = decayedK(m.k0, 1.25, m.startTsMs, m.endTsMs, nowMs);
  const decayRatio = m.k0 > 0 ? Math.max(0.05, Math.min(1, kNow / m.k0)) : 0;

  return {
    id: m.id,
    symbol: m.symbol,
    title: meta.title,
    category: meta.category,
    unit: meta.unit,
    suffix: meta.suffix,
    minPrice: Math.max(m.symbol === "FED-BPS" ? -25 : 0.01, center - meta.rangeHalf),
    maxPrice: center + meta.rangeHalf,
    marketCurve: { mu: m.mu, sigma: m.sigma, skew: m.skew },
    kPool: m.k0,
    decayRatio,
    yieldApy: meta.yieldApy,
    oracleMedian: priceBundle?.median ?? m.mu,
    oracleSources: priceBundle?.sources?.map((s) => s.source) ?? ["Coinbase", "Kraken", "CoinGecko"],
    spreadPct: priceBundle?.spreadPct,
    resolved: m.resolved,
    outcome: m.outcome,
    bXlm: m.bXlm,
    totalCollateralXlm: m.totalCollateralXlm,
    positionCount: m.positionCount,
  };
}

export default function HomePage() {
  const { publicKey, secretKey, xlmBalance, isFunding, error, connectBurner, refreshBalance, disconnect } =
    useWallet();

  const [tab, setTab] = useState<"trade" | "positions" | "compare">("trade");
  const [categoryFilter, setCategoryFilter] = useState<"All" | "Fast Round" | "Crypto" | "Macro">("All");
  const [markets, setMarkets] = useState<MarketSpec[]>(FALLBACK_MARKETS);
  const [selectedMarketId, setSelectedMarketId] = useState<number>(6);
  const [positions, setPositions] = useState<PlacedPosition[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSettlingId, setIsSettlingId] = useState<number | null>(null);
  const [isClaimingId, setIsClaimingId] = useState<string | null>(null);
  const [isRolling, setIsRolling] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [txStatus, setTxStatus] = useState<{ msg: string; url?: string; kind?: "ok" | "err" } | null>(
    null,
  );

  // Persist positions per Burner wallet
  useEffect(() => {
    if (!publicKey) {
      setPositions([]);
      return;
    }
    try {
      const saved = localStorage.getItem(`apsis_positions_${publicKey}`);
      if (saved) setPositions(JSON.parse(saved));
    } catch {
      // ignore storage parse error
    }
  }, [publicKey]);

  const savePositions = useCallback(
    (updater: (prev: PlacedPosition[]) => PlacedPosition[]) => {
      setPositions((prev) => {
        const next = updater(prev);
        if (publicKey) {
          localStorage.setItem(`apsis_positions_${publicKey}`, JSON.stringify(next));
        }
        return next;
      });
    },
    [publicKey],
  );

  // Sync live on-chain markets + live 3-oracle prices
  const syncLiveData = useCallback(async () => {
    setIsSyncing(true);
    try {
      const [priceRes, onChain] = await Promise.all([
        fetch("/api/prices")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetchAllOnChainMarkets().catch(() => []),
      ]);
      const livePrices = priceRes?.prices ?? {};
      if (onChain.length > 0) {
        // Put newest fast rounds first, then core markets
        const mapped = onChain
          .map((m) => mapOnChainToSpec(m, livePrices))
          .sort((a, b) => {
            if (a.category === "Fast Round" && b.category !== "Fast Round") return -1;
            if (b.category === "Fast Round" && a.category !== "Fast Round") return 1;
            return b.id - a.id;
          });
        setMarkets(mapped);
      }
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    syncLiveData();
    const timer = setInterval(syncLiveData, 25_000);
    return () => clearInterval(timer);
  }, [syncLiveData]);

  const selectedMarket = markets.find((m) => m.id === selectedMarketId) ?? markets[0];
  const visibleMarkets =
    categoryFilter === "All" ? markets : markets.filter((m) => m.category === categoryFilter);

  const handlePlaceTrade = async (
    to: CurveParams,
    stake: number,
    peakPayout: number,
    beLow: number | null,
    beHigh: number | null,
  ) => {
    if (!secretKey) return;
    setIsSubmitting(true);
    setTxStatus(null);
    try {
      const res = await submitTradeSizedOnTestnet({
        secretKey,
        marketId: selectedMarket.id,
        to,
        stakeXlm: stake,
      });

      const newPos: PlacedPosition = {
        id: `${selectedMarket.id}-${res.positionId}-${Date.now()}`,
        positionId: res.positionId,
        marketId: selectedMarket.id,
        marketSymbol: selectedMarket.symbol,
        unit: selectedMarket.unit,
        from: selectedMarket.marketCurve,
        to,
        stake,
        peakPayout,
        breakEvenLow: beLow,
        breakEvenHigh: beHigh,
        txHash: res.txHash,
        createdAt: new Date().toLocaleTimeString(),
      };

      savePositions((prev) => [newPos, ...prev]);
      setTxStatus({
        msg: `Trade confirmed on Stellar Testnet (Position #${res.positionId}) — 64-pt max-loss certificate verified on-chain.`,
        url: res.explorerUrl,
        kind: "ok",
      });
      await Promise.all([refreshBalance(), syncLiveData()]);
    } catch (e) {
      setTxStatus({
        msg: `Trade failed: ${e instanceof Error ? e.message : String(e)}`,
        kind: "err",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSettleMarket = async (marketId: number, symbol: string) => {
    setIsSettlingId(marketId);
    setTxStatus(null);
    try {
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketId, symbol }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Settlement failed");
      }
      setTxStatus({
        msg: `Market #${marketId} (${symbol}) settled on Stellar Testnet via 3-oracle median (${Number(data.outcome).toFixed(3)})! You can now claim your XLM payout.`,
        url: data.explorerUrl,
        kind: "ok",
      });
      await syncLiveData();
    } catch (e) {
      setTxStatus({
        msg: `Settlement error: ${e instanceof Error ? e.message : String(e)}`,
        kind: "err",
      });
    } finally {
      setIsSettlingId(null);
    }
  };

  const handleClaimPosition = async (pos: PlacedPosition) => {
    if (!secretKey) return;
    setIsClaimingId(pos.id);
    setTxStatus(null);
    try {
      const res = await submitClaimOnTestnet({
        secretKey,
        marketId: pos.marketId,
        positionId: pos.positionId,
      });
      savePositions((prev) =>
        prev.map((p) =>
          p.id === pos.id
            ? { ...p, claimed: true, claimedPayout: res.payoutXlm, claimTxHash: res.txHash }
            : p,
        ),
      );
      setTxStatus({
        msg: `Claimed ${res.payoutXlm.toFixed(2)} XLM on Stellar Testnet!`,
        url: res.explorerUrl,
        kind: "ok",
      });
      await refreshBalance();
    } catch (e) {
      setTxStatus({
        msg: `Claim error: ${e instanceof Error ? e.message : String(e)}`,
        kind: "err",
      });
    } finally {
      setIsClaimingId(null);
    }
  };

  const handleRollFastMarket = async () => {
    setIsRolling(true);
    setTxStatus(null);
    try {
      const res = await fetch("/api/roll-fast-market", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to launch new round");
      }
      setTxStatus({
        msg: `Launched fresh XLM-5M round (Market #${data.marketId}) on Stellar Testnet!`,
        url: data.explorerUrl,
        kind: "ok",
      });
      await syncLiveData();
      if (data.marketId) {
        setSelectedMarketId(Number(data.marketId));
        setTab("trade");
      }
    } catch (e) {
      setTxStatus({
        msg: `Roll round error: ${e instanceof Error ? e.message : String(e)}`,
        kind: "err",
      });
    } finally {
      setIsRolling(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3">
              <ApsisLogo className="h-9 w-9" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold tracking-tight text-white">APSIS</span>
                  <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-400">
                    Stellar Protocol 30
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400">Trade the whole curve, not one strike.</p>
              </div>
            </div>

            <nav className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-[#111115] p-1 text-xs">
              <button
                type="button"
                onClick={() => setTab("trade")}
                className={`rounded-lg px-3 py-1.5 font-medium transition ${
                  tab === "trade" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Trade ({markets.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("positions")}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  tab === "positions" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Positions & Settle
                {positions.length > 0 && (
                  <span className="rounded-full bg-cyan-400 px-1.5 py-0.2 text-[10px] font-bold text-zinc-950">
                    {positions.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab("compare")}
                className={`rounded-lg px-3 py-1.5 font-medium transition ${
                  tab === "compare" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Why Curves?
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {isSyncing && <span className="text-[11px] text-zinc-500">Syncing Testnet...</span>}
            {publicKey ? (
              <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#111115] px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono text-zinc-200">
                  {publicKey.slice(0, 5)}...{publicKey.slice(-4)}
                </span>
                <span className="text-zinc-600">|</span>
                <span className="font-mono font-semibold text-cyan-400">
                  {xlmBalance ?? "..."} XLM
                </span>
                <button
                  type="button"
                  onClick={disconnect}
                  title="Disconnect Burner"
                  className="ml-1 text-zinc-500 hover:text-zinc-200"
                >
                  ×
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={connectBurner}
                disabled={isFunding}
                className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-300 disabled:opacity-60"
              >
                {isFunding ? "Funding via Friendbot..." : "1-Click Testnet Burner"}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}
        {txStatus && (
          <div
            className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
              txStatus.kind === "err"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                : "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
            }`}
          >
            <span>{txStatus.msg}</span>
            {txStatus.url && (
              <a
                href={txStatus.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-cyan-300 underline hover:text-white"
              >
                View on Stellar Expert ↗
              </a>
            )}
          </div>
        )}

        {tab === "compare" ? (
          <CompareTab />
        ) : tab === "positions" ? (
          <PositionsTab
            positions={positions}
            markets={markets}
            isSettlingId={isSettlingId}
            isClaimingId={isClaimingId}
            onSettleMarket={handleSettleMarket}
            onClaimPosition={handleClaimPosition}
            onRollFastMarket={handleRollFastMarket}
            isRolling={isRolling}
          />
        ) : (
          <>
            {/* Category Filters + Quick Launch */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["All", "Fast Round", "Crypto", "Macro"] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      categoryFilter === cat
                        ? "bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/40"
                        : "bg-[#111115] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <a
                href={`https://lab.stellar.org/r/testnet/contract/${APSIS_CONTRACT_ID}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[11px] text-zinc-400 hover:text-cyan-400"
              >
                Contract: {APSIS_CONTRACT_ID.slice(0, 8)}...{APSIS_CONTRACT_ID.slice(-6)} ↗
              </a>
            </div>

            {/* Market Cards Grid */}
            <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visibleMarkets.map((m) => {
                const active = m.id === selectedMarket.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMarketId(m.id)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      active
                        ? "border-cyan-400/70 bg-cyan-500/5 shadow-lg shadow-cyan-500/5"
                        : "border-zinc-800 bg-[#111115] hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-cyan-400">
                          #{m.id} {m.symbol}
                        </span>
                        {m.category === "Fast Round" && !m.resolved && (
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-300">
                            FAST
                          </span>
                        )}
                        {m.resolved && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                            SETTLED
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-emerald-400">{m.yieldApy}</span>
                    </div>
                    <div className="mt-1 text-xs font-medium text-zinc-200 line-clamp-1">
                      {m.title}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-zinc-400">
                      <span>
                        Spot: {m.unit}
                        {m.oracleMedian.toLocaleString(undefined, {
                          maximumFractionDigits: m.maxPrice < 10 ? 3 : 1,
                        })}
                        {m.suffix ?? ""}
                      </span>
                      <span className="text-zinc-500">
                        {m.positionCount ?? 0} trades · {m.bXlm ? `${m.bXlm.toFixed(0)} XLM LP` : "Live"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Main Trading Area */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <CurveTrader
                  market={selectedMarket}
                  isConnected={Boolean(publicKey)}
                  isSubmitting={isSubmitting}
                  onPlaceTrade={handlePlaceTrade}
                  onConnectBurner={connectBurner}
                />
              </div>

              {/* Right Sidebar: Quick Positions + On-Chain Pool Health */}
              <div className="space-y-4">
                <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-100">
                      Recent Positions ({positions.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setTab("positions")}
                      className="text-xs font-medium text-cyan-400 hover:underline"
                    >
                      Settle & Claim →
                    </button>
                  </div>
                  {positions.length === 0 ? (
                    <p className="mt-3 text-xs text-zinc-500">
                      Pick a quick shape or drag the cyan peak, then click{" "}
                      <strong>Place Curve Trade</strong>. Try <strong>#6 XLM-5M</strong> to test
                      live 3-oracle settlement & XLM payout claiming!
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2.5">
                      {positions.slice(0, 4).map((p) => (
                        <div
                          key={p.id}
                          className="rounded-xl border border-zinc-800 bg-[#09090B] p-3 text-xs"
                        >
                          <div className="flex items-center justify-between font-semibold">
                            <span className="text-cyan-400">
                              #{p.marketId} {p.marketSymbol}
                            </span>
                            <span className="font-mono text-emerald-400">
                              Peak {p.peakPayout.toFixed(1)} XLM
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-zinc-400">
                            Pos #{p.positionId} · Stake {p.stake} XLM
                          </div>
                          <div className="mt-1 flex justify-between text-[11px] text-zinc-500">
                            <span>{p.claimed ? "Claimed ✓" : p.createdAt}</span>
                            {p.txHash && (
                              <a
                                href={`https://stellar.expert/explorer/testnet/tx/${p.txHash}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-cyan-400 hover:underline"
                              >
                                Explorer ↗
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-4 text-xs text-zinc-400">
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Live On-Chain Pool Metrics
                  </h3>
                  <div className="mt-3 space-y-2 font-mono text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-zinc-500">LP Vault Backing</span>
                      <span className="text-zinc-200">{selectedMarket.bXlm?.toFixed(0) ?? 500} XLM</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Open Trader Collateral</span>
                      <span className="text-zinc-200">
                        {selectedMarket.totalCollateralXlm?.toFixed(2) ?? "0.00"} XLM
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">pm-AMM Decay Factor</span>
                      <span className="text-cyan-400">
                        {(selectedMarket.decayRatio * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Oracle Circuit Breaker</span>
                      <span className="text-emerald-400">≤3% Dev · ≤5m Fresh</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
