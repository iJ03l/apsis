import React from "react";

export function WalletModal({
  isFunding,
  onConnectBurner,
  onConnectFreighter,
  onClose,
}: {
  isFunding: boolean;
  onConnectBurner: () => Promise<void>;
  onConnectFreighter: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm space-y-3 rounded-3xl border border-zinc-800 bg-black p-6 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black tracking-tight">Connect Wallet</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-2 py-0.5 text-zinc-500 hover:text-white"
          >
            ×
          </button>
        </div>

        <button
          type="button"
          disabled={isFunding}
          onClick={async () => {
            await onConnectBurner();
            onClose();
          }}
          className="flex w-full items-center justify-between rounded-2xl bg-[#00D632] p-4 text-left text-black transition hover:brightness-105 disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-black">
              {isFunding ? "Funding 1,000 USDC..." : "1-Click Testnet Burner"}
            </div>
            <div className="text-xs font-semibold text-black/75">
              Instant · Auto-funded with $1,000 Test USDC
            </div>
          </div>
          <span className="text-lg font-black">→</span>
        </button>

        <button
          type="button"
          disabled={isFunding}
          onClick={async () => {
            await onConnectFreighter();
            onClose();
          }}
          className="flex w-full items-center justify-between rounded-2xl border border-zinc-800 bg-[#0A0A0C] p-4 text-left text-white transition hover:border-[#00D632] disabled:opacity-60"
        >
          <div>
            <div className="text-sm font-bold">Freighter / Varial Wallet</div>
            <div className="text-xs text-zinc-400">Stellar Testnet browser extension</div>
          </div>
          <span className="text-lg font-bold text-zinc-400">→</span>
        </button>
      </div>
    </div>
  );
}
