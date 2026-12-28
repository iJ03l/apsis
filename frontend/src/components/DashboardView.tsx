import React, { useState } from "react";
import { APSIS_LEGACY_CONTRACT_ID } from "@/lib/stellar";
import { type MarketSpec, type PlacedPosition } from "./CurveTrader";
import { ShareCardModal } from "./ShareCardModal";

const posContractId = (p: PlacedPosition) => p.contractId ?? APSIS_LEGACY_CONTRACT_ID;

export function getPositionOutcome(pos: PlacedPosition, market?: MarketSpec) {
  if (pos.claimed && pos.claimedPayout !== undefined) {
    const net = pos.claimedPayout - pos.stake;
    return {
      role: net >= 0 ? ("WIN" as const) : ("LOSS" as const),
      payout: pos.claimedPayout,
      net,
    };
  }
  if (market?.voided) {
    const payout = pos.claimedPayout ?? pos.onChainPayout ?? pos.stake;
    const net = payout - pos.stake;
    return {
      role: net >= 0 ? ("WIN" as const) : ("LOSS" as const),
      payout,
      net,
    };
  }
  if (market?.resolved && market.outcome !== undefined) {
    if (pos.onChainPayout !== undefined) {
      const net = pos.onChainPayout - pos.stake;
      return {
        role: net >= 0 ? ("WIN" as const) : ("LOSS" as const),
        payout: pos.onChainPayout,
        net,
      };
    }
    return { role: "OPEN" as const, payout: pos.stake, net: 0 };
  }
  return { role: "OPEN" as const, payout: pos.stake, net: 0 };
}

export function TradeHistoryCard({
  title = "History",
  positions,
  markets,
  isSettlingId,
  isClaimingId,
  onSettleMarket,
  onClaimPosition,
  onOpenMarket,
}: {
  title?: string;
  positions: PlacedPosition[];
  markets: MarketSpec[];
  isSettlingId: number | null;
  isClaimingId: string | null;
  onSettleMarket: (marketId: number, symbol: string) => Promise<void>;
  onClaimPosition: (pos: PlacedPosition) => Promise<void>;
  onOpenMarket: (marketId: number, contractId?: string) => void;
}) {
  const [filter, setFilter] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");
  const [sharing, setSharing] = useState<{
    pos: PlacedPosition;
    role: "WIN" | "LOSS" | "OPEN";
    net: number;
  } | null>(null);

  const marketFor = (p: PlacedPosition) =>
    markets.find((m) => m.id === p.marketId && m.contractId === posContractId(p));
  const evaluated = positions.map((p) => ({
    pos: p,
    market: marketFor(p),
    ...getPositionOutcome(p, marketFor(p)),
  }));

  const filtered = evaluated.filter((e) => {
    if (filter === "OPEN") return e.role === "OPEN";
    if (filter === "CLOSED") return e.role !== "OPEN";
    return true;
  });

  return (
    <div className="rounded-3xl bg-black p-5 text-white shadow-xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-white">{title}</h2>
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          {(["ALL", "OPEN", "CLOSED"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 transition ${
                filter === f ? "bg-[#00D632] text-black" : "bg-zinc-900 text-zinc-400 hover:text-white"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-8 text-center text-xs font-medium text-zinc-500">
          No {filter === "ALL" ? "" : filter.toLowerCase() + " "}trades yet.
        </div>
      ) : (
        <div className="divide-y divide-zinc-900">
          {filtered.map(({ pos, market, role, net }) => (
            <div
              key={pos.id}
              className="flex flex-wrap items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
            >
              <div className="flex items-center gap-3">
                <span
                  className={`w-14 rounded-full py-1 text-center text-[10px] font-black ${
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
                    onClick={() => onOpenMarket(pos.marketId, posContractId(pos))}
                    className="font-mono text-sm font-bold text-white hover:text-[#00D632]"
                  >
                    {pos.marketSymbol} #{pos.marketId}
                  </button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-zinc-500">
                    <span>
                      Target {pos.unit}
                      {pos.to.mu.toFixed(pos.to.mu < 10 ? 3 : 1)}
                    </span>
                    <span>·</span>
                    <span>${pos.stake} USDC</span>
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

              <div className="flex items-center gap-2">
                {role !== "OPEN" && (
                  <span
                    className={`font-mono text-sm font-black ${
                      net >= 0 ? "text-[#00D632]" : "text-rose-400"
                    }`}
                  >
                    {net >= 0 ? `+$${net.toFixed(2)}` : `-$${Math.abs(net).toFixed(2)}`}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setSharing({ pos, role, net })}
                  className="rounded-full border border-zinc-800 bg-[#0A0A0C] px-3 py-1.5 text-xs font-bold text-zinc-300 hover:border-white hover:text-white"
                >
                  Share
                </button>

                {!(market?.resolved || market?.voided) ? (
                  market && Date.now() >= market.endTsMs ? (
                    <span className="font-mono text-[11px] font-semibold text-amber-300">
                      Settling…
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] font-semibold text-zinc-500">
                      Live
                    </span>
                  )
                ) : pos.claimed ? (
                  <span className="font-mono text-xs font-bold text-zinc-500">Claimed</span>
                ) : (
                  <button
                    type="button"
                    disabled={isClaimingId === pos.id}
                    onClick={() => onClaimPosition(pos)}
                    className="rounded-full bg-[#00D632] px-4 py-1.5 text-xs font-black text-black transition hover:brightness-110 disabled:opacity-50"
                  >
                    {isClaimingId === pos.id
                      ? "Claiming..."
                      : market?.voided
                        ? "Claim refund"
                        : "Claim USDC"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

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

export function DashboardView({
  positions,
  markets,
  usdcBalance,
  isSettlingId,
  isClaimingId,
  onSettleMarket,
  onClaimPosition,
  onOpenMarket,
}: {
  positions: PlacedPosition[];
  markets: MarketSpec[];
  usdcBalance: string | null;
  isSettlingId: number | null;
  isClaimingId: string | null;
  onSettleMarket: (marketId: number, symbol: string) => Promise<void>;
  onClaimPosition: (pos: PlacedPosition) => Promise<void>;
  onOpenMarket: (marketId: number, contractId?: string) => void;
}) {
  const marketFor = (p: PlacedPosition) =>
    markets.find((m) => m.id === p.marketId && m.contractId === posContractId(p));
  const evaluated = positions.map((p) => ({
    pos: p,
    market: marketFor(p),
    ...getPositionOutcome(p, marketFor(p)),
  }));

  const wins = evaluated.filter((e) => e.role === "WIN").length;
  const losses = evaluated.filter((e) => e.role === "LOSS").length;
  const totalNet = evaluated.reduce((acc, e) => acc + e.net, 0);
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-black tracking-tight text-white">Dashboard</h1>
        <span className="rounded-full border border-zinc-800 bg-[#0C0D10] px-3.5 py-1 font-mono text-xs font-bold text-[#00D632]">
          {positions.length} trades
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-3xl bg-black p-5 text-white shadow-xl">
          <div className="text-xs font-medium text-zinc-500">Net P&amp;L</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-black ${
              totalNet > 0 ? "text-[#00D632]" : totalNet < 0 ? "text-rose-400" : "text-white"
            }`}
          >
            {totalNet >= 0 ? `+$${totalNet.toFixed(2)}` : `-$${Math.abs(totalNet).toFixed(2)}`}
          </div>
        </div>

        <div className="rounded-3xl bg-black p-5 text-white shadow-xl">
          <div className="text-xs font-medium text-zinc-500">Win / Loss</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-white">
            <span className="text-[#00D632]">{wins}W</span>
            <span className="mx-1.5 text-zinc-600">-</span>
            <span className="text-rose-400">{losses}L</span>
          </div>
        </div>

        <div className="rounded-3xl bg-black p-5 text-white shadow-xl">
          <div className="text-xs font-medium text-zinc-500">Win Rate</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-white">{winRate}%</div>
        </div>

        <div className="rounded-3xl bg-black p-5 text-white shadow-xl">
          <div className="text-xs font-medium text-zinc-500">Balance</div>
          <div className="mt-1.5 font-mono text-2xl font-black text-[#00D632]">
            {usdcBalance ? `$${Number(usdcBalance).toFixed(2)}` : "n/a"}
          </div>
        </div>
      </div>

      <TradeHistoryCard
        title="All Trades"
        positions={positions}
        markets={markets}
        isSettlingId={isSettlingId}
        isClaimingId={isClaimingId}
        onSettleMarket={onSettleMarket}
        onClaimPosition={onClaimPosition}
        onOpenMarket={onOpenMarket}
      />
    </div>
  );
}
