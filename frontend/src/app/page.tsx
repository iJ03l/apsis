"use client";

import React, { useState } from "react";
import { ApsisLogo } from "@/components/ApsisLogo";
import { CurveTrader, type MarketSpec, type PlacedPosition } from "@/components/CurveTrader";
import { useWallet } from "@/context/WalletContext";
import { type CurveParams } from "@/lib/amm";
import { APSIS_CONTRACT_ID, submitTradeSizedOnTestnet } from "@/lib/stellar";

const MARKETS: MarketSpec[] = [
  {
    id: 1,
    symbol: "XLM-USD",
    title: "XLM/USD Continuous Price Distribution (24h)",
    unit: "$",
    minPrice: 0.2,
    maxPrice: 0.7,
    marketCurve: { mu: 0.42, sigma: 0.06, skew: 0.1 },
    kPool: 50,
    decayRatio: 0.84,
    yieldApy: "4.8% T-Bill",
    oracleMedian: 0.421,
    oracleSources: ["Reflector", "Pyth", "RedStone"],
  },
  {
    id: 2,
    symbol: "BTC-USD",
    title: "BTC/USD Year-End Continuous Range (Protocol 30)",
    unit: "$",
    minPrice: 80000,
    maxPrice: 120000,
    marketCurve: { mu: 96500, sigma: 5500, skew: 0.15 },
    kPool: 120,
    decayRatio: 0.76,
    yieldApy: "5.1% Blend",
    oracleMedian: 96420,
    oracleSources: ["Reflector", "Pyth", "Chainlink"],
  },
  {
    id: 3,
    symbol: "SOL-USD",
    title: "SOL/USD 5-Minute Rolling Volatility Curve",
    unit: "$",
    minPrice: 140,
    maxPrice: 260,
    marketCurve: { mu: 198, sigma: 14, skew: -0.05 },
    kPool: 80,
    decayRatio: 0.91,
    yieldApy: "4.5% DeFindex",
    oracleMedian: 198.4,
    oracleSources: ["Reflector", "Pyth", "RedStone"],
  },
];

export default function HomePage() {
  const { publicKey, secretKey, xlmBalance, isFunding, error, connectBurner, refreshBalance, disconnect } = useWallet();
  const [selectedMarket, setSelectedMarket] = useState<MarketSpec>(MARKETS[0]);
  const [positions, setPositions] = useState<PlacedPosition[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txStatus, setTxStatus] = useState<{ msg: string; url?: string } | null>(null);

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
        id: res.positionId,
        marketSymbol: selectedMarket.symbol,
        from: selectedMarket.marketCurve,
        to,
        stake,
        peakPayout,
        breakEvenLow: beLow,
        breakEvenHigh: beHigh,
        txHash: res.txHash,
        createdAt: new Date().toLocaleTimeString(),
      };

      setPositions((prev) => [newPos, ...prev]);
      setTxStatus({
        msg: `Confirmed on Stellar Testnet (${res.txHash.slice(0, 12)}...) — 64-pt max-loss certificate verified on-chain.`,
        url: res.explorerUrl,
      });
      await refreshBalance();
    } catch (e) {
      setTxStatus({
        msg: `Tx error: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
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

          <div className="flex items-center gap-3">
            {publicKey ? (
              <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#111115] px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono text-zinc-200">
                  {publicKey.slice(0, 5)}...{publicKey.slice(-4)}
                </span>
                <span className="text-zinc-500">|</span>
                <span className="font-mono font-semibold text-cyan-400">
                  {xlmBalance ?? "..."} XLM
                </span>
                <button
                  type="button"
                  onClick={disconnect}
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
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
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

        {/* Market Selector */}
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {MARKETS.map((m) => {
            const active = m.id === selectedMarket.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedMarket(m)}
                className={`rounded-xl border p-3.5 text-left transition ${
                  active
                    ? "border-cyan-400/60 bg-cyan-500/5"
                    : "border-zinc-800 bg-[#111115] hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-cyan-400">{m.symbol}</span>
                  <span className="text-[11px] text-emerald-400">{m.yieldApy}</span>
                </div>
                <div className="mt-1 text-xs font-medium text-zinc-200 line-clamp-1">{m.title}</div>
                <div className="mt-1 font-mono text-xs text-zinc-400">
                  Median: {m.unit}
                  {m.oracleMedian.toLocaleString()}
                </div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <CurveTrader
              market={selectedMarket}
              isConnected={Boolean(publicKey)}
              isSubmitting={isSubmitting}
              onPlaceTrade={handlePlaceTrade}
            />
          </div>

          {/* Right Rail: Positions & Protocol Specs */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-100">Open Curve Positions</h3>
                <a
                  href={`https://lab.stellar.org/r/testnet/contract/${APSIS_CONTRACT_ID}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[10px] text-cyan-400 hover:underline"
                >
                  Contract ↗
                </a>
              </div>
              {positions.length === 0 ? (
                <p className="mt-3 text-xs text-zinc-500">
                  No active positions yet. Drag the curve and place a fixed-stake trade to test the
                  64-point max-loss certificate on Stellar Testnet.
                </p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {positions.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-zinc-800 bg-[#09090B] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span className="text-cyan-400">{p.marketSymbol}</span>
                        <span className="font-mono text-emerald-400">
                          Peak +{p.peakPayout.toFixed(2)}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-400">
                        μ={p.to.mu.toFixed(2)} · σ={p.to.sigma.toFixed(2)} · skew=
                        {p.to.skew.toFixed(2)}
                      </div>
                      <div className="mt-1 flex justify-between text-[11px] text-zinc-500">
                        <span>Stake: {p.stake} XLM</span>
                        {p.txHash ? (
                          <a
                            href={`https://stellar.expert/explorer/testnet/tx/${p.txHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-cyan-400 hover:underline"
                          >
                            Tx ↗
                          </a>
                        ) : (
                          <span>{p.createdAt}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-4 text-xs text-zinc-400">
              <h3 className="text-sm font-semibold text-zinc-100">Apsis Protocol Guarantees</h3>
              <ul className="mt-2.5 space-y-2">
                <li>
                  <span className="font-semibold text-zinc-200">Split-Normal AMM:</span> Asymmetric
                  skew ∈ [-0.5, 0.5] with closed-form unit normalization.
                </li>
                <li>
                  <span className="font-semibold text-zinc-200">64-Pt Max-Loss Certificate:</span>{" "}
                  Verified on-chain with Mh²/8 curvature slack; vault ≥ total collateral always.
                </li>
                <li>
                  <span className="font-semibold text-zinc-200">pm-AMM Time Decay:</span> Liquidity
                  scales as k₀((T-t)/T)⁵⁄⁴ lazily on every trade.
                </li>
                <li>
                  <span className="font-semibold text-zinc-200">Multi-Oracle Guard:</span>{" "}
                  Rejects stale (&gt;5m) or &gt;3% deviated feeds at resolution.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
