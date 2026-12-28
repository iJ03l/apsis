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

function isLive(market: KeeperMarket, nowMs: number): boolean {
  return !market.resolved && !market.voided && nowMs < market.endTs;
}

export function planKeeperActions(opts: PlanOptions): KeeperAction[] {
  const { nowMs, markets, prices, supportsRefunds, supportsTtl } = opts;
  const maxActions = opts.maxActions ?? 6;
  const actions: KeeperAction[] = [];

  const liveBySymbol = new Set(
    markets.filter((m) => isLive(m, nowMs)).map((m) => m.symbol),
  );

  for (const series of ROLLING_SERIES) {
    if (actions.length >= maxActions) break;
    if (liveBySymbol.has(series.symbol)) continue;
    const bundle = bundleForSymbol(prices, series.symbol);
    if (!bundle?.median || bundle.sources.length < 1) continue;
    actions.push({
      type: "create",
      symbol: series.symbol,
      durationMin: series.durationMin,
    });
    liveBySymbol.add(series.symbol);
  }

  const expired = markets
    .filter((m) => !m.resolved && !m.voided && nowMs >= m.endTs)
    .sort((a, b) => a.endTs - b.endTs);

  for (const market of expired) {
    if (actions.length >= maxActions) break;
    if (isFedSymbol(market.symbol)) {
      if (supportsRefunds && nowMs >= market.endTs + REFUND_GRACE_MS) {
        actions.push({ type: "void", marketId: market.id, symbol: market.symbol });
      }
      continue;
    }
    const bundle = bundleForSymbol(prices, market.symbol);
    if (bundle?.settleable) {
      actions.push({ type: "resolve", marketId: market.id, symbol: market.symbol });
      continue;
    }
    if (supportsRefunds && nowMs >= market.endTs + REFUND_GRACE_MS) {
      actions.push({ type: "void", marketId: market.id, symbol: market.symbol });
    }
  }

  if (supportsTtl) {
    const live = markets.filter((m) => isLive(m, nowMs));
    for (const market of live) {
      if (actions.length >= maxActions) break;
      actions.push({ type: "extend", marketId: market.id });
    }
  }

  return actions;
}

export function durationForSymbol(symbol: string): number {
  return seriesForSymbol(symbol)?.durationMin ?? (symbol.endsWith("-15M") ? 15 : 5);
}
