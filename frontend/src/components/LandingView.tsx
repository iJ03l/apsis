import React from "react";
import { splitNormalPdf } from "@/lib/amm";
import { type MarketSpec } from "./CurveTrader";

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
    const px = (i / 32) * 120;
    const py = 36 - (vals[i] / (maxV * 1.15)) * 32;
    pts.push(`${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`);
  }
  return (
    <svg viewBox="0 0 120 40" className="h-10 w-28 shrink-0">
      <path
        d={pts.join(" ")}
        fill="none"
        stroke={market.resolved ? "#52525b" : "#00D632"}
        strokeWidth="2.4"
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
  onRollFastMarket,
  isRolling,
}: {
  markets: MarketSpec[];
  filter: "All" | "Fast" | "Crypto" | "Macro";
  onFilterChange: (f: "All" | "Fast" | "Crypto" | "Macro") => void;
  onSelectMarket: (id: number) => void;
  onRollFastMarket: () => Promise<void>;
  isRolling: boolean;
}) {
  const visible = filter === "All" ? markets : markets.filter((m) => m.category === filter);

  const fmt = (m: MarketSpec, v: number) => {
    const decimals = m.maxPrice < 10 ? 3 : m.maxPrice < 500 ? 1 : 0;
    return `${m.unit}${v.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}${m.suffix ?? ""}`;
  };

  return (
    <div className="space-y-10">
      {/* Cash App Plain-Field Hero */}
      <section className="pt-8 pb-4 text-center sm:pt-14">
        <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-[#0A0A0C] px-3.5 py-1 text-xs font-semibold text-zinc-300">
          <span className="h-2 w-2 rounded-full bg-[#00D632]" />
          Stellar Protocol 30
        </div>
        <h1 className="mt-5 text-5xl font-black tracking-tight text-white sm:text-7xl">
          Trade the curve.
        </h1>
        <p className="mx-auto mt-4 max-w-md text-base font-medium text-zinc-400">
          Pick a market. Shape your outcome. Settle in XLM.
        </p>
      </section>

      {/* Filters + New Fast Round */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(["All", "Fast", "Crypto", "Macro"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => onFilterChange(cat)}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
                filter === cat
                  ? "bg-white text-black"
                  : "border border-zinc-900 bg-[#0A0A0C] text-zinc-400 hover:text-white"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={isRolling}
          onClick={onRollFastMarket}
          className="rounded-full border border-zinc-800 bg-[#0A0A0C] px-4 py-1.5 text-xs font-bold text-[#00D632] transition hover:border-[#00D632] disabled:opacity-50"
        >
          {isRolling ? "Creating..." : "+ New Fast Round"}
        </button>
      </div>

      {/* All Markets Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onSelectMarket(m.id)}
            className="group flex flex-col justify-between rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5 text-left transition hover:border-[#00D632]/70"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-black text-white">{m.symbol}</span>
                  {m.resolved ? (
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-400">
                      SETTLED
                    </span>
                  ) : m.category === "Fast" ? (
                    <span className="rounded-full bg-[#00D632]/15 px-2 py-0.5 text-[10px] font-bold text-[#00D632]">
                      FAST
                    </span>
                  ) : (
                    <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-bold text-zinc-400">
                      LIVE
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-zinc-500">#{m.id} · {m.yieldApy}</div>
              </div>
              <MiniCurve market={m} />
            </div>

            <div className="mt-6 flex items-end justify-between">
              <div>
                <div className="text-[11px] font-medium text-zinc-500">Spot</div>
                <div className="font-mono text-2xl font-black tracking-tight text-white">
                  {fmt(m, m.oracleMedian)}
                </div>
              </div>
              <span className="rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-bold text-white transition group-hover:bg-[#00D632] group-hover:text-black">
                Trade →
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
