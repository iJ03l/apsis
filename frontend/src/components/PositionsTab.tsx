import React from "react";
import { type MarketSpec, type PlacedPosition } from "./CurveTrader";
import { splitNormalPdf } from "@/lib/amm";

export function PositionsTab({
  positions,
  markets,
  isSettlingId,
  isClaimingId,
  onSettleMarket,
  onClaimPosition,
  onRollFastMarket,
  isRolling,
}: {
  positions: PlacedPosition[];
  markets: MarketSpec[];
  isSettlingId: number | null;
  isClaimingId: string | null;
  onSettleMarket: (marketId: number, symbol: string) => Promise<void>;
  onClaimPosition: (pos: PlacedPosition) => Promise<void>;
  onRollFastMarket: () => Promise<void>;
  isRolling: boolean;
}) {
  const marketById = new Map(markets.map((m) => [m.id, m]));

  return (
    <div className="space-y-5">
      {/* Fast Round Settlement Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-cyan-500/20 bg-cyan-500/5 p-5">
        <div>
          <h2 className="text-base font-semibold text-white">
            End-to-End Testnet Settlement & Claim
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Resolve any market on Stellar Testnet using our live 3-oracle median relay (Coinbase +
            Kraken + CoinGecko), then call <code className="text-cyan-300">claim()</code> to receive
            real Testnet XLM back into your Burner wallet.
          </p>
        </div>
        <button
          type="button"
          disabled={isRolling}
          onClick={onRollFastMarket}
          className="rounded-xl border border-cyan-400/50 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-400/20 disabled:opacity-50"
        >
          {isRolling ? "Deploying New Round..." : "+ Launch Fresh XLM-5M Round"}
        </button>
      </div>

      {/* Positions Table */}
      <div className="rounded-2xl border border-zinc-800 bg-[#111115] p-5">
        <h3 className="text-sm font-semibold text-zinc-100">
          Your On-Chain Positions ({positions.length})
        </h3>
        {positions.length === 0 ? (
          <p className="mt-3 text-xs text-zinc-500">
            No positions yet. Switch to the <strong>Trade</strong> tab, place a curve trade on{" "}
            <strong>XLM-5M</strong> (or any market), then return here to settle and claim on Stellar
            Testnet.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {positions.map((p) => {
              const m = marketById.get(p.marketId);
              const spot = m?.resolved ? m.outcome ?? m.oracleMedian : m?.oracleMedian ?? p.to.mu;
              const estDelta = splitNormalPdf(spot, p.to) - splitNormalPdf(spot, p.from);
              const estPayout = Math.max(0, p.stake + (p.peakPayout - p.stake) * Math.sign(estDelta) * 0.4);

              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-[#09090B] p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-cyan-400">
                        Market #{p.marketId} · {p.marketSymbol}
                      </span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        Pos #{p.positionId}
                      </span>
                      {m?.resolved ? (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          SETTLED @ {p.unit}
                          {m.outcome?.toFixed(3)}
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                          OPEN
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 font-mono text-xs text-zinc-300">
                      Target μ={p.unit}
                      {p.to.mu.toFixed(p.to.mu < 10 ? 3 : 1)} · σ={p.to.sigma.toFixed(p.to.sigma < 10 ? 3 : 1)} ·
                      skew={p.to.skew.toFixed(2)}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                      <span>Stake: {p.stake} XLM</span>
                      <span>Peak: {p.peakPayout.toFixed(2)} XLM</span>
                      <span>Est. Value: ~{estPayout.toFixed(2)} XLM</span>
                      {p.txHash && (
                        <a
                          href={`https://stellar.expert/explorer/testnet/tx/${p.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-cyan-400 hover:underline"
                        >
                          Trade Tx ↗
                        </a>
                      )}
                      {p.claimTxHash && (
                        <a
                          href={`https://stellar.expert/explorer/testnet/tx/${p.claimTxHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-400 hover:underline"
                        >
                          Claim Tx ↗
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!m?.resolved ? (
                      <button
                        type="button"
                        disabled={isSettlingId === p.marketId}
                        onClick={() => onSettleMarket(p.marketId, p.marketSymbol)}
                        className="rounded-xl border border-amber-400/50 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        {isSettlingId === p.marketId
                          ? "Resolving via 3 Oracles..."
                          : "Settle Market On-Chain"}
                      </button>
                    ) : p.claimed ? (
                      <span className="rounded-xl bg-emerald-500/15 px-3.5 py-2 font-mono text-xs font-semibold text-emerald-300">
                        Claimed {p.claimedPayout?.toFixed(2)} XLM ✓
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isClaimingId === p.id}
                        onClick={() => onClaimPosition(p)}
                        className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:opacity-50"
                      >
                        {isClaimingId === p.id ? "Claiming on Soroban..." : "Claim Payout (XLM)"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
