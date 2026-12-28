import { MIN_SETTLEMENT_SOURCES } from "./series";

export interface OracleFeed {
  source: string;
  price: number;
  ts: number;
}

export interface PriceBundle {
  symbol: string;
  median: number | null;
  spreadPct: number | null;
  sources: OracleFeed[];
  settleable: boolean;
}

export type JsonFetcher = (url: string, timeoutMs?: number) => Promise<any | null>;

export async function safeFetchJson(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Apsis-Oracle-Relay/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(id);
  }
}

export function medianOf(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function positiveNumber(value: unknown): number | null {
  const n = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function buildBundle(
  symbol: string,
  feeds: OracleFeed[],
): PriceBundle {
  const sources = feeds.filter((f) => f.price > 0 && Number.isFinite(f.price));
  if (sources.length === 0) {
    return { symbol, median: null, spreadPct: null, sources: [], settleable: false };
  }
  const prices = sources.map((f) => f.price);
  const median = medianOf(prices);
  const spreadPct = ((Math.max(...prices) - Math.min(...prices)) / median) * 100;
  return {
    symbol,
    median,
    spreadPct,
    sources,
    settleable: sources.length >= MIN_SETTLEMENT_SOURCES,
  };
}

export async function fetchLivePrices(
  fetcher: JsonFetcher = safeFetchJson,
  now = Date.now(),
): Promise<Record<string, PriceBundle>> {
  const [cbXlm, cbBtc, cbEth, cbSol, kraken, cg] = await Promise.all([
    fetcher("https://api.coinbase.com/v2/prices/XLM-USD/spot"),
    fetcher("https://api.coinbase.com/v2/prices/BTC-USD/spot"),
    fetcher("https://api.coinbase.com/v2/prices/ETH-USD/spot"),
    fetcher("https://api.coinbase.com/v2/prices/SOL-USD/spot"),
    fetcher("https://api.kraken.com/0/public/Ticker?pair=XXLMZUSD,XXBTZUSD,XETHZUSD,SOLUSD"),
    fetcher(
      "https://api.coingecko.com/api/v3/simple/price?ids=stellar,bitcoin,ethereum,solana&vs_currencies=usd",
    ),
  ]);

  const kr = kraken?.result ?? {};

  const collect = (
    cbVal: unknown,
    krVal: unknown,
    cgVal: unknown,
  ): OracleFeed[] => {
    const feeds: OracleFeed[] = [];
    const cb = positiveNumber(cbVal);
    const krPrice = positiveNumber(krVal);
    const cgPrice = positiveNumber(cgVal);
    if (cb !== null) feeds.push({ source: "Coinbase", price: cb, ts: now });
    if (krPrice !== null) feeds.push({ source: "Kraken", price: krPrice, ts: now });
    if (cgPrice !== null) feeds.push({ source: "CoinGecko", price: cgPrice, ts: now });
    return feeds;
  };

  const xlm = buildBundle("XLM", collect(cbXlm?.data?.amount, kr.XXLMZUSD?.c?.[0], cg?.stellar?.usd));
  const btc = buildBundle("BTC", collect(cbBtc?.data?.amount, kr.XXBTZUSD?.c?.[0], cg?.bitcoin?.usd));
  const eth = buildBundle("ETH", collect(cbEth?.data?.amount, kr.XETHZUSD?.c?.[0], cg?.ethereum?.usd));
  const sol = buildBundle("SOL", collect(cbSol?.data?.amount, kr.SOLUSD?.c?.[0], cg?.solana?.usd));

  const withSymbol = (bundle: PriceBundle, symbol: string): PriceBundle => ({
    ...bundle,
    symbol,
  });

  return {
    "XLM-USD": withSymbol(xlm, "XLM-USD"),
    "XLM-5M": withSymbol(xlm, "XLM-5M"),
    "BTC-USD": withSymbol(btc, "BTC-USD"),
    "BTC-5M": withSymbol(btc, "BTC-5M"),
    "BTC-15M": withSymbol(btc, "BTC-15M"),
    "ETH-USD": withSymbol(eth, "ETH-USD"),
    "ETH-5M": withSymbol(eth, "ETH-5M"),
    "SOL-USD": withSymbol(sol, "SOL-USD"),
    "SOL-5M": withSymbol(sol, "SOL-5M"),
    "FED-BPS": {
      symbol: "FED-BPS",
      median: null,
      spreadPct: null,
      sources: [],
      settleable: false,
    },
  };
}

export function bundleForSymbol(
  prices: Record<string, PriceBundle>,
  symbol: string,
): PriceBundle | null {
  if (prices[symbol]) return prices[symbol];
  if (symbol.startsWith("BTC")) return prices["BTC-USD"] ?? null;
  if (symbol.startsWith("ETH")) return prices["ETH-USD"] ?? null;
  if (symbol.startsWith("SOL")) return prices["SOL-USD"] ?? null;
  if (symbol.startsWith("XLM")) return prices["XLM-USD"] ?? null;
  return null;
}
