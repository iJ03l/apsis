import type { PriceBundle } from "./prices";
import { bundleForSymbol } from "./prices";
import {
  REFUND_GRACE_MS,
  ROLLING_SERIES,
  isFedSymbol,
  seriesForSymbol,
} from "./series";

export interface KeeperMarket {
  id: number;
  symbol: string;
  resolved: boolean;
  voided?: boolean;
  endTs: number;
  positionCount?: number;
}

export type KeeperAction =
  | { type: "create"; symbol: string; durationMin: number }
  | { type: "resolve"; marketId: number; symbol: string }
  | { type: "void"; marketId: number; symbol: string }
  | { type: "extend"; marketId: number };

export interface PlanOptions {
  nowMs: number;
  markets: KeeperMarket[];
  prices: Record<string, PriceBundle>;
  supportsRefunds: boolean;
  supportsTtl: boolean;
  maxActions?: number;
}

const LONG_MARKET_TTL_MIN_REMAINING_MS = 24 * 60 * 60 * 1000;

function isLive(market: KeeperMarket, nowMs: number): boolean {
  return !market.resolved && !market.voided && nowMs < market.endTs;
}

export function planKeeperActions(opts: PlanOptions): KeeperAction[] {
  const { nowMs, markets, prices, supportsRefunds, supportsTtl } = opts;
  const maxActions = opts.maxActions ?? 6;
  const actions: KeeperAction[] = [];

  // 1. Settle or void expired markets first so the unsettled backlog never grows.
  //    Prioritize markets with real trader positions, then oldest expiry first.
  const expired = markets
    .filter((m) => !m.resolved && !m.voided && nowMs >= m.endTs)
    .sort((a, b) => {
      const aHasPos = (a.positionCount ?? 0) > 0 ? 0 : 1;
      const bHasPos = (b.positionCount ?? 0) > 0 ? 0 : 1;
      if (aHasPos !== bHasPos) return aHasPos - bHasPos;
      return a.endTs - b.endTs;
    });

  for (const market of expired) {
    if (actions.length >= maxActions) break;
    if (isFedSymbol(market.symbol)) {
      if (supportsRefunds && nowMs >= market.endTs + REFUND_GRACE_MS) {
        actions.push({ type: "void", marketId: market.id, symbol: market.symbol });
      }
      continue;
    }
    if (supportsRefunds && nowMs >= market.endTs + REFUND_GRACE_MS) {
      actions.push({ type: "void", marketId: market.id, symbol: market.symbol });
      continue;
    }
    const bundle = bundleForSymbol(prices, market.symbol);
    if (bundle?.settleable) {
      actions.push({ type: "resolve", marketId: market.id, symbol: market.symbol });
    }
  }

  // 2. Open missing rolling series, prioritizing whichever series has been absent longest
  //    so SOL-5M and XLM-5M can never starve behind BTC-5M / ETH-5M.
  const liveBySymbol = new Set(
    markets.filter((m) => isLive(m, nowMs)).map((m) => m.symbol),
  );
  const lastEndBySymbol = new Map<string, number>();
  for (const market of markets) {
    const prev = lastEndBySymbol.get(market.symbol) ?? -Infinity;
    if (market.endTs > prev) lastEndBySymbol.set(market.symbol, market.endTs);
  }

  const missingSeries = ROLLING_SERIES.filter((s) => !liveBySymbol.has(s.symbol)).sort(
    (a, b) =>
      (lastEndBySymbol.get(a.symbol) ?? -Infinity) -
      (lastEndBySymbol.get(b.symbol) ?? -Infinity),
  );

  for (const series of missingSeries) {
    if (actions.length >= maxActions) break;
    const bundle = bundleForSymbol(prices, series.symbol);
    if (!bundle?.median || bundle.sources.length < 1) continue;
    actions.push({
      type: "create",
      symbol: series.symbol,
      durationMin: series.durationMin,
    });
    liveBySymbol.add(series.symbol);
  }

  // 3. Only spend TTL-extension txs on long-dated live markets (>24h remaining).
  //    Short 5m/15m rounds already get full max-TTL bumps on init_market and resolve.
  if (supportsTtl) {
    const longLive = markets.filter(
      (m) => isLive(m, nowMs) && m.endTs - nowMs > LONG_MARKET_TTL_MIN_REMAINING_MS,
    );
    for (const market of longLive) {
      if (actions.length >= maxActions) break;
      actions.push({ type: "extend", marketId: market.id });
    }
  }

  return actions;
}

export function durationForSymbol(symbol: string): number {
  return seriesForSymbol(symbol)?.durationMin ?? (symbol.endsWith("-15M") ? 15 : 5);
}
