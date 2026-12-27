import React from "react";

export function CompareTab() {
  const buckets = [
    { label: "<$0.35", prob: 12 },
    { label: "$0.35–$0.40", prob: 24 },
    { label: "$0.40–$0.45", prob: 36 },
    { label: "$0.45–$0.50", prob: 19 },
    { label: ">$0.50", prob: 9 },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Binary Strike Ladder */}
        <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-rose-400">
            Legacy Prediction Markets
          </div>
          <h3 className="mt-1 text-lg font-bold text-white">Fragmented Binary Strike Ladders</h3>
          <p className="mt-1.5 text-xs text-zinc-400">
            To express a view on a continuous price, traders must split capital across 5–10 illiquid
            Yes/No pools, paying wide spreads on every leg while LPs suffer severe adverse selection
            near expiry.
          </p>
          <div className="mt-4 space-y-2">
            {buckets.map((b) => (
              <div key={b.label} className="flex items-center gap-3 text-xs">
                <span className="w-24 font-mono text-zinc-400">{b.label}</span>
                <div className="h-5 flex-1 overflow-hidden rounded bg-zinc-900">
                  <div
                    className="h-full bg-rose-500/40"
                    style={{ width: `${b.prob * 2.2}%` }}
                  />
                </div>
                <span className="w-10 text-right font-mono text-zinc-300">{b.prob}%</span>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 text-xs text-rose-300">
            5 separate transactions · Fragmented liquidity · Static LP loss: <strong>-64.1%</strong>
          </div>
        </div>

        {/* Apsis Continuous Curve */}
        <div className="rounded-2xl border border-cyan-500/30 bg-[#111115] p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
            Apsis on Stellar Protocol 30
          </div>
          <h3 className="mt-1 text-lg font-bold text-white">
            Continuous Split-Normal Curve + pm-AMM Decay
          </h3>
          <p className="mt-1.5 text-xs text-zinc-400">
            One unified liquidity pool reprices the entire continuous distribution (μ, σ, skew) in a
            single atomic Soroban transaction. Idle LP backing earns RWA/Blend yield while pm-AMM
            time-decay protects LPs near expiry.
          </p>
          <div className="mt-4 rounded-xl border border-zinc-800 bg-[#09090B] p-4">
            <svg viewBox="0 0 320 110" className="h-28 w-full">
              <defs>
                <linearGradient id="cmpFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path
                d="M 10 95 C 55 95, 110 20, 155 18 C 195 16, 235 88, 310 95 L 310 95 L 10 95 Z"
                fill="url(#cmpFill)"
              />
              <path
                d="M 10 95 C 55 95, 110 20, 155 18 C 195 16, 235 88, 310 95"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <line x1="155" y1="18" x2="155" y2="95" stroke="#22d3ee" strokeDasharray="3 3" strokeOpacity="0.5" />
              <circle cx="155" cy="18" r="5" fill="#22d3ee" />
            </svg>
          </div>
          <div className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-300">
            1 atomic Soroban tx · 64-pt on-chain max-loss cert · 100k-pair fuzz: <strong>0 violations</strong>
          </div>
        </div>
      </div>
    </div>
  );
}
