import { computePayout, decayedK, quoteMaxLoss, type CurveParams } from "../src/amm";

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

const PAIRS = 100_000;
let violations = 0;

for (let i = 0; i < PAIRS; i++) {
  const from: CurveParams = {
    mu: randRange(50, 150),
    sigma: randRange(2, 20),
    skew: randRange(-0.45, 0.45),
  };
  const to: CurveParams = {
    mu: randRange(50, 150),
    sigma: randRange(2, 20),
    skew: randRange(-0.45, 0.45),
  };
  const kPos = randRange(1, 50);
  const { maxLoss } = quoteMaxLoss(kPos, from, to);

  // Sample 10 outcomes across support & tails
  for (let s = 0; s < 10; s++) {
    const x = randRange(20, 180);
    const payout = computePayout(maxLoss, kPos, from, to, x);
    const peakTo = (1 / Math.sqrt(2 * Math.PI)) / (to.sigma * (1 - Math.abs(to.skew)));
    const reserved = maxLoss + kPos * peakTo;
    if (payout < -1e-9 || Number.isNaN(payout) || payout - reserved > 1e-6) {
      violations++;
    }
  }
}

// Verify pm-AMM time decay monotonicity
const k0 = 1000;
const kMid = decayedK(k0, 1.25, 0, 1000, 500);
const kEnd = decayedK(k0, 1.25, 0, 1000, 1000);
if (!(kMid > 0 && kMid < k0 && kEnd === 0)) {
  throw new Error("pm-AMM decay invariant failed");
}

console.log(
  `[Apsis Math Fuzz] Tested ${PAIRS.toLocaleString()} curve pairs (${(PAIRS * 10).toLocaleString()} outcomes): ${violations} solvency violations.`,
);
if (violations > 0) process.exit(1);
