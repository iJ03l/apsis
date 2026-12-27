export const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
export const SCALE = 1_000_000_000;

export interface CurveParams {
  mu: number;
  sigma: number;
  skew: number; // [-0.5, 0.5]
}

export function splitNormalPdf(x: number, p: CurveParams): number {
  const sigmaSide = x < p.mu ? p.sigma * (1 - p.skew) : p.sigma * (1 + p.skew);
  const z = (x - p.mu) / Math.max(1e-6, sigmaSide);
  return (INV_SQRT_2PI / Math.max(1e-6, p.sigma)) * Math.exp(-0.5 * z * z);
}

export function decayedK(
  k0: number,
  gamma: number,
  startMs: number,
  endMs: number,
  nowMs: number,
): number {
  if (nowMs >= endMs) return 0;
  if (nowMs <= startMs || endMs <= startMs) return k0;
  const frac = (endMs - nowMs) / (endMs - startMs);
  return k0 * Math.pow(frac, gamma);
}

export function quoteTrade(
  kPool: number,
  from: CurveParams,
  to: CurveParams,
  stake: number,
  gridPoints = 64,
): {
  kPos: number;
  maxLoss: number;
  peakPayout: number;
  breakEvenLow: number | null;
  breakEvenHigh: number | null;
  minPnl: number;
  maxPnl: number;
} {
  const minMu = Math.min(from.mu, to.mu);
  const maxMu = Math.max(from.mu, to.mu);
  const maxSigma = Math.max(from.sigma, to.sigma);
  const minSigma = Math.min(from.sigma, to.sigma);

  const lo = minMu - 5 * maxSigma;
  const hi = maxMu + 5 * maxSigma;
  const h = (hi - lo) / gridPoints;

  const minSide = minSigma * 0.5;
  const mBound = (2 * INV_SQRT_2PI) / Math.pow(minSide, 3);
  const unitSlack = kPool * ((mBound * h * h) / 8);

  let unitMinPnl = 0;
  for (let i = 0; i <= gridPoints; i++) {
    const x = lo + i * h;
    const pnl = kPool * (splitNormalPdf(x, to) - splitNormalPdf(x, from));
    if (pnl < unitMinPnl) unitMinPnl = pnl;
  }

  const unitLoss = -unitMinPnl + unitSlack;
  // Normalize max pool depth to sigma so high-price assets (BTC/ETH) and low-price assets (XLM) scale identically
  const effectivePoolK = Math.max(kPool, 5000 * 2.506628 * from.sigma);
  const kPos =
    unitLoss <= 1e-12 ? effectivePoolK : Math.min(effectivePoolK, (stake * kPool) / unitLoss);

  let minPnl = 0;
  let maxPnl = 0;
  let breakEvenLow: number | null = null;
  let breakEvenHigh: number | null = null;

  for (let i = 0; i <= 200; i++) {
    const x = lo + (i / 200) * (hi - lo);
    const pnl = kPos * (splitNormalPdf(x, to) - splitNormalPdf(x, from));
    if (pnl < minPnl) minPnl = pnl;
    if (pnl > maxPnl) maxPnl = pnl;
    if (pnl >= 0) {
      if (breakEvenLow === null) breakEvenLow = x;
      breakEvenHigh = x;
    }
  }

  return {
    kPos,
    maxLoss: stake,
    peakPayout: stake + maxPnl,
    breakEvenLow,
    breakEvenHigh,
    minPnl,
    maxPnl,
  };
}
