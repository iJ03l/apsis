import React, { useCallback, useEffect, useState } from "react";
import { ApsisLogo } from "@/components/ApsisLogo";
import { CurveTrader, type MarketSpec, type PlacedPosition } from "@/components/CurveTrader";
import { LandingView, formatCountdown } from "@/components/LandingView";
import { DashboardView, TradeHistoryCard } from "@/components/DashboardView";
import { WalletModal } from "@/components/WalletModal";
import { useWallet } from "@/context/WalletContext";
import { decayedK, type CurveParams } from "@/lib/amm";
import {
  APSIS_CONTRACT_ID,
  APSIS_LEGACY_CONTRACT_ID,
  fetchAllUsdcMarketsOnChain,
  fetchPositionOnChain,
  submitClaimOnTestnet,
  submitTradeSizedOnTestnet,
  type OnChainMarket,
} from "@/lib/stellar";

const posContractId = (p: PlacedPosition) => p.contractId ?? APSIS_LEGACY_CONTRACT_ID;

type Route =
  | { page: "landing" }
  | { page: "market"; marketId: number; contractId?: string }
  | { page: "dashboard" };

function parseRoute(pathname: string): Route {
  if (pathname.startsWith("/dashboard")) return { page: "dashboard" };
  const withContract = pathname.match(/^\/market\/(C[A-Z0-9]+)\/(\d+)/);
  if (withContract) {
    return { page: "market", contractId: withContract[1], marketId: Number(withContract[2]) };
  }
  const m = pathname.match(/^\/market\/(\d+)/);
  if (m) return { page: "market", marketId: Number(m[1]) };
  return { page: "landing" };
}

function marketPath(market: { id: number; contractId: string }): string {
  return `/market/${market.contractId}/${market.id}`;
}

const BASE_METADATA: Record<
  string,
  {
    title: string;
    laymanContext: string;
    category: "5m" | "15m" | "Macro";
    unit: string;
    suffix?: string;
    yieldApy: string;
    rangeHalf: number;
  }
> = {
  "BTC-5M": {
    title: "BTC / USD (5m)",
    laymanContext: "Predict where Bitcoin settles in 5 minutes.",
    category: "5m",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: 500,
  },
  "SOL-5M": {
    title: "SOL / USD (5m)",
    laymanContext: "Predict where Solana settles in 5 minutes.",
    category: "5m",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: 1.5,
  },
  "XLM-5M": {
    title: "XLM / USD (5m)",
    laymanContext: "Predict where Stellar Lumens settles in 5 minutes.",
    category: "5m",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: 0.05,
  },
  "ETH-5M": {
    title: "ETH / USD (5m)",
    laymanContext: "Predict where Ethereum settles in 5 minutes.",
    category: "5m",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: 24,
  },
  "BTC-15M": {
    title: "BTC / USD (15m)",
    laymanContext: "Predict Bitcoin's 15-minute price range.",
    category: "15m",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: 950,
  },
  "FED-BPS": {
    title: "FOMC Rate Cut",
    laymanContext: "Paused. There is no free live Fed data source, so this market cannot settle honestly.",
    category: "Macro",
    unit: "",
    suffix: " bps",
    yieldApy: "Trading fees",
    rangeHalf: 50,
  },
};

function mapOnChainToSpec(
  m: OnChainMarket,
  livePrices: Record<
    string,
    { median: number | null; spreadPct: number | null; sources: { source: string }[] }
  >,
): MarketSpec {
  const meta = BASE_METADATA[m.symbol] ?? {
    title: m.symbol,
    laymanContext: `Predict where ${m.symbol} settles at expiry.`,
    category: (m.symbol.endsWith("-15M") ? "15m" : m.symbol.endsWith("-5M") ? "5m" : "Macro") as
      | "5m"
      | "15m"
      | "Macro",
    unit: "$",
    yieldApy: "Trading fees",
    rangeHalf: Math.max(m.sigma * 3.5, m.mu * 0.08),
  };
  const priceBundle = livePrices[m.symbol];
  const liveMedian = priceBundle?.median ?? null;
  const center = liveMedian ?? m.mu;
  const half = Math.max(meta.rangeHalf, m.sigma * 3.2);
  const nowMs = Date.now();
  const kNow = decayedK(m.k0, 1.25, m.startTsMs, m.endTsMs, nowMs);
  const decayRatio = m.k0 > 0 ? Math.max(0.05, Math.min(1, kNow / m.k0)) : 0;

  return {
    id: m.id,
    contractId: m.contractId,
    symbol: m.symbol,
    title: meta.title,
    laymanContext: meta.laymanContext,
    category: meta.category,
    unit: meta.unit,
    suffix: meta.suffix,
    minPrice: Math.max(m.symbol === "FED-BPS" ? -25 : 0.01, Math.min(center, m.mu) - half),
    maxPrice: Math.max(center, m.mu) + half,
    marketCurve: { mu: m.mu, sigma: m.sigma, skew: m.skew },
    kPool: m.k0,
    decayRatio,
    yieldApy: meta.yieldApy,
    oracleMedian: liveMedian ?? m.mu,
    oracleSources: priceBundle?.sources?.map((s) => s.source) ?? [],
    spreadPct: priceBundle?.spreadPct ?? undefined,
    startTsMs: m.startTsMs,
    endTsMs: m.endTsMs,
    antiSnipeMs: m.antiSnipeMs,
    resolved: m.resolved,
    outcome: m.outcome,
    voided: m.voided,
    tradingHalted: m.tradingHalted || m.symbol === "FED-BPS",
    livePriceAvailable: liveMedian !== null && m.symbol !== "FED-BPS",
    bUsdc: m.bUsdc,
    totalCollateralUsdc: m.totalCollateralUsdc,
    positionCount: m.positionCount,
  };
}

export default function HomePage() {
  const {
    publicKey,
    secretKey,
    mode,
    usdcBalance,
    isFunding,
    error,
    connectBurner,
    connectFreighter,
    claimUsdcFaucet,
    signExternalTx,
    refreshBalance,
    disconnect,
  } = useWallet();

  const [route, setRoute] = useState<Route>(() =>
    typeof window !== "undefined" ? parseRoute(window.location.pathname) : { page: "landing" },
  );
  const [filter, setFilter] = useState<"All" | "5m" | "15m" | "Macro">("All");
  const [markets, setMarkets] = useState<MarketSpec[]>([]);
  const [positions, setPositions] = useState<PlacedPosition[]>([]);
  const [showWalletModal, setShowWalletModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSettlingId, setIsSettlingId] = useState<number | null>(null);
  const [isClaimingId, setIsClaimingId] = useState<string | null>(null);
  const [isRolling, setIsRolling] = useState(false);
  const [toast, setToast] = useState<{ msg: string; url?: string; kind?: "ok" | "err" } | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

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
      const saved = localStorage.getItem(`apsis_usdc_positions_${publicKey}`);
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
          localStorage.setItem(`apsis_usdc_positions_${publicKey}`, JSON.stringify(next));
        }
        return next;
      });
    },
    [publicKey],
  );

  const positionsRef = React.useRef<PlacedPosition[]>([]);
  positionsRef.current = positions;
  const positionMarketKey = Array.from(new Set(positions.map((p) => p.marketId)))
    .sort((a, b) => a - b)
    .join(",");

  const syncLiveData = useCallback(async () => {
    try {
      const extraIds = Array.from(new Set(positionsRef.current.map((p) => p.marketId)));
      const [priceRes, onChain] = await Promise.all([
        fetch("/api/prices")
          .then(async (r) => {
            if (!r.ok) return null;
            const contentType = r.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) return null;
            return r.json();
          })
          .catch(() => null),
        fetchAllUsdcMarketsOnChain(extraIds).catch(() => []),
      ]);
      const livePrices = priceRes?.prices ?? {};
      if (onChain.length > 0) {
        const nowMs = Date.now();
        const rank = (m: MarketSpec) => {
          if (m.resolved || m.voided) return 3;
          if (m.contractId === APSIS_CONTRACT_ID && !m.tradingHalted && nowMs < m.endTsMs) return 0;
          if (m.contractId === APSIS_CONTRACT_ID) return 1;
          return 2;
        };
        const mapped = onChain
          .map((m) => mapOnChainToSpec(m, livePrices))
          .sort((a, b) => {
            const diff = rank(a) - rank(b);
            if (diff !== 0) return diff;
            return b.id - a.id;
          });
        setMarkets(mapped);

        // Sync exact on-chain claimed state & payout for any user positions on resolved markets
        const toCheck = positionsRef.current.filter((p) => {
          const cid = posContractId(p);
          const m = mapped.find((mk) => mk.id === p.marketId && mk.contractId === cid);
          return !p.claimed && Boolean(m?.resolved || m?.voided);
        });
        if (toCheck.length > 0) {
          const checks = await Promise.allSettled(
            toCheck.map((p) =>
              fetchPositionOnChain(p.marketId, p.positionId, posContractId(p)),
            ),
          );
          const updates = new Map<string, { claimed: boolean; payout: number }>();
          checks.forEach((res, idx) => {
            if (res.status !== "fulfilled") return;
            const onP = res.value;
            const orig = toCheck[idx];
            const cid = posContractId(orig);
            const m = mapped.find((mk) => mk.id === orig.marketId && mk.contractId === cid);
            if (!m) return;
            if (m.voided) {
              updates.set(orig.id, {
                claimed: onP.claimed,
                payout: onP.collateralUsdc,
              });
              return;
            }
            if (m.outcome === undefined) return;
            // Exact on-chain formula: max(0, collateral + k * (g(X) - f(X)))
            const sF = m.outcome < onP.fromMu ? onP.fromSigma * (1 - onP.fromSkew) : onP.fromSigma * (1 + onP.fromSkew);
            const sT = m.outcome < onP.toMu ? onP.toSigma * (1 - onP.toSkew) : onP.toSigma * (1 + onP.toSkew);
            const inv = 1 / Math.sqrt(2 * Math.PI);
            const fX = (inv / onP.fromSigma) * Math.exp(-0.5 * Math.pow((m.outcome - onP.fromMu) / sF, 2));
            const gX = (inv / onP.toSigma) * Math.exp(-0.5 * Math.pow((m.outcome - onP.toMu) / sT, 2));
            // On-chain pnl_stroops = p.k * (gX - fX), and onP.k = p.k / 1e9, so pnl_usdc = onP.k * (1e9 / 1e7) * (gX - fX)
            const exactPayout = Math.max(0, onP.collateralUsdc + onP.k * 100 * (gX - fX));
            updates.set(orig.id, { claimed: onP.claimed, payout: exactPayout });
          });
          if (updates.size > 0) {
            savePositions((prev) =>
              prev.map((p) => {
                const u = updates.get(p.id);
                if (!u) return p;
                return {
                  ...p,
                  claimed: p.claimed || u.claimed,
                  claimedPayout: u.claimed ? (p.claimedPayout ?? u.payout) : p.claimedPayout,
                  onChainPayout: u.payout,
                };
              }),
            );
          }
        }
      }
    } catch {
      // keep existing
    }
  }, [savePositions]);

  useEffect(() => {
    syncLiveData();
    const timer = setInterval(syncLiveData, 20_000);
    return () => clearInterval(timer);
  }, [syncLiveData, positionMarketKey]);

  const activeMarket =
    route.page === "market"
      ? (route.contractId
          ? markets.find((m) => m.id === route.marketId && m.contractId === route.contractId)
          : markets.find((m) => m.id === route.marketId && m.contractId === APSIS_CONTRACT_ID) ??
            markets.find((m) => m.id === route.marketId)) ?? markets[0]
      : markets[0];

  const handlePlaceTrade = async (
    to: CurveParams,
    stake: number,
    peakPayout: number,
    beLow: number | null,
    beHigh: number | null,
  ) => {
    if (!publicKey || !activeMarket) return;
    setIsSubmitting(true);
    setToast(null);
    try {
      const res = await submitTradeSizedOnTestnet({
        publicKey,
        secretKey,
        signExternal: mode === "freighter" ? signExternalTx : undefined,
        marketId: activeMarket.id,
        to,
        stakeUsdc: stake,
        contractId: activeMarket.contractId,
      });

      const newPos: PlacedPosition = {
        id: `${activeMarket.id}-${res.positionId}-${Date.now()}`,
        positionId: res.positionId,
        marketId: activeMarket.id,
        contractId: activeMarket.contractId,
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
        msg: `Confirmed · $${stake} USDC on ${activeMarket.symbol} (Pos #${res.positionId})`,
        url: res.explorerUrl,
        kind: "ok",
      });
      await Promise.all([refreshBalance(), syncLiveData()]);
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSettleMarket = async (marketId: number, symbol: string) => {
    setIsSettlingId(marketId);
    setToast(null);
    try {
      const market = markets.find((m) => m.id === marketId && m.symbol === symbol);
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketId, symbol, contractId: market?.contractId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Settlement failed");
      setToast({
        msg: `Settled #${marketId} (${symbol}) @ ${Number(data.outcome).toFixed(3)} via 3-Oracle Relay`,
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
    if (!publicKey) return;
    setIsClaimingId(pos.id);
    setToast(null);
    try {
      const res = await submitClaimOnTestnet({
        publicKey,
        secretKey,
        signExternal: mode === "freighter" ? signExternalTx : undefined,
        marketId: pos.marketId,
        positionId: pos.positionId,
        contractId: posContractId(pos),
      });
      savePositions((prev) =>
        prev.map((p) =>
          p.id === pos.id
            ? { ...p, claimed: true, claimedPayout: res.payoutUsdc, claimTxHash: res.txHash }
            : p,
        ),
      );
      setToast({
        msg: `Claimed +$${res.payoutUsdc.toFixed(2)} USDC`,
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

  const handleRollMarket = async (symbol: string) => {
    setIsRolling(true);
    setToast(null);
    try {
      const res = await fetch("/api/roll-fast-market", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to launch round");
      await syncLiveData();
      if (data.marketId) navigate(`/market/${APSIS_CONTRACT_ID}/${data.marketId}`);
    } catch (e) {
      setToast({ msg: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setIsRolling(false);
    }
  };

  const fmtSpot = (m: MarketSpec) => {
    if (!m.livePriceAvailable) return "Unavailable";
    const d = m.maxPrice < 10 ? 3 : m.maxPrice < 500 ? 1 : 0;
    return `${m.unit}${m.oracleMedian.toLocaleString(undefined, {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    })}${m.suffix ?? ""}`;
  };

  return (
    <div className="min-h-screen text-white">
      {/* Minimal Cash App Dark Field Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-900/90 bg-[#050507]/85 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="flex items-center gap-2.5"
            >
              <ApsisLogo className="h-8 w-8" />
              <span className="text-xl font-black tracking-tight text-white">Apsis</span>
            </button>

            <nav className="flex items-center gap-1 text-xs font-black">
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
                {(() => {
                  const openCount = positions.filter((p) => {
                    const cid = posContractId(p);
                    const m = markets.find((mk) => mk.id === p.marketId && mk.contractId === cid);
                    return !p.claimed && !m?.resolved && !m?.voided;
                  }).length;
                  return openCount > 0 ? (
                    <span className="rounded-full bg-[#00D632] px-1.5 text-[10px] font-black text-black">
                      {openCount}
                    </span>
                  ) : null;
                })()}
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {publicKey ? (
              <>
                <button
                  type="button"
                  disabled={isFunding}
                  onClick={claimUsdcFaucet}
                  className="hidden rounded-full border border-zinc-800 bg-[#0C0D10] px-3 py-1.5 text-xs font-bold text-zinc-300 hover:border-[#00D632] hover:text-[#00D632] sm:inline-block"
                >
                  {isFunding ? "..." : "+$1k USDC"}
                </button>
                <div className="flex items-center gap-2 rounded-full border border-zinc-800 bg-[#0C0D10] px-3.5 py-1.5 text-xs font-bold text-white">
                  <span className="h-2 w-2 rounded-full bg-[#00D632]" />
                  <span className="font-mono text-[#00D632]">
                    ${usdcBalance ? Number(usdcBalance).toFixed(0) : "0"} USDC
                  </span>
                  <span className="hidden font-mono text-zinc-500 sm:inline">
                    {publicKey.slice(0, 4)}…{publicKey.slice(-4)}
                  </span>
                  <button
                    type="button"
                    onClick={disconnect}
                    className="ml-0.5 text-zinc-500 hover:text-white"
                  >
                    ×
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setShowWalletModal(true)}
                className="rounded-full bg-[#00D632] px-4 py-2 text-xs font-black text-black transition hover:brightness-110"
              >
                Connect Wallet
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 pb-16">
        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-bold text-rose-300">
            {error}
          </div>
        )}
        {toast && (
          <div
            className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-bold ${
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
                className="text-white underline"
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
            onSelectMarket={(id, contractId) =>
              navigate(contractId ? `/market/${contractId}/${id}` : `/market/${id}`)
            }
            onRollMarket={handleRollMarket}
            isRolling={isRolling}
          />
        )}

        {route.page === "market" && activeMarket && (
          <div className="mx-auto max-w-3xl space-y-5">
            {/* Market Page Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="rounded-full border border-zinc-800 bg-[#0C0D10] px-3.5 py-1.5 text-xs font-bold text-zinc-300 hover:border-white hover:text-white"
                >
                  ← Markets
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="font-mono text-2xl font-black text-white">
                      {activeMarket.symbol}
                    </h1>
                    <span className="rounded-full border border-zinc-800 bg-[#0C0D10] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#00D632]">
                      {
                        formatCountdown(
                          activeMarket.endTsMs,
                          activeMarket.antiSnipeMs,
                          activeMarket.resolved,
                        ).label
                      }
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-zinc-500">Live Spot</div>
                  <div className="font-mono text-xl font-black text-white">
                    {fmtSpot(activeMarket)}
                  </div>
                </div>
                {!activeMarket.resolved && Date.now() >= activeMarket.endTsMs && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 font-mono text-[11px] font-bold text-amber-300">
                    Settling…
                  </span>
                )}
              </div>
            </div>

            <CurveTrader
              market={activeMarket}
              isConnected={Boolean(publicKey)}
              isSubmitting={isSubmitting}
              onPlaceTrade={handlePlaceTrade}
              onOpenConnect={() => setShowWalletModal(true)}
            />

            {/* Per-Market Open & Closed Trade History */}
            <TradeHistoryCard
              title={`${activeMarket.symbol} #${activeMarket.id} History`}
              positions={positions.filter(
                (p) =>
                  p.marketId === activeMarket.id &&
                  posContractId(p) === activeMarket.contractId,
              )}
              markets={markets}
              isSettlingId={isSettlingId}
              isClaimingId={isClaimingId}
              onSettleMarket={handleSettleMarket}
              onClaimPosition={handleClaimPosition}
              onOpenMarket={(id, contractId) => {
                const m = markets.find(
                  (mk) => mk.id === id && (!contractId || mk.contractId === contractId),
                );
                navigate(
                  m ? marketPath(m) : contractId ? `/market/${contractId}/${id}` : `/market/${id}`,
                );
              }}
            />
          </div>
        )}

        {route.page === "dashboard" && (
          <DashboardView
            positions={positions}
            markets={markets}
            usdcBalance={usdcBalance}
            isSettlingId={isSettlingId}
            isClaimingId={isClaimingId}
            onSettleMarket={handleSettleMarket}
            onClaimPosition={handleClaimPosition}
            onOpenMarket={(id, contractId) => {
              const m = markets.find(
                (mk) => mk.id === id && (!contractId || mk.contractId === contractId),
              );
              navigate(
                m ? marketPath(m) : contractId ? `/market/${contractId}/${id}` : `/market/${id}`,
              );
            }}
          />
        )}
      </main>

      {showWalletModal && (
        <WalletModal
          isFunding={isFunding}
          onConnectBurner={connectBurner}
          onConnectFreighter={connectFreighter}
          onClose={() => setShowWalletModal(false)}
        />
      )}
    </div>
  );
}
