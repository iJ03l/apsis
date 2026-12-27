import React, { useState } from "react";
import { type MarketSpec, type PlacedPosition } from "./CurveTrader";
import { ShareCardModal } from "./ShareCardModal";
import { splitNormalPdf } from "@/lib/amm";

function getPositionOutcome(pos: PlacedPosition, market?: MarketSpec) {
  if (pos.claimed && pos.claimedPayout !== undefined) {
    const net = pos.claimedPayout - pos.stake;
    return {
      role: net >= 0 ? ("WIN" as const) : ("LOSS" as const),
      payout: pos.claimedPayout,
      net,
    };
  }
  if (market?.resolved && market.outcome !== undefined) {
    const spot = market.outcome;
    const estDelta = splitNormalPdf(spot, pos.to) - splitNormalPdf(spot, pos.from);
    const estPayout = Math.max(0, pos.stake + (pos.peakPayout - pos.stake) * Math.sign(estDelta) * 0.5);
    const net = estPayout - pos.stake;
    return {
      role: net >= 0 ? ("WIN" as const) : ("LOSS" as const),
      payout: estPayout,
      net,
    };
  }
  return { role: "OPEN" as const, payout: pos.stake, net: 0 };
}

export function DashboardView({
  positions,
  markets,
  xlmBalance,
  isSettlingId,
  isClaimingId,
  onSettleMarket,
  onClaimPosition,
  onOpenMarket,
}: {
  positions: PlacedPosition[];
  markets: MarketSpec[];
  xlmBalance: string | null;
  isSettlingId: number | null;
  isClaimingId: string | null;
  onSettleMarket: (marketId: number, symbol: string) => Promise<void>;
  onClaimPosition: (pos: PlacedPosition) => Promise<void>;
  onOpenMarket: (marketId: number) => void;
}) {
  const [sharing, setSharing] = useState<{
    pos: PlacedPosition;
    role: "WIN" | "LOSS" | "OPEN";
    net: number;
  } | null>(null);

  const marketById = new Map(markets.map((m) => [m.id, m]));

  const evaluated = positions.map((p) => ({
    pos: p,
    market: marketById.get(p.marketId),
    ...getPositionOutcome(p, marketById.get(p.marketId)),
  }));

  const wins = evaluated.filter((e) => e.role === "WIN").length;
  const losses = evaluated.filter((e) => e.role === "LOSS").length;
  const totalNet = evaluated.reduce((acc, e) => acc + e.net, 0);
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-black tracking-tight text-white">Dashboard</h1>
        <span className="font-mono text-xs text-zinc-500">{positions.length} trades</span>
      </div>

      {/* 4 Stat Tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5">
          <div className="text-xs font-medium text-zinc-500">Net P&amp;L</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-black ${
              totalNet > 0 ? "text-[#00D632]" : totalNet < 0 ? "text-rose-400" : "text-white"
            }`}
          >
            {totalNet >= 0 ? `+${totalNet.toFixed(2)}` : totalNet.toFixed(2)} XLM
          </div>
        </div>

        <div className="rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5">
          <div className="text-xs font-medium text-zinc-500">Win / Loss</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-white">
            <span className="text-[#00D632]">{wins}W</span>
            <span className="mx-1.5 text-zinc-600">-</span>
            <span className="text-rose-400">{losses}L</span>
          </div>
        </div>

        <div className="rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5">
          <div className="text-xs font-medium text-zinc-500">Win Rate</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-white">{winRate}%</div>
        </div>

        <div className="rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5">
          <div className="text-xs font-medium text-zinc-500">Wallet</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-[#00D632]">
            {xlmBalance ? `${Number(xlmBalance).toFixed(0)} XLM` : "—"}
          </div>
        </div>
      </div>

      {/* History & Settlement List */}
      <div className="rounded-3xl border border-zinc-900 bg-[#0A0A0C] p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">History</h2>
          <div className="flex items-center gap-2 text-[11px] font-bold">
            <span className="rounded-full bg-[#00D632]/15 px-2.5 py-0.5 text-[#00D632]">WIN</span>
            <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-rose-400">LOSS</span>
            <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-zinc-400">OPEN</span>
          </div>
        </div>

        {evaluated.length === 0 ? (
          <div className="py-12 text-center text-sm text-zinc-500">No trades yet.</div>
        ) : (
          <div className="divide-y divide-zinc-900">
            {evaluated.map(({ pos, market, role, net }) => (
              <div
                key={pos.id}
                className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-3.5">
                  <span
                    className={`w-14 rounded-full py-1 text-center text-[11px] font-black ${
                      role === "WIN"
                        ? "bg-[#00D632] text-black"
                        : role === "LOSS"
                          ? "bg-rose-500/20 text-rose-400"
                          : "bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {role}
                  </span>

                  <div>
                    <button
                      type="button"
                      onClick={() => onOpenMarket(pos.marketId)}
                      className="font-mono text-sm font-bold text-white hover:text-[#00D632]"
                    >
                      {pos.marketSymbol} #{pos.marketId}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2.5 font-mono text-xs text-zinc-500">
                      <span>
                        μ {pos.unit}
                        {pos.to.mu.toFixed(pos.to.mu < 10 ? 3 : 1)}
                      </span>
                      <span>·</span>
                      <span>{pos.stake} XLM</span>
                      <span>·</span>
                      <span>{pos.createdAt}</span>
                      {pos.txHash && (
                        <a
                          href={`https://stellar.expert/explorer/testnet/tx/${pos.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-zinc-400 underline hover:text-white"
                        >
                          Tx ↗
                        </a>
                      )}
                      {pos.claimTxHash && (
                        <a
                          href={`https://stellar.expert/explorer/testnet/tx/${pos.claimTxHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#00D632] underline"
                        >
                          Claim ↗
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  {role !== "OPEN" && (
                    <span
                      className={`font-mono text-sm font-black ${
                        net >= 0 ? "text-[#00D632]" : "text-rose-400"
                      }`}
                    >
                      {net >= 0 ? `+${net.toFixed(2)}` : net.toFixed(2)} XLM
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setSharing({ pos, role, net })}
                    className="rounded-full border border-zinc-800 bg-black px-3 py-1.5 text-xs font-bold text-zinc-300 hover:border-white hover:text-white"
                  >
                    Share
                  </button>

                  {!market?.resolved ? (
                    <button
                      type="button"
                      disabled={isSettlingId === pos.marketId}
                      onClick={() => onSettleMarket(pos.marketId, pos.marketSymbol)}
                      className="rounded-full border border-zinc-700 bg-black px-3.5 py-1.5 text-xs font-bold text-white transition hover:border-[#00D632] hover:text-[#00D632] disabled:opacity-50"
                    >
                      {isSettlingId === pos.marketId ? "Settling..." : "Settle"}
                    </button>
                  ) : pos.claimed ? (
                    <span className="font-mono text-xs font-bold text-zinc-500">Claimed</span>
                  ) : (
                    <button
                      type="button"
                      disabled={isClaimingId === pos.id}
                      onClick={() => onClaimPosition(pos)}
                      className="rounded-full bg-[#00D632] px-4 py-1.5 text-xs font-bold text-black transition hover:brightness-110 disabled:opacity-50"
                    >
                      {isClaimingId === pos.id ? "Claiming..." : "Claim"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {sharing && (
        <ShareCardModal
          pos={sharing.pos}
          role={sharing.role}
          net={sharing.net}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  );
}
