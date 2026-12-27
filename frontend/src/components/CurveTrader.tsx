"use client";

import React, { useMemo, useRef, useState } from "react";
import { quoteTrade, splitNormalPdf, type CurveParams } from "@/lib/amm";

export interface MarketSpec {
  id: number;
  symbol: string;
  title: string;
  unit: string;
  minPrice: number;
  maxPrice: number;
  marketCurve: CurveParams;
  kPool: number;
  decayRatio: number; // k_t / k_0
  yieldApy: string;
  oracleMedian: number;
  oracleSources: string[];
}

export interface PlacedPosition {
  id: string;
  marketSymbol: string;
  from: CurveParams;
  to: CurveParams;
  stake: number;
  peakPayout: number;
  breakEvenLow: number | null;
  breakEvenHigh: number | null;
  txHash?: string;
  createdAt: string;
}

export function CurveTrader({
  market,
  isConnected,
  isSubmitting,
  onPlaceTrade,
}: {
  market: MarketSpec;
  isConnected: boolean;
  isSubmitting: boolean;
  onPlaceTrade: (to: CurveParams, stake: number, peakPayout: number, beLow: number | null, beHigh: number | null) => Promise<void>;
}) {
  const [mu, setMu] = useState<number>(market.marketCurve.mu);
  const [sigma, setSigma] = useState<number>(market.marketCurve.sigma);
  const [skew, setSkew] = useState<number>(market.marketCurve.skew);
  const [stake, setStake] = useState<number>(25);
  const [dragging, setDragging] = useState<"mu" | "sigma" | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  // Sync defaults when switching markets
  React.useEffect(() => {
    setMu(market.marketCurve.mu);
    setSigma(market.marketCurve.sigma);
    setSkew(market.marketCurve.skew);
  }, [market]);

  const userCurve: CurveParams = useMemo(() => ({ mu, sigma, skew }), [mu, sigma, skew]);

  const quote = useMemo(
    () => quoteTrade(market.kPool * market.decayRatio, market.marketCurve, userCurve, stake),
    [market, userCurve, stake],
  );

  const W = 680;
  const H = 260;
  const PAD_X = 36;
  const PAD_Y = 24;
  const plotW = W - PAD_X * 2;
  const plotH = H - PAD_Y * 2;

  const toX = (price: number) =>
    PAD_X + ((price - market.minPrice) / (market.maxPrice - market.minPrice)) * plotW;
  const fromX = (px: number) => {
    const t = Math.max(0, Math.min(1, (px - PAD_X) / plotW));
    return market.minPrice + t * (market.maxPrice - market.minPrice);
  };

  const { marketPath, userPath, areaPath, maxY } = useMemo(() => {
    const samples = 120;
    const xs: number[] = [];
    const mVals: number[] = [];
    const uVals: number[] = [];
    let peak = 1e-6;

    for (let i = 0; i <= samples; i++) {
      const x = market.minPrice + (i / samples) * (market.maxPrice - market.minPrice);
      const m = splitNormalPdf(x, market.marketCurve);
      const u = splitNormalPdf(x, userCurve);
      xs.push(x);
      mVals.push(m);
      uVals.push(u);
      if (m > peak) peak = m;
      if (u > peak) peak = u;
    }

    const toY = (v: number) => PAD_Y + plotH - (v / (peak * 1.12)) * plotH;

    const mPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${toX(x).toFixed(1)},${toY(mVals[i]).toFixed(1)}`);
    const uPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${toX(x).toFixed(1)},${toY(uVals[i]).toFixed(1)}`);
    const area =
      `${uPts.join(" ")} L${toX(xs[xs.length - 1]).toFixed(1)},${(PAD_Y + plotH).toFixed(1)} ` +
      `L${toX(xs[0]).toFixed(1)},${(PAD_Y + plotH).toFixed(1)} Z`;

    return {
      marketPath: mPts.join(" "),
      userPath: uPts.join(" "),
      areaPath: area,
      maxY: peak * 1.12,
    };
  }, [market, userCurve, plotH]);

  const peakY = PAD_Y + plotH - (splitNormalPdf(mu, userCurve) / maxY) * plotH;
  const spreadHandleX = toX(Math.min(market.maxPrice, mu + sigma * (1 + skew)));
  const spreadHandleY =
    PAD_Y + plotH - (splitNormalPdf(mu + sigma * (1 + skew), userCurve) / maxY) * plotH;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const scaleX = W / rect.width;
    const localX = (e.clientX - rect.left) * scaleX;
    const price = fromX(localX);

    if (dragging === "mu") {
      setMu(Number(price.toFixed(2)));
    } else if (dragging === "sigma") {
      const dist = Math.abs(price - mu);
      const minSig = (market.maxPrice - market.minPrice) * 0.03;
      const maxSig = (market.maxPrice - market.minPrice) * 0.35;
      setSigma(Number(Math.max(minSig, Math.min(maxSig, dist)).toFixed(2)));
    }
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-5 shadow-2xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-cyan-500/10 px-2 py-0.5 text-xs font-semibold text-cyan-400">
              {market.symbol}
            </span>
            <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400">
              LP Yield {market.yieldApy}
            </span>
            <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400">
              pm-AMM kₜ/k₀ {(market.decayRatio * 100).toFixed(0)}%
            </span>
          </div>
          <h2 className="mt-1.5 text-lg font-semibold text-zinc-100">{market.title}</h2>
        </div>

        <div className="text-right text-xs text-zinc-400">
          <div>Multi-Oracle Median ({market.oracleSources.join(" + ")})</div>
          <div className="font-mono text-sm font-semibold text-zinc-100">
            {market.unit}
            {market.oracleMedian.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Interactive SVG Curve */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800/80 bg-[#09090B] p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="h-64 w-full select-none touch-none"
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragging(null)}
          onPointerLeave={() => setDragging(null)}
        >
          <defs>
            <linearGradient id="curveFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Baseline */}
          <line
            x1={PAD_X}
            y1={PAD_Y + plotH}
            x2={W - PAD_X}
            y2={PAD_Y + plotH}
            stroke="#27272a"
            strokeWidth="1"
          />

          {/* Market Consensus Curve (dashed) */}
          <path
            d={marketPath}
            fill="none"
            stroke="#52525b"
            strokeWidth="2"
            strokeDasharray="5 5"
          />

          {/* User Curve Fill & Stroke */}
          <path d={areaPath} fill="url(#curveFill)" />
          <path d={userPath} fill="none" stroke="#22d3ee" strokeWidth="3" strokeLinecap="round" />

          {/* Peak Handle (mu) */}
          <g
            className="cursor-ew-resize"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDragging("mu");
            }}
          >
            <line
              x1={toX(mu)}
              y1={peakY}
              x2={toX(mu)}
              y2={PAD_Y + plotH}
              stroke="#22d3ee"
              strokeOpacity="0.4"
              strokeDasharray="3 3"
            />
            <circle cx={toX(mu)} cy={peakY} r="7" fill="#22d3ee" stroke="#09090B" strokeWidth="2" />
            <text
              x={toX(mu)}
              y={Math.max(14, peakY - 12)}
              textAnchor="middle"
              fill="#67e8f9"
              fontSize="11"
              fontWeight="600"
            >
              μ = {market.unit}
              {mu.toFixed(2)}
            </text>
          </g>

          {/* Spread Handle (sigma) */}
          <g
            className="cursor-ew-resize"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDragging("sigma");
            }}
          >
            <circle
              cx={spreadHandleX}
              cy={spreadHandleY}
              r="6"
              fill="#ffffff"
              stroke="#22d3ee"
              strokeWidth="2"
            />
          </g>

          {/* Axis Labels */}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const val = market.minPrice + t * (market.maxPrice - market.minPrice);
            return (
              <text
                key={t}
                x={toX(val)}
                y={H - 4}
                textAnchor="middle"
                fill="#71717a"
                fontSize="11"
              >
                {market.unit}
                {val.toFixed(val < 10 ? 2 : 0)}
              </text>
            );
          })}
        </svg>
        <div className="mt-1 flex justify-between px-2 text-[11px] text-zinc-500">
          <span>Dashed: Current Pool Curve</span>
          <span>Drag cyan peak (μ) & white side handle (σ)</span>
        </div>
      </div>

      {/* Controls: Skew + Stake */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-300">Asymmetric Skew (α)</span>
            <span className="font-mono text-cyan-400">
              {skew > 0 ? `+${skew.toFixed(2)} (Right Tail)` : skew < 0 ? `${skew.toFixed(2)} (Left Tail)` : "0.00 (Symmetric)"}
            </span>
          </div>
          <input
            type="range"
            min={-0.45}
            max={0.45}
            step={0.01}
            value={skew}
            onChange={(e) => setSkew(parseFloat(e.target.value))}
            className="mt-2.5 w-full accent-cyan-400"
          />
          <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
            <span>Bearish Tail (-0.45)</span>
            <span>Symmetric</span>
            <span>Bullish Tail (+0.45)</span>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-300">Fixed Stake (Capped Max Loss)</span>
            <span className="font-mono text-zinc-400">XLM / Test USDC</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={1000}
              value={stake}
              onChange={(e) => setStake(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-sm text-zinc-100 focus:border-cyan-400 focus:outline-none"
            />
            {[10, 25, 100].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setStake(preset)}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:border-cyan-500/50 hover:text-cyan-300"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* How Your Bet Pays Out */}
      <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border border-zinc-800/90 bg-zinc-950/80 p-3.5 text-center">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Break-Even Range</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100">
            {quote.breakEvenLow !== null && quote.breakEvenHigh !== null
              ? `${market.unit}${quote.breakEvenLow.toFixed(2)} – ${market.unit}${quote.breakEvenHigh.toFixed(2)}`
              : "Move curve to price"}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Peak Payout</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-400">
            +{quote.peakPayout.toFixed(2)} ({(quote.peakPayout / stake).toFixed(2)}x)
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Capped Max Loss</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-rose-400">
            -{quote.maxLoss.toFixed(2)}
          </div>
        </div>
      </div>

      <button
        type="button"
        disabled={!isConnected || isSubmitting}
        onClick={() =>
          onPlaceTrade(userCurve, stake, quote.peakPayout, quote.breakEvenLow, quote.breakEvenHigh)
        }
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
      >
        {!isConnected
          ? "Connect 1-Click Testnet Burner Above to Trade"
          : isSubmitting
            ? "Verifying 64-pt Max-Loss Certificate on Soroban..."
            : `Place Curve Trade (${stake} XLM) on Stellar Testnet`}
      </button>
    </div>
  );
}
