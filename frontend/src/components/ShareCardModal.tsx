import React, { useState } from "react";
import { ApsisLogo } from "./ApsisLogo";
import { type PlacedPosition } from "./CurveTrader";
import { splitNormalPdf } from "@/lib/amm";

export function ShareCardModal({
  pos,
  role,
  net,
  onClose,
}: {
  pos: PlacedPosition;
  role: "WIN" | "LOSS" | "OPEN";
  net: number;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const shareUrl = `https://apsis-web.idahorjoel.workers.dev/market/${pos.marketId}`;
  const shareText =
    role === "WIN"
      ? `WON +${net.toFixed(2)} XLM trading the ${pos.marketSymbol} curve on Apsis (Stellar Protocol 30)`
      : role === "LOSS"
        ? `Traded the ${pos.marketSymbol} curve on Apsis (${net.toFixed(2)} XLM capped max loss)`
        : `Just shaped a ${pos.marketSymbol} curve on Apsis (Target ${pos.unit}${pos.to.mu.toFixed(pos.to.mu < 10 ? 3 : 1)}, Stake ${pos.stake} XLM)`;

  // Build mini SVG curve path for the card
  const lo = pos.to.mu - pos.to.sigma * 3.5;
  const hi = pos.to.mu + pos.to.sigma * 3.5;
  const vals: number[] = [];
  let maxV = 1e-6;
  for (let i = 0; i <= 40; i++) {
    const x = lo + (i / 40) * (hi - lo);
    const v = splitNormalPdf(x, pos.to);
    vals.push(v);
    if (v > maxV) maxV = v;
  }
  const path = vals
    .map((v, i) => `${i === 0 ? "M" : "L"}${((i / 40) * 320).toFixed(1)},${(74 - (v / (maxV * 1.1)) * 64).toFixed(1)}`)
    .join(" ");

  const accent = role === "LOSS" ? "#fb7185" : "#00D632";

  const copyLink = async () => {
    await navigator.clipboard.writeText(`${shareText} ${shareUrl}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-4 rounded-3xl border border-zinc-800 bg-[#0A0A0C] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Visual Share Card */}
        <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-black p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ApsisLogo className="h-7 w-7" />
              <span className="text-base font-black tracking-tight text-white">Apsis</span>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-black ${
                role === "WIN"
                  ? "bg-[#00D632] text-black"
                  : role === "LOSS"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-zinc-900 text-zinc-300"
              }`}
            >
              {role}
            </span>
          </div>

          <div className="mt-6">
            <div className="font-mono text-xs font-bold text-zinc-500">
              {pos.marketSymbol} · #{pos.marketId}
            </div>
            <div
              className="mt-1 font-mono text-4xl font-black tracking-tight"
              style={{ color: accent }}
            >
              {role === "OPEN"
                ? `${pos.stake} XLM`
                : `${net >= 0 ? "+" : ""}${net.toFixed(2)} XLM`}
            </div>
            <div className="mt-1 font-mono text-xs text-zinc-400">
              Target {pos.unit}
              {pos.to.mu.toFixed(pos.to.mu < 10 ? 3 : 1)} · Peak {pos.peakPayout.toFixed(1)} XLM
            </div>
          </div>

          <svg viewBox="0 0 320 80" className="mt-4 h-20 w-full">
            <path d={path} fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" />
          </svg>

          <div className="mt-3 flex items-center justify-between border-t border-zinc-900 pt-3 font-mono text-[10px] text-zinc-500">
            <span>STELLAR PROTOCOL 30</span>
            <span>apsis-web.idahorjoel.workers.dev</span>
          </div>
        </div>

        {/* Share Actions */}
        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full bg-[#00D632] py-2.5 text-center text-xs font-black text-black transition hover:brightness-110"
          >
            Share on X ↗
          </a>
          <button
            type="button"
            onClick={copyLink}
            className="rounded-full border border-zinc-800 bg-black py-2.5 text-xs font-bold text-white transition hover:border-white"
          >
            {copied ? "Copied ✓" : "Copy Text"}
          </button>
        </div>
      </div>
    </div>
  );
}
