import React, { useCallback, useEffect, useState } from "react";
import { ApsisLogo } from "@/components/ApsisLogo";
import { CurveTrader, type MarketSpec, type PlacedPosition } from "@/components/CurveTrader";
import { LandingView } from "@/components/LandingView";
import { DashboardView } from "@/components/DashboardView";
import { useWallet } from "@/context/WalletContext";
import { decayedK, type CurveParams } from "@/lib/amm";
import {
  fetchAllOnChainMarkets,
  submitClaimOnTestnet,
  submitTradeSizedOnTestnet,
  type OnChainMarket,
} from "@/lib/stellar";

type Route =
  | { page: "landing" }
  | { page: "market"; marketId: number }
  | { page: "dashboard" };

function parseRoute(pathname: string): Route {
  if (pathname.startsWith("/dashboard")) return { page: "dashboard" };
  const m = pathname.match(/^\/market\/(\d+)/);
  if (m) return { page: "market", marketId: Number(m[1]) };
  return { page: "landing" };
}

const BASE_METADATA: Record<
  string,
  {
    title: string;
    category: "Fast" | "Crypto" | "Macro";
    unit: string;
    suffix?: string;
    yieldApy: string;
    rangeHalf: number;
  }
> = {
  "XLM-5M": {
    title: "XLM / USD",
    category: "Fast",
    unit: "$",
    yieldApy: "5.2% APY",
    rangeHalf: 0.08,
  },
  "XLM-USD": {
    title: "XLM / USD",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.8% APY",
    rangeHalf: 0.12,
  },
  "BTC-USD": {
    title: "BTC / USD",
    category: "Crypto",
    unit: "$",
    yieldApy: "5.1% APY",
    rangeHalf: 22000,
  },
  "ETH-USD": {
    title: "ETH / USD",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.9% APY",
    rangeHalf: 950,
  },
  "SOL-USD": {
    title: "SOL / USD",
    category: "Crypto",
    unit: "$",
    yieldApy: "4.6% APY",
    rangeHalf: 60,
  },
  "FED-BPS": {
    title: "FOMC Rate Cut",
    category: "Macro",
    unit: "",
    suffix: " bps",
    yieldApy: "4.8% APY",
    rangeHalf: 50,
  },
};

const FALLBACK_MARKETS: MarketSpec[] = [
  {
    id: 8,
    symbol: "XLM-5M",
    title: "XLM / USD",
    category: "Fast",
    unit: "$",
    minPrice: 0.04,
    maxPrice: 0.2,
    marketCurve: { mu: 0.116, sigma: 0.018, skew: 0 },
    kPool: 40,
    decayRatio: 0.94,
    yieldApy: "5.2% APY",
    oracleMedian: 0.116,
    oracleSources: ["Coinbase", "Kraken"],
  },
  {
    id: 1,
    symbol: "XLM-USD",
    title: "XLM / USD",
    category: "Crypto",
    unit: "$",
    minPrice: 0.04,
    maxPrice: 0.25,
    marketCurve: { mu: 0.12, sigma: 0.03, skew: 0.1 },
    kPool: 50,
    decayRatio: 0.95,
    yieldApy: "4.8% APY",
    oracleMedian: 0.116,
    oracleSources: ["Coinbase", "Kraken"],
  },
  {
    id: 2,
    symbol: "BTC-USD",
    title: "BTC / USD",
    category: "Crypto",
    unit: "$",
    minPrice: 75000,
    maxPrice: 120000,
    marketCurve: { mu: 96500, sigma: 5500, skew: 0.15 },
    kPool: 120,
    decayRatio: 0.95,
    yieldApy: "5.1% APY",
    oracleMedian: 96500,
    oracleSources: ["Coinbase", "Kraken"],
  },
  {
    id: 4,
    symbol: "ETH-USD",
    title: "ETH / USD",
    category: "Crypto",
    unit: "$",
    minPrice: 2500,
    maxPrice: 4400,
    marketCurve: { mu: 3450, sigma: 240, skew: 0.1 },
    kPool: 100,
    decayRatio: 0.95,
    yieldApy: "4.9% APY",
    oracleMedian: 3450,
    oracleSources: ["Coinbase", "Kraken"],
  },
  {
    id: 3,
    symbol: "SOL-USD",
    title: "SOL / USD",
    category: "Crypto",
    unit: "$",
    minPrice: 140,
    maxPrice: 260,
    marketCurve: { mu: 198, sigma: 14, skew: -0.05 },
    kPool: 80,
    decayRatio: 0.95,
    yieldApy: "4.6% APY",
    oracleMedian: 198,
    oracleSources: ["Coinbase", "Kraken"],
  },
  {
    id: 5,
    symbol: "FED-BPS",
    title: "FOMC Rate Cut",
    category: "Macro",
    unit: "",
    suffix: " bps",
    minPrice: -25,
    maxPrice: 75,
    marketCurve: { mu: 25, sigma: 15, skew: -0.1 },
    kPool: 60,
    decayRatio: 0.96,
    yieldApy: "4.8% APY",
    oracleMedian: 25,
    oracleSources: ["CME", "Polymarket"],
  },
];

function mapOnChainToSpec(
  m: OnChainMarket,
  livePrices: Record<string, { median: number; spreadPct: number; sources: { source: string }[] }>,
): MarketSpec {
  const meta = BASE_METADATA[m.symbol] ?? {
    title: m.symbol,
    category: "Crypto" as const,
    unit: "$",
    yieldApy: "4.8% APY",
    rangeHalf: Math.max(m.sigma * 4, m.mu * 0.25),
  };
  const priceBundle = livePrices[m.symbol];
  const center = priceBundle?.median ?? m.mu;
  const half = Math.max(meta.rangeHalf, m.sigma * 3.5);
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
    minPrice: Math.max(m.symbol === "FED-BPS" ? -25 : 0.01, Math.min(center, m.mu) - half),
    maxPrice: Math.max(center, m.mu) + half,
    marketCurve: { mu: m.mu, sigma: m.sigma, skew: m.skew },
    kPool: m.k0,
    decayRatio,
    yieldApy: meta.yieldApy,
    oracleMedian: priceBundle?.median ?? m.mu,
    oracleSources: priceBundle?.sources?.map((s) => s.source) ?? ["Coinbase", "Kraken"],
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

  const [route, setRoute] = useState<Route>(() =>
    typeof window !== "undefined" ? parseRoute(window.location.pathname) : { page: "landing" },
  );
  const [filter, setFilter] = useState<"All" | "Fast" | "Crypto" | "Macro">("All");
  const [markets, setMarkets] = useState<MarketSpec[]>(FALLBACK_MARKETS);
  const [positions, setPositions] = useState<PlacedPosition[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSettlingId, setIsSettlingId] = useState<number | null>(null);
  const [isClaimingId, setIsClaimingId] = useState<string | null>(null);
  const [isRolling, setIsRolling] = useState(false);
  const [toast, setToast] = useState<{ msg: string; url?: string; kind?: "ok" | "err" } | null>(null);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, "", path);
    setRoute(parseRoute(path));
    setToast(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!publicKey) {
      setPositions([]);
      return;
    }
    try {
      const saved = localStorage.getItem(`apsis_positions_${publicKey}`);
      if (saved) setPositions(JSON.parse(saved));
    } catch {
      // ignore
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

  const syncLiveData = useCallback(async () => {
    try {
      const [priceRes, onChain] = await Promise.all([
        fetch("/api/prices")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetchAllOnChainMarkets().catch(() => []),
      ]);
      const livePrices = priceRes?.prices ?? {};
      if (onChain.length > 0) {
        const mapped = onChain
          .map((m) => mapOnChainToSpec(m, livePrices))
          .sort((a, b) => {
            if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
            if (a.category === "Fast" && b.category !== "Fast") return -1;
            if (b.category === "Fast" && a.category !== "Fast") return 1;
            return b.id - a.id;
          });
        setMarkets(mapped);
      }
    } catch {
      // keep fallback
    }
  }, []);

  useEffect(() => {
    syncLiveData();
    const timer = setInterval(syncLiveData, 25_000);
    return () => clearInterval(timer);
  }, [syncLiveData]);

  const activeMarket =
    route.page === "market"
      ? markets.find((m) => m.id === route.marketId) ?? markets[0]
      : markets[0];

  const handlePlaceTrade = async (
    to: CurveParams,
    stake: number,
    peakPayout: number,
    beLow: number | null,
    beHigh: number | null,
  ) => {
    if (!secretKey) return;
    setIsSubmitting(true);
    setToast(null);
    try {
      const res = await submitTradeSizedOnTestnet({
        secretKey,
        marketId: activeMarket.id,
        to,
        stakeXlm: stake,
      });

      const newPos: PlacedPosition = {
        id: `${activeMarket.id}-${res.positionId}-${Date.now()}`,
        positionId: res.positionId,
        marketId: activeMarket.id,
        marketSymbol: activeMarket.symbol,
        unit: activeMarket.unit,
        from: activeMarket.marketCurve,
        to,
        stake,
        peakPayout,
        breakEvenLow: beLow,
        breakEvenHigh: beHigh,
        txHash: res.txHash,
        createdAt: new Date().toLocaleTimeString(),
      };

      savePositions((prev) => [newPos, ...prev]);
      setToast({
        msg: `Trade confirmed · Position #${res.positionId}`,
        url: res.explorerUrl,
        kind: "ok",
      });
      await Promise.all([refreshBalance(), syncLiveData()]);
    } catch (e) {
      setToast({
        msg: e instanceof Error ? e.message : String(e),
        kind: "err",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSettleMarket = async (marketId: number, symbol: string) => {
    setIsSettlingId(marketId);
    setToast(null);
    try {
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketId, symbol }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Settlement failed");
      setToast({
        msg: `Settled #${marketId} @ ${Number(data.outcome).toFixed(3)}`,
        url: data.explorerUrl,
        kind: "ok",
      });
      await syncLiveData();
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setIsSettlingId(null);
    }
  };

  const handleClaimPosition = async (pos: PlacedPosition) => {
    if (!secretKey) return;
    setIsClaimingId(pos.id);
    setToast(null);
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
      setToast({
        msg: `Claimed +${res.payoutXlm.toFixed(2)} XLM`,
        url: res.explorerUrl,
        kind: "ok",
      });
      await refreshBalance();
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setIsClaimingId(null);
    }
  };

  const handleRollFastMarket = async () => {
    setIsRolling(true);
    setToast(null);
    try {
      const res = await fetch("/api/roll-fast-market", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed");
      await syncLiveData();
      if (data.marketId) navigate(`/market/${data.marketId}`);
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setIsRolling(false);
    }
  };

  const fmtSpot = (m: MarketSpec) => {
    const d = m.maxPrice < 10 ? 3 : m.maxPrice < 500 ? 1 : 0;
    return `${m.unit}${m.oracleMedian.toLocaleString(undefined, {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    })}${m.suffix ?? ""}`;
  };

  return (
    <div className="min-h-screen bg-black text-white">
      {/* Minimal Cash App Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-900 bg-black/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="flex items-center gap-2.5"
            >
              <ApsisLogo className="h-8 w-8" />
              <span className="text-lg font-black tracking-tight text-white">Apsis</span>
            </button>

            <nav className="flex items-center gap-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => navigate("/")}
                className={`rounded-full px-3.5 py-1.5 transition ${
                  route.page === "landing" || route.page === "market"
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-500 hover:text-white"
                }`}
              >
                Markets
              </button>
              <button
                type="button"
                onClick={() => navigate("/dashboard")}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 transition ${
                  route.page === "dashboard"
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-500 hover:text-white"
                }`}
              >
                Dashboard
                {positions.length > 0 && (
                  <span className="rounded-full bg-[#00D632] px-1.5 text-[10px] font-black text-black">
                    {positions.length}
                  </span>
                )}
              </button>
            </nav>
          </div>

          <div>
            {publicKey ? (
              <div className="flex items-center gap-2 rounded-full border border-zinc-800 bg-[#0A0A0C] px-3.5 py-1.5 text-xs font-bold">
                <span className="h-2 w-2 rounded-full bg-[#00D632]" />
                <span className="font-mono text-[#00D632]">
                  {xlmBalance ? `${Number(xlmBalance).toFixed(0)} XLM` : "..."}
                </span>
                <span className="hidden font-mono text-zinc-500 sm:inline">
                  {publicKey.slice(0, 4)}…{publicKey.slice(-4)}
                </span>
                <button
                  type="button"
                  onClick={disconnect}
                  className="ml-1 text-zinc-500 hover:text-white"
                >
                  ×
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={connectBurner}
                disabled={isFunding}
                className="rounded-full bg-[#00D632] px-4 py-2 text-xs font-black text-black transition hover:brightness-110 disabled:opacity-60"
              >
                {isFunding ? "Funding..." : "Connect"}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 pb-16">
        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-300">
            {error}
          </div>
        )}
        {toast && (
          <div
            className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-semibold ${
              toast.kind === "err"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                : "border-[#00D632]/40 bg-[#00D632]/10 text-[#00D632]"
            }`}
          >
            <span>{toast.msg}</span>
            {toast.url && (
              <a
                href={toast.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-white"
              >
                Explorer ↗
              </a>
            )}
          </div>
        )}

        {route.page === "landing" && (
          <LandingView
            markets={markets}
            filter={filter}
            onFilterChange={setFilter}
            onSelectMarket={(id) => navigate(`/market/${id}`)}
            onRollFastMarket={handleRollFastMarket}
            isRolling={isRolling}
          />
        )}

        {route.page === "market" && (
          <div className="mx-auto max-w-3xl space-y-5">
            {/* Dedicated Market Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="rounded-full border border-zinc-800 bg-[#0A0A0C] px-3.5 py-1.5 text-xs font-bold text-zinc-300 hover:border-white hover:text-white"
                >
                  ← Markets
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="font-mono text-xl font-black text-white">
                      {activeMarket.symbol}
                    </h1>
                    <span className="text-xs font-semibold text-zinc-500">#{activeMarket.id}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[10px] font-semibold uppercase text-zinc-500">Spot</div>
                  <div className="font-mono text-lg font-black text-white">
                    {fmtSpot(activeMarket)}
                  </div>
                </div>
                {!activeMarket.resolved && (
                  <button
                    type="button"
                    disabled={isSettlingId === activeMarket.id}
                    onClick={() => handleSettleMarket(activeMarket.id, activeMarket.symbol)}
                    className="rounded-full border border-zinc-800 bg-[#0A0A0C] px-3.5 py-1.5 text-xs font-bold text-zinc-300 hover:border-[#00D632] hover:text-[#00D632] disabled:opacity-50"
                  >
                    {isSettlingId === activeMarket.id ? "Settling..." : "Settle"}
                  </button>
                )}
              </div>
            </div>

            <CurveTrader
              market={activeMarket}
              isConnected={Boolean(publicKey)}
              isSubmitting={isSubmitting}
              onPlaceTrade={handlePlaceTrade}
              onConnectBurner={connectBurner}
            />
          </div>
        )}

        {route.page === "dashboard" && (
          <DashboardView
            positions={positions}
            markets={markets}
            xlmBalance={xlmBalance}
            isSettlingId={isSettlingId}
            isClaimingId={isClaimingId}
            onSettleMarket={handleSettleMarket}
            onClaimPosition={handleClaimPosition}
            onOpenMarket={(id) => navigate(`/market/${id}`)}
          />
        )}
      </main>
    </div>
  );
}
