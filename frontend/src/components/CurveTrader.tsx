import React, { useMemo, useRef, useState } from "react";
import { quoteTrade, splitNormalPdf, type CurveParams } from "@/lib/amm";

export interface MarketSpec {
  id: number;
  contractId: string;
  symbol: string;
  title: string;
  laymanContext: string;
  category: "5m" | "15m" | "Macro";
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
  startTsMs: number;
  endTsMs: number;
  antiSnipeMs: number;
  resolved?: boolean;
  outcome?: number;
  voided?: boolean;
  tradingHalted?: boolean;
  livePriceAvailable?: boolean;
  bUsdc?: number;
  totalCollateralUsdc?: number;
  positionCount?: number;
}

export interface PlacedPosition {
  id: string;
  positionId: number;
  marketId: number;
  contractId?: string;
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
  onChainPayout?: number;
  claimed?: boolean;
  createdAt: string;
}

export function CurveTrader({
  market,
  isConnected,
  isSubmitting,
  onPlaceTrade,
  onOpenConnect,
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
  onOpenConnect: () => void;
}) {
  const [mu, setMu] = useState<number>(market.marketCurve.mu);
  const [sigma, setSigma] = useState<number>(market.marketCurve.sigma);
  const [skew, setSkew] = useState<number>(market.marketCurve.skew);
  const [stake, setStake] = useState<number>(25);
  const [viewMode, setViewMode] = useState<"curve" | "payout">("curve");
  const [dragging, setDragging] = useState<"mu" | "sigma" | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  React.useEffect(() => {
    const d = market.maxPrice < 10 ? 3 : market.maxPrice < 500 ? 2 : 1;
    // Default to a sharp, slightly higher-conviction curve right around live spot so user immediately sees a clean green WIN zone!
    const defaultMu = market.oracleMedian + market.marketCurve.sigma * 0.35;
    setMu(Number(Math.min(market.maxPrice, Math.max(market.minPrice, defaultMu)).toFixed(d)));
    setSigma(Number(Math.max(0.015, market.marketCurve.sigma * 0.72).toFixed(d)));
    setSkew(0.1);
  }, [market.id]);

  const userCurve: CurveParams = useMemo(() => ({ mu, sigma, skew }), [mu, sigma, skew]);

  const quote = useMemo(
    () => quoteTrade(market.kPool * market.decayRatio, market.marketCurve, userCurve, stake),
    [market, userCurve, stake],
  );

  const fmt = (v: number) => {
    const decimals = market.maxPrice < 10 ? 3 : market.maxPrice < 500 ? 2 : 0;
    return `${market.unit}${v.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}${market.suffix ?? ""}`;
  };

  const applyPreset = (preset: "bullish" | "pin" | "bearish" | "vol") => {
    const baseMu = market.oracleMedian;
    const baseSig = market.marketCurve.sigma;
    const d = market.maxPrice < 10 ? 3 : market.maxPrice < 500 ? 2 : 1;
    if (preset === "bullish") {
      setMu(Number(Math.min(market.maxPrice, baseMu + baseSig * 0.55).toFixed(d)));
      setSigma(Number(Math.max(0.015, baseSig * 0.75).toFixed(d)));
      setSkew(0.2);
    } else if (preset === "pin") {
      setMu(Number(baseMu.toFixed(d)));
      setSigma(Number(Math.max(0.015, baseSig * 0.62).toFixed(d)));
      setSkew(0);
    } else if (preset === "bearish") {
      setMu(Number(Math.max(market.minPrice, baseMu - baseSig * 0.55).toFixed(d)));
      setSigma(Number(Math.max(0.015, baseSig * 0.75).toFixed(d)));
      setSkew(-0.2);
    } else {
      setMu(Number(baseMu.toFixed(d)));
      setSigma(Number(Math.max(0.015, baseSig * 1.35).toFixed(d)));
      setSkew(0);
    }
  };

  const W = 720;
  const H = 250;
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

  const { marketPath, userPath, winAreaPath, payoutPath, zeroY, maxY } = useMemo(() => {
    const samples = 140;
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

    // Shade ONLY the exact WIN region where user curve u(x) > pool curve m(x)
    const winSegments: string[] = [];
    let segStart = -1;
    for (let i = 0; i <= samples; i++) {
      const isWin = uVals[i] > mVals[i];
      if (isWin && segStart === -1) segStart = i;
      if ((!isWin || i === samples) && segStart !== -1) {
        const end = isWin ? i : i - 1;
        if (end > segStart) {
          const topPts = [];
          const botPts = [];
          for (let j = segStart; j <= end; j++) {
            topPts.push(`${j === segStart ? "M" : "L"}${toX(xs[j]).toFixed(1)},${toY(uVals[j]).toFixed(1)}`);
          }
          for (let j = end; j >= segStart; j--) {
            botPts.push(`L${toX(xs[j]).toFixed(1)},${toY(mVals[j]).toFixed(1)}`);
          }
          winSegments.push(`${topPts.join(" ")} ${botPts.join(" ")} Z`);
        }
        segStart = -1;
      }
    }

    return {
      marketPath: mPts.join(" "),
      userPath: uPts.join(" "),
      winAreaPath: winSegments.join(" "),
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
      const minSig = Math.max(0.015, (market.maxPrice - market.minPrice) * 0.03);
      const maxSig = (market.maxPrice - market.minPrice) * 0.35;
      setSigma(Number(Math.max(minSig, Math.min(maxSig, dist)).toFixed(d)));
    }
  };

  const netGain = Math.max(0, quote.peakPayout - stake);
  const isExpired = Date.now() >= market.endTsMs;
  const tradingBlocked = Boolean(market.resolved || market.voided || market.tradingHalted || isExpired);

  return (
    <div className="rounded-3xl bg-black p-5 text-white shadow-2xl sm:p-6">
      {/* Market Context */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900 pb-3.5 text-xs">
        <p className="font-medium text-zinc-300">{market.laymanContext}</p>
        {market.oracleSources.length > 0 && (
          <span className="rounded-full bg-zinc-900 px-3 py-1 font-mono text-[11px] text-zinc-400">
            {market.oracleSources.slice(0, 2).join(" · ")}
          </span>
        )}
      </div>

      {/* Presets + Toggle */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "bullish", label: "Bullish" },
            { id: "pin", label: "Pin Spot" },
            { id: "bearish", label: "Bearish" },
            { id: "vol", label: "Wide" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id as "bullish" | "pin" | "bearish" | "vol")}
              className="rounded-full border border-zinc-800 bg-[#0A0A0C] px-3.5 py-1.5 text-xs font-bold text-zinc-300 transition hover:border-[#00D632] hover:text-white"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex rounded-full border border-zinc-800 bg-[#0A0A0C] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("curve")}
            className={`rounded-full px-3 py-1 font-bold transition ${
              viewMode === "curve" ? "bg-zinc-800 text-white" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Curve
          </button>
          <button
            type="button"
            onClick={() => setViewMode("payout")}
            className={`rounded-full px-3 py-1 font-bold transition ${
              viewMode === "payout" ? "bg-zinc-800 text-[#00D632]" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            USDC Payout
          </button>
        </div>
      </div>

      {/* SVG Canvas */}
      <div className="overflow-hidden rounded-2xl border border-zinc-900 bg-[#070709] p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="h-60 w-full select-none touch-none"
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragging(null)}
          onPointerLeave={() => setDragging(null)}
        >
          <defs>
            <linearGradient id="cashFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#00D632" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#00D632" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line
            x1={PAD_X}
            y1={PAD_Y + plotH}
            x2={W - PAD_X}
            y2={PAD_Y + plotH}
            stroke="#18181b"
            strokeWidth="1"
          />

          {market.livePriceAvailable && market.oracleMedian >= market.minPrice && market.oracleMedian <= market.maxPrice && (
            <g>
              <line
                x1={toX(market.oracleMedian)}
                y1={PAD_Y}
                x2={toX(market.oracleMedian)}
                y2={PAD_Y + plotH}
                stroke="#ffffff"
                strokeOpacity="0.25"
                strokeDasharray="2 4"
              />
              <text
                x={toX(market.oracleMedian)}
                y={PAD_Y - 6}
                textAnchor="middle"
                fill="#a1a1aa"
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
              {winAreaPath && <path d={winAreaPath} fill="url(#cashFill)" />}
              <path d={userPath} fill="none" stroke="#00D632" strokeWidth="3.2" strokeLinecap="round" />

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
                  stroke="#00D632"
                  strokeOpacity="0.35"
                  strokeDasharray="3 3"
                />
                <circle cx={toX(mu)} cy={peakY} r="8" fill="#00D632" stroke="#000000" strokeWidth="2.5" />
                <text
                  x={toX(mu)}
                  y={Math.max(14, peakY - 13)}
                  textAnchor="middle"
                  fill="#00D632"
                  fontSize="11"
                  fontWeight="700"
                >
                  {fmt(mu)}
                </text>
              </g>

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
                  stroke="#00D632"
                  strokeWidth="2.5"
                />
              </g>
            </>
          ) : (
            <>
              <line
                x1={PAD_X}
                y1={zeroY}
                x2={W - PAD_X}
                y2={zeroY}
                stroke="#3f3f46"
                strokeDasharray="4 4"
              />
              <path
                d={payoutPath}
                fill="none"
                stroke="#00D632"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            </>
          )}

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
      </div>

      {/* Plain-English What You Gain / What You Lose */}
      <div className="mt-4 rounded-2xl border border-zinc-900 bg-[#0A0A0C] p-4 text-xs leading-relaxed text-zinc-300">
        {market.tradingHalted || market.voided ? (
          <>
            Trading on <strong className="text-white">{market.symbol}</strong> is paused. No new
            stakes can be placed on this market.
          </>
        ) : (
          <>
            You&apos;re predicting <strong className="text-white">{market.symbol}</strong> finishes near{" "}
            <strong className="font-mono text-[#00D632]">{fmt(mu)}</strong>. If it lands there, you gain{" "}
            <strong className="font-mono text-[#00D632]">+${netGain.toFixed(2)} USDC</strong> (total{" "}
            <span className="font-mono text-white">${quote.peakPayout.toFixed(2)}</span>). Anywhere
            outside{" "}
            <span className="font-mono text-white">
              {quote.breakEvenLow !== null && quote.breakEvenHigh !== null
                ? `${fmt(quote.breakEvenLow)} to ${fmt(quote.breakEvenHigh)}`
                : "your range"}
            </span>
            , your loss is strictly capped at{" "}
            <strong className="font-mono text-rose-400">-${quote.maxLoss.toFixed(2)} USDC</strong>.
          </>
        )}
      </div>

      {/* Skew & Stake */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-zinc-900 bg-[#0A0A0C] p-4">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-zinc-400">Skew</span>
            <span className="font-mono text-white">
              {skew > 0 ? `+${skew.toFixed(2)}` : skew.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={-0.45}
            max={0.45}
            step={0.01}
            value={skew}
            onChange={(e) => setSkew(parseFloat(e.target.value))}
            className="mt-3 w-full accent-[#00D632]"
          />
        </div>

        <div className="rounded-2xl border border-zinc-900 bg-[#0A0A0C] p-4">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-zinc-400">Stake (USDC)</span>
            <div className="flex gap-1.5">
              {[10, 25, 50, 100].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setStake(preset)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-black transition ${
                    stake === preset
                      ? "bg-[#00D632] text-black"
                      : "bg-zinc-900 text-zinc-400 hover:text-white"
                  }`}
                >
                  ${preset}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1 font-mono text-2xl font-black text-white">
            <span className="text-zinc-500">$</span>
            <input
              type="number"
              min={1}
              max={1000}
              value={stake}
              onChange={(e) => setStake(Math.max(1, Number(e.target.value) || 1))}
              className="w-full bg-transparent focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Primary Action */}
      {market.tradingHalted || market.voided ? (
        <button
          type="button"
          disabled
          className="mt-5 w-full rounded-full bg-zinc-900 py-3.5 text-sm font-black text-zinc-500"
        >
          {market.voided ? "Refunds open" : "Trading paused"}
        </button>
      ) : !isConnected ? (
        <button
          type="button"
          onClick={onOpenConnect}
          className="mt-5 w-full rounded-full bg-[#00D632] py-3.5 text-sm font-black text-black transition hover:brightness-110"
        >
          Connect Wallet ($1,000 Free Test USDC)
        </button>
      ) : (
        <button
          type="button"
          disabled={isSubmitting || tradingBlocked}
          onClick={() =>
            onPlaceTrade(userCurve, stake, quote.peakPayout, quote.breakEvenLow, quote.breakEvenHigh)
          }
          className="mt-5 w-full rounded-full bg-[#00D632] py-3.5 text-sm font-black text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-zinc-900 disabled:text-zinc-500"
        >
          {market.voided
            ? "Refunds open"
            : market.tradingHalted
              ? "Trading paused"
              : market.resolved
                ? "Settled"
                : isExpired
                  ? "Settling…"
                  : isSubmitting
                    ? "Confirming…"
                    : `Place Trade · $${stake} USDC`}
        </button>
      )}
    </div>
  );
}
