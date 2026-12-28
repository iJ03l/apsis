export interface RollingSeries {
  symbol: string;
  durationMin: number;
  asset: "BTC" | "ETH" | "SOL" | "XLM";
}

export const ROLLING_SERIES: RollingSeries[] = [
  { symbol: "BTC-5M", durationMin: 5, asset: "BTC" },
  { symbol: "ETH-5M", durationMin: 5, asset: "ETH" },
  { symbol: "SOL-5M", durationMin: 5, asset: "SOL" },
  { symbol: "XLM-5M", durationMin: 5, asset: "XLM" },
  { symbol: "BTC-15M", durationMin: 15, asset: "BTC" },
];

export const REFUND_GRACE_MS = 1_800_000;
export const MIN_SETTLEMENT_SOURCES = 2;
export const FREE_PLAN_SUBREQUEST_BUDGET = 48;

export function seriesForSymbol(symbol: string): RollingSeries | undefined {
  return ROLLING_SERIES.find((s) => s.symbol === symbol);
}

export function assetForSymbol(symbol: string): RollingSeries["asset"] | null {
  if (symbol.startsWith("BTC")) return "BTC";
  if (symbol.startsWith("ETH")) return "ETH";
  if (symbol.startsWith("SOL")) return "SOL";
  if (symbol.startsWith("XLM")) return "XLM";
  return null;
}

export function isFedSymbol(symbol: string): boolean {
  return symbol === "FED-BPS";
}
