import React, { useEffect, useState } from "react";
import { splitNormalPdf } from "@/lib/amm";
import { type MarketSpec } from "./CurveTrader";

export function formatCountdown(endTsMs: number, antiSnipeMs: number, resolved?: boolean) {
  if (resolved) return { label: "SETTLED", tone: "muted" as const };
  const rem = endTsMs - Date.now();
  if (rem <= 0) return { label: "READY TO SETTLE", tone: "amber" as const };
  if (rem <= antiSnipeMs) {
    const s = Math.ceil(rem / 1000);
    return { label: `LOCKED ${s}s`, tone: "amber" as const };
  }
  const totalSec = Math.floor(rem / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 120) {
    const hrs = Math.floor(mins / 60);
    return { label: `${hrs}h left`, tone: "live" as const };
  }
  return {
    label: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} left`,
    tone: "live" as const,
  };
}

function MiniCurve({ market }: { market: MarketSpec }) {
  const pts: string[] = [];
  let maxV = 1e-6;
  const vals: number[] = [];
  for (let i = 0; i <= 32; i++) {
    const x = market.minPrice + (i / 32) * (market.maxPrice - market.minPrice);
    const v = splitNormalPdf(x, market.marketCurve);
    vals.push(v);
    if (v > maxV) maxV = v;
  }
  for (let i = 0; i <= 32; i++) {
    const px = (i / 32) * 116;
    const py = 36 - (vals[i] / (maxV * 1.15)) * 30;
    pts.push(`${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`);
  }
  return (
    <svg viewBox="0 0 116 40" className="h-10 w-24 shrink-0">
      <path
        d={pts.join(" ")}
        fill="none"
        stroke={market.resolved ? "#52525b" : "#00D632"}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LandingView({
  markets,
  filter,
  onFilterChange,
  onSelectMarket,
  onRollMarket,
  isRolling,
}: {
  markets: MarketSpec[];
  filter: "All" | "5m" | "15m" | "Macro";
  onFilterChange: (f: "All" | "5m" | "15m" | "Macro") => void;
  onSelectMarket: (id: number) => void;
  onRollMarket: (symbol: string) => Promise<void>;
  isRolling: boolean;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const activeOnly = markets.filter((m) => !m.resolved);
  const visible =
    filter === "All" ? activeOnly : activeOnly.filter((m) => m.category === filter);

  const fmt = (m: MarketSpec, v: number) => {
    const decimals = m.maxPrice < 10 ? 3 : m.maxPrice < 500 ? 1 : 0;
    return `${m.unit}${v.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}${m.suffix ?? ""}`;
  };

  return (
    <div className="space-y-8">
      {/* Plain Dark Field Hero */}
      <section className="pt-10 pb-2 text-center sm:pt-14">
        <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-[#0C0D10] px-4 py-1.5 text-xs font-bold text-[#00D632]">
          <span className="h-2 w-2 rounded-full bg-[#00D632]" />
          5-Min USDC Markets · Auto-Settled by 3-Oracle Cron
        </div>
        <h1 className="mt-5 text-5xl font-black tracking-tight text-white sm:text-7xl">
          Trade the curve.
        </h1>
        <p className="mx-auto mt-3 max-w-md text-base font-medium text-zinc-400">
          Pick a market. Shape your price range in USDC. Win when spot lands in your curve.
        </p>
      </section>

      {/* Filters + Instant 5-Min Launchers */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(["All", "5m", "15m", "Macro"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => onFilterChange(cat)}
              className={`rounded-full px-4 py-1.5 text-xs font-black transition ${
                filter === cat
                  ? "bg-white text-black"
                  : "border border-zinc-800 bg-[#0C0D10] text-zinc-400 hover:text-white"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {["BTC-5M", "SOL-5M", "XLM-5M", "ETH-5M"].map((sym) => (
            <button
              key={sym}
              type="button"
              disabled={isRolling}
              onClick={() => onRollMarket(sym)}
              className="rounded-full border border-zinc-800 bg-[#0C0D10] px-3 py-1.5 text-[11px] font-bold text-[#00D632] transition hover:border-[#00D632] disabled:opacity-50"
            >
              + {sym}
            </button>
          ))}
        </div>
      </div>

      {/* All Markets Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((m) => {
          const cd = formatCountdown(m.endTsMs, m.antiSnipeMs, m.resolved);
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectMarket(m.id)}
              className="group flex flex-col justify-between rounded-3xl border border-zinc-800/80 bg-[#0C0D10]/95 p-5 text-left text-white shadow-xl transition hover:-translate-y-0.5 hover:border-[#00D632]/70"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-black text-white">{m.symbol}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-black ${
                          cd.tone === "live"
                            ? "bg-[#00D632]/20 text-[#00D632]"
                            : cd.tone === "amber"
                              ? "bg-amber-400/20 text-amber-300"
                              : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {cd.label}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-zinc-400">{m.laymanContext}</p>
                  </div>
                  <MiniCurve market={m} />
                </div>

                {/* Oracle & Settlement Indication */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-zinc-500">
                  <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-zinc-300">
                    USDC
                  </span>
                  <span>
                    3-Oracle ({m.oracleSources.slice(0, 2).join(" + ")})
                    {m.spreadPct !== undefined ? ` · ${m.spreadPct.toFixed(2)}% ✓` : ""}
                  </span>
                </div>
              </div>

              <div className="mt-5 flex items-end justify-between border-t border-zinc-900 pt-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase text-zinc-500">Live Spot</div>
                  <div className="font-mono text-2xl font-black tracking-tight text-white">
                    {fmt(m, m.oracleMedian)}
                  </div>
                </div>
                <span className="rounded-full bg-[#00D632] px-4 py-1.5 text-xs font-black text-black transition group-hover:brightness-110">
                  Trade →
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
