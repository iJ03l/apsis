export const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

export interface CurveParams {
  mu: number;
  sigma: number;
  skew: number; // [-0.5, 0.5]
}

export function splitNormalPdf(x: number, p: CurveParams): number {
  const sigmaSide = x < p.mu ? p.sigma * (1 - p.skew) : p.sigma * (1 + p.skew);
  const z = (x - p.mu) / sigmaSide;
  return (INV_SQRT_2PI / p.sigma) * Math.exp(-0.5 * z * z);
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

export function quoteMaxLoss(
  kPos: number,
  from: CurveParams,
  to: CurveParams,
  gridPoints = 64,
): { maxLoss: number; peakPayout: number; slack: number } {
  const minMu = Math.min(from.mu, to.mu);
  const maxMu = Math.max(from.mu, to.mu);
  const maxSigma = Math.max(from.sigma, to.sigma);
  const minSigma = Math.min(from.sigma, to.sigma);

  const lo = minMu - 5 * maxSigma;
  const hi = maxMu + 5 * maxSigma;
  const h = (hi - lo) / gridPoints;

  const minSide = minSigma * 0.5;
  const mBound = (2 * INV_SQRT_2PI) / Math.pow(minSide, 3);
  const slack = kPos * ((mBound * h * h) / 8);

  let minPnl = 0;
  let maxPnl = 0;
  for (let i = 0; i <= gridPoints; i++) {
    const x = lo + i * h;
    const pnl = kPos * (splitNormalPdf(x, to) - splitNormalPdf(x, from));
    if (pnl < minPnl) minPnl = pnl;
    if (pnl > maxPnl) maxPnl = pnl;
  }

  const maxLoss = -minPnl + slack;
  return {
    maxLoss,
    peakPayout: maxLoss + maxPnl,
    slack,
  };
}

export function computePayout(
  collateral: number,
  kPos: number,
  from: CurveParams,
  to: CurveParams,
  outcome: number,
): number {
  const pnl = kPos * (splitNormalPdf(outcome, to) - splitNormalPdf(outcome, from));
  return Math.max(0, collateral + pnl);
}
