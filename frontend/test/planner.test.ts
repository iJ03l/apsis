import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planKeeperActions, type KeeperMarket } from "../src/worker/planner";
import type { PriceBundle } from "../src/worker/prices";

function bundle(symbol: string, settleable: boolean): PriceBundle {
  const sources = settleable
    ? [
        { source: "Coinbase", price: 100, ts: 1 },
        { source: "Kraken", price: 100.1, ts: 1 },
      ]
    : [{ source: "Coinbase", price: 100, ts: 1 }];
  return {
    symbol,
    median: 100,
    spreadPct: 0.1,
    sources,
    settleable,
  };
}

function prices(settleable = true): Record<string, PriceBundle> {
  return {
    "BTC-5M": bundle("BTC-5M", settleable),
    "BTC-15M": bundle("BTC-15M", settleable),
    "BTC-USD": bundle("BTC-USD", settleable),
    "ETH-5M": bundle("ETH-5M", settleable),
    "ETH-USD": bundle("ETH-USD", settleable),
    "SOL-5M": bundle("SOL-5M", settleable),
    "SOL-USD": bundle("SOL-USD", settleable),
    "XLM-5M": bundle("XLM-5M", settleable),
    "XLM-USD": bundle("XLM-USD", settleable),
    "FED-BPS": {
      symbol: "FED-BPS",
      median: null,
      spreadPct: null,
      sources: [],
      settleable: false,
    },
  };
}

describe("keeper planner", () => {
  it("recreates dropped rolling series without waiting for old settlement", () => {
    const now = 1_000_000;
    const markets: KeeperMarket[] = [
      { id: 10, symbol: "BTC-15M", resolved: false, endTs: now + 60_000 },
      { id: 8, symbol: "XLM-5M", resolved: true, endTs: now - 86_400_000 },
      { id: 9, symbol: "SOL-5M", resolved: true, endTs: now - 3_600_000 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: false,
      maxActions: 10,
    });
    const created = actions.filter((a) => a.type === "create").map((a) => a.symbol);
    assert.deepEqual(created.sort(), ["BTC-5M", "ETH-5M", "SOL-5M", "XLM-5M"].sort());
    assert.equal(created.includes("BTC-15M"), false);
  });

  it("creates the next round even when the expired round cannot settle yet", () => {
    const now = 2_000_000;
    const markets: KeeperMarket[] = [
      { id: 21, symbol: "ETH-5M", resolved: false, endTs: now - 1_000 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(false),
      supportsRefunds: true,
      supportsTtl: false,
      maxActions: 10,
    });
    assert.ok(actions.some((a) => a.type === "create" && a.symbol === "ETH-5M"));
    assert.equal(
      actions.some((a) => a.type === "resolve" && a.marketId === 21),
      false,
    );
  });

  it("does not settle FED-BPS and voids it only after the refund grace", () => {
    const endTs = 5_000_000;
    const markets: KeeperMarket[] = [
      { id: 14, symbol: "FED-BPS", resolved: false, endTs },
    ];
    const before = planKeeperActions({
      nowMs: endTs + 1_000,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: false,
    });
    assert.equal(before.some((a) => a.type === "resolve" || a.type === "void"), false);

    const after = planKeeperActions({
      nowMs: endTs + 1_800_000,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: false,
    });
    assert.ok(after.some((a) => a.type === "void" && a.marketId === 14));
  });

  it("keeps series independent when one asset has no usable price", () => {
    const now = 3_000_000;
    const p = prices(true);
    p["XLM-5M"] = {
      symbol: "XLM-5M",
      median: null,
      spreadPct: null,
      sources: [],
      settleable: false,
    };
    p["XLM-USD"] = p["XLM-5M"];
    const actions = planKeeperActions({
      nowMs: now,
      markets: [],
      prices: p,
      supportsRefunds: false,
      supportsTtl: false,
      maxActions: 10,
    });
    const created = actions.filter((a) => a.type === "create").map((a) => a.symbol);
    assert.equal(created.includes("XLM-5M"), false);
    assert.ok(created.includes("BTC-5M"));
    assert.ok(created.includes("ETH-5M"));
  });

  it("settles expired markets before creating new rounds under tight action caps", () => {
    const now = 4_000_000;
    const markets: KeeperMarket[] = [
      { id: 101, symbol: "BTC-5M", resolved: false, endTs: now - 10_000 },
      { id: 102, symbol: "ETH-5M", resolved: false, endTs: now - 5_000 },
      { id: 103, symbol: "SOL-5M", resolved: false, endTs: now - 2_000 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: true,
      maxActions: 4,
    });
    assert.deepEqual(
      actions.slice(0, 3).map((a) => a.type),
      ["resolve", "resolve", "resolve"],
    );
    assert.equal(actions[3].type, "create");
  });

  it("prioritizes expired markets with trader positions and voids rounds past refund grace", () => {
    const now = 10_000_000;
    const markets: KeeperMarket[] = [
      { id: 1, symbol: "BTC-5M", resolved: false, endTs: now - 2_000_000, positionCount: 0 },
      { id: 2, symbol: "ETH-5M", resolved: false, endTs: now - 10_000, positionCount: 2 },
      { id: 3, symbol: "SOL-5M", resolved: false, endTs: now - 20_000, positionCount: 0 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: false,
      maxActions: 3,
    });
    assert.deepEqual(actions, [
      { type: "resolve", marketId: 2, symbol: "ETH-5M" },
      { type: "void", marketId: 1, symbol: "BTC-5M" },
      { type: "resolve", marketId: 3, symbol: "SOL-5M" },
    ]);
  });

  it("reopens longest-absent series first so SOL-5M and XLM-5M cannot starve", () => {
    const now = 8_000_000;
    const markets: KeeperMarket[] = [
      { id: 10, symbol: "BTC-5M", resolved: true, endTs: now - 60_000 },
      { id: 11, symbol: "ETH-5M", resolved: true, endTs: now - 60_000 },
      { id: 12, symbol: "BTC-15M", resolved: false, endTs: now + 300_000 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: false,
      maxActions: 2,
    });
    assert.deepEqual(
      actions.map((a) => (a.type === "create" ? a.symbol : a.type)),
      ["SOL-5M", "XLM-5M"],
    );
  });

  it("skips TTL extend on short 5m/15m rounds but extends long-dated live markets", () => {
    const now = 9_000_000;
    const markets: KeeperMarket[] = [
      { id: 1, symbol: "BTC-5M", resolved: false, endTs: now + 300_000 },
      { id: 2, symbol: "ETH-5M", resolved: false, endTs: now + 300_000 },
      { id: 3, symbol: "SOL-5M", resolved: false, endTs: now + 300_000 },
      { id: 4, symbol: "XLM-5M", resolved: false, endTs: now + 300_000 },
      { id: 5, symbol: "BTC-15M", resolved: false, endTs: now + 900_000 },
      { id: 6, symbol: "XLM-USD", resolved: false, endTs: now + 3 * 24 * 60 * 60 * 1000 },
    ];
    const actions = planKeeperActions({
      nowMs: now,
      markets,
      prices: prices(true),
      supportsRefunds: true,
      supportsTtl: true,
      maxActions: 8,
    });
    assert.deepEqual(actions, [{ type: "extend", marketId: 6 }]);
  });
});
