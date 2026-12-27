import React, { useMemo, useRef, useState } from "react";
import { quoteTrade, splitNormalPdf, type CurveParams } from "@/lib/amm";

export interface MarketSpec {
  id: number;
  symbol: string;
  title: string;
  category: "Fast Round" | "Crypto" | "Macro";
  unit: string;
  suffix?: string;
  minPrice: number;
  maxPrice: number;
  marketCurve: CurveParams;
  kPool: number;
  decayRatio: number;
  yieldApy: string;
  oracleMedian: number;
  oracleSources: string[];
  spreadPct?: number;
  resolved?: boolean;
  outcome?: number;
  bXlm?: number;
  totalCollateralXlm?: number;
  positionCount?: number;
}

export interface PlacedPosition {
  id: string;
  positionId: number;
  marketId: number;
  marketSymbol: string;
  unit: string;
  from: CurveParams;
  to: CurveParams;
  stake: number;
  peakPayout: number;
  breakEvenLow: number | null;
  breakEvenHigh: number | null;
  txHash?: string;
  claimTxHash?: string;
  claimedPayout?: number;
  claimed?: boolean;
  createdAt: string;
}

export function CurveTrader({
  market,
  isConnected,
  isSubmitting,
  onPlaceTrade,
  onConnectBurner,
}: {
  market: MarketSpec;
  isConnected: boolean;
  isSubmitting: boolean;
  onPlaceTrade: (
    to: CurveParams,
    stake: number,
    peakPayout: number,
    beLow: number | null,
    beHigh: number | null,
  ) => Promise<void>;
  onConnectBurner: () => Promise<void>;
}) {
  const [mu, setMu] = useState<number>(market.marketCurve.mu);
  const [sigma, setSigma] = useState<number>(market.marketCurve.sigma);
  const [skew, setSkew] = useState<number>(market.marketCurve.skew);
  const [stake, setStake] = useState<number>(10);
  const [viewMode, setViewMode] = useState<"curve" | "payout">("curve");
  const [dragging, setDragging] = useState<"mu" | "sigma" | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  React.useEffect(() => {
    // Slightly offset default user curve from pool curve so user immediately sees a live payout preview!
    const span = market.maxPrice - market.minPrice;
    const defaultMu = Math.min(market.maxPrice - span * 0.1, market.marketCurve.mu + span * 0.06);
    setMu(Number(defaultMu.toFixed(market.maxPrice < 10 ? 3 : 1)));
    setSigma(Number((market.marketCurve.sigma * 0.85).toFixed(market.maxPrice < 10 ? 3 : 1)));
    setSkew(0.15);
  }, [market.id]);

  const userCurve: CurveParams = useMemo(() => ({ mu, sigma, skew }), [mu, sigma, skew]);

  const quote = useMemo(
    () => quoteTrade(market.kPool * market.decayRatio, market.marketCurve, userCurve, stake),
    [market, userCurve, stake],
  );

  const fmt = (v: number) => {
    const decimals = market.maxPrice < 10 ? 3 : market.maxPrice < 500 ? 1 : 0;
    return `${market.unit}${v.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}${market.suffix ?? ""}`;
  };

  const applyPreset = (preset: "bullish" | "pin" | "bearish" | "vol") => {
    const span = market.maxPrice - market.minPrice;
    const baseMu = market.marketCurve.mu;
    const baseSig = market.marketCurve.sigma;
    const d = market.maxPrice < 10 ? 3 : 1;
    if (preset === "bullish") {
      setMu(Number(Math.min(market.maxPrice - span * 0.1, baseMu + span * 0.1).toFixed(d)));
      setSigma(Number((baseSig * 0.85).toFixed(d)));
      setSkew(0.25);
    } else if (preset === "pin") {
      setMu(Number(baseMu.toFixed(d)));
      setSigma(Number(Math.max(span * 0.04, baseSig * 0.55).toFixed(d)));
      setSkew(0);
    } else if (preset === "bearish") {
      setMu(Number(Math.max(market.minPrice + span * 0.1, baseMu - span * 0.1).toFixed(d)));
      setSigma(Number((baseSig * 0.9).toFixed(d)));
      setSkew(-0.25);
    } else {
      setMu(Number(baseMu.toFixed(d)));
      setSigma(Number(Math.min(span * 0.3, baseSig * 1.45).toFixed(d)));
      setSkew(0.05);
    }
  };

  const W = 680;
  const H = 260;
  const PAD_X = 40;
  const PAD_Y = 26;
  const plotW = W - PAD_X * 2;
  const plotH = H - PAD_Y * 2;

  const toX = (price: number) =>
    PAD_X + ((price - market.minPrice) / (market.maxPrice - market.minPrice)) * plotW;
  const fromX = (px: number) => {
    const t = Math.max(0, Math.min(1, (px - PAD_X) / plotW));
    return market.minPrice + t * (market.maxPrice - market.minPrice);
  };

  const { marketPath, userPath, areaPath, payoutPath, zeroY, maxY } = useMemo(() => {
    const samples = 120;
    const xs: number[] = [];
    const mVals: number[] = [];
    const uVals: number[] = [];
    const payouts: number[] = [];
    let peakPdf = 1e-6;
    let maxPay = Math.max(stake * 1.5, 1);

    for (let i = 0; i <= samples; i++) {
      const x = market.minPrice + (i / samples) * (market.maxPrice - market.minPrice);
      const m = splitNormalPdf(x, market.marketCurve);
      const u = splitNormalPdf(x, userCurve);
      const pay = Math.max(0, stake + quote.kPos * (u - m));
      xs.push(x);
      mVals.push(m);
      uVals.push(u);
      payouts.push(pay);
      if (m > peakPdf) peakPdf = m;
      if (u > peakPdf) peakPdf = u;
      if (pay > maxPay) maxPay = pay;
    }

    const toY = (v: number) => PAD_Y + plotH - (v / (peakPdf * 1.15)) * plotH;
    const toPayY = (v: number) => PAD_Y + plotH - (v / (maxPay * 1.12)) * plotH;

    const mPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${toX(x).toFixed(1)},${toY(mVals[i]).toFixed(1)}`);
    const uPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${toX(x).toFixed(1)},${toY(uVals[i]).toFixed(1)}`);
    const pPts = xs.map(
      (x, i) => `${i === 0 ? "M" : "L"}${toX(x).toFixed(1)},${toPayY(payouts[i]).toFixed(1)}`,
    );

    const area =
      `${uPts.join(" ")} L${toX(xs[xs.length - 1]).toFixed(1)},${(PAD_Y + plotH).toFixed(1)} ` +
      `L${toX(xs[0]).toFixed(1)},${(PAD_Y + plotH).toFixed(1)} Z`;

    return {
      marketPath: mPts.join(" "),
      userPath: uPts.join(" "),
      areaPath: area,
      payoutPath: pPts.join(" "),
      zeroY: toPayY(stake),
      maxY: peakPdf * 1.15,
    };
  }, [market, userCurve, stake, quote.kPos, plotH]);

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
    const d = market.maxPrice < 10 ? 3 : 1;

    if (dragging === "mu") {
      setMu(Number(price.toFixed(d)));
    } else if (dragging === "sigma") {
      const dist = Math.abs(price - mu);
      const minSig = Math.max(0.012, (market.maxPrice - market.minPrice) * 0.03);
      const maxSig = (market.maxPrice - market.minPrice) * 0.35;
      setSigma(Number(Math.max(minSig, Math.min(maxSig, dist)).toFixed(d)));
    }
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-5 shadow-2xl">
      {/* Top Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-300">
              #{market.id} {market.symbol}
            </span>
            <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400">
              LP Yield {market.yieldApy}
            </span>
            <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
              pm-AMM kₜ/k₀ {(market.decayRatio * 100).toFixed(0)}%
            </span>
            {market.resolved && (
              <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
                RESOLVED @ {fmt(market.outcome ?? market.oracleMedian)}
              </span>
            )}
          </div>
          <h2 className="mt-1.5 text-lg font-semibold text-zinc-100">{market.title}</h2>
        </div>

        <div className="text-right text-xs text-zinc-400">
          <div className="flex items-center justify-end gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>3-Oracle Median ({market.oracleSources.join(" · ")})</span>
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-white">
            {fmt(market.oracleMedian)}
            {market.spreadPct !== undefined && (
              <span className="ml-2 text-[11px] font-normal text-emerald-400">
                ±{market.spreadPct.toFixed(2)}% spread
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Quick Presets + Chart Mode Toggle */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-zinc-500">Quick shape:</span>
          {[
            { id: "bullish", label: "↗ Bullish" },
            { id: "pin", label: "◎ Pin Spot" },
            { id: "bearish", label: "↘ Bearish" },
            { id: "vol", label: "↔ High Vol" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id as "bullish" | "pin" | "bearish" | "vol")}
              className="rounded-lg border border-zinc-800 bg-[#09090B] px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:border-cyan-500/50 hover:text-cyan-300"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex rounded-lg border border-zinc-800 bg-[#09090B] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setViewMode("curve")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              viewMode === "curve" ? "bg-zinc-800 text-cyan-300" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Belief Curve
          </button>
          <button
            type="button"
            onClick={() => setViewMode("payout")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              viewMode === "payout" ? "bg-zinc-800 text-emerald-300" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            XLM Payout
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800/90 bg-[#09090B] p-2">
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

          {/* Live Spot Oracle Marker */}
          {market.oracleMedian >= market.minPrice && market.oracleMedian <= market.maxPrice && (
            <g>
              <line
                x1={toX(market.oracleMedian)}
                y1={PAD_Y}
                x2={toX(market.oracleMedian)}
                y2={PAD_Y + plotH}
                stroke="#10b981"
                strokeOpacity="0.35"
                strokeDasharray="2 4"
              />
              <text
                x={toX(market.oracleMedian)}
                y={PAD_Y - 6}
                textAnchor="middle"
                fill="#34d399"
                fontSize="10"
              >
                Spot
              </text>
            </g>
          )}

          {viewMode === "curve" ? (
            <>
              <path
                d={marketPath}
                fill="none"
                stroke="#52525b"
                strokeWidth="2"
                strokeDasharray="5 5"
              />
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
                <circle cx={toX(mu)} cy={peakY} r="8" fill="#22d3ee" stroke="#09090B" strokeWidth="2.5" />
                <text
                  x={toX(mu)}
                  y={Math.max(14, peakY - 13)}
                  textAnchor="middle"
                  fill="#67e8f9"
                  fontSize="11"
                  fontWeight="600"
                >
                  Target {fmt(mu)}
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
                  r="6.5"
                  fill="#ffffff"
                  stroke="#22d3ee"
                  strokeWidth="2.5"
                />
              </g>
            </>
          ) : (
            <>
              {/* Break-even stake line */}
              <line
                x1={PAD_X}
                y1={zeroY}
                x2={W - PAD_X}
                y2={zeroY}
                stroke="#52525b"
                strokeDasharray="4 4"
              />
              <text x={PAD_X + 4} y={zeroY - 5} fill="#a1a1aa" fontSize="10">
                Break-even ({stake} XLM)
              </text>
              <path
                d={payoutPath}
                fill="none"
                stroke="#34d399"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </>
          )}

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
                {fmt(val)}
              </text>
            );
          })}
        </svg>
        <div className="mt-1 flex justify-between px-2 text-[11px] text-zinc-500">
          <span>
            {viewMode === "curve"
              ? "Dashed: On-Chain Pool Consensus · Cyan: Your Curve"
              : "Green line: Exact XLM payout at every settlement outcome"}
          </span>
          <span>Drag cyan peak (μ) & white spread handle (σ)</span>
        </div>
      </div>

      {/* Controls: Skew + Fixed Stake */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 bg-[#09090B] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-300">Asymmetric Skew (α)</span>
            <span className="font-mono text-cyan-400">
              {skew > 0
                ? `+${skew.toFixed(2)} Right Tail`
                : skew < 0
                  ? `${skew.toFixed(2)} Left Tail`
                  : "0.00 Symmetric"}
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
            <span className="font-medium text-zinc-300">Your Stake (Independent of Curve)</span>
            <span className="font-mono text-zinc-400">Native XLM</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={500}
              value={stake}
              onChange={(e) => setStake(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-sm text-zinc-100 focus:border-cyan-400 focus:outline-none"
            />
            {[5, 10, 25, 100].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setStake(preset)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  stake === preset
                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                    : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-cyan-500/50"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* How Your Bet Pays Out */}
      <div className="mt-4 rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-4">
        <div className="mb-2.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-200">How Your Bet Pays Out</span>
          <span className="text-[11px] text-zinc-500">
            64-pt on-chain certificate · 0.30% fee ({(stake * 0.003).toFixed(3)} XLM)
          </span>
        </div>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-lg border border-zinc-800/70 bg-[#111115] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Profitable Range</div>
            <div className="mt-1 font-mono text-xs font-semibold text-zinc-100">
              {quote.breakEvenLow !== null && quote.breakEvenHigh !== null
                ? `${fmt(quote.breakEvenLow)} – ${fmt(quote.breakEvenHigh)}`
                : "Move curve"}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-800/70 bg-[#111115] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Peak Payout</div>
            <div className="mt-1 font-mono text-sm font-bold text-emerald-400">
              {quote.peakPayout.toFixed(2)} XLM{" "}
              <span className="text-[11px] font-normal text-emerald-300/80">
                ({(quote.peakPayout / stake).toFixed(2)}x)
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-zinc-800/70 bg-[#111115] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Capped Max Loss</div>
            <div className="mt-1 font-mono text-sm font-bold text-rose-400">
              -{quote.maxLoss.toFixed(2)} XLM
            </div>
          </div>
        </div>
      </div>

      {/* Primary Action CTA */}
      {!isConnected ? (
        <button
          type="button"
          onClick={onConnectBurner}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-300"
        >
          1-Click Testnet Burner (Auto-Funds 10,000 Testnet XLM)
        </button>
      ) : (
        <button
          type="button"
          disabled={isSubmitting || market.resolved}
          onClick={() =>
            onPlaceTrade(userCurve, stake, quote.peakPayout, quote.breakEvenLow, quote.breakEvenHigh)
          }
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {market.resolved
            ? "Market Resolved — Open Positions Tab to Claim"
            : isSubmitting
              ? "Signing & Verifying 64-pt Certificate on Soroban Testnet..."
              : `Place Curve Trade (${stake} XLM) on Stellar Testnet`}
        </button>
      )}
    </div>
  );
}
