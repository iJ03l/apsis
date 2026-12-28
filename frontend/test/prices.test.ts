import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBundle, fetchLivePrices } from "../src/worker/prices";

describe("live price bundles", () => {
  it("never invents Reflector or Pyth fallback quotes", async () => {
    const prices = await fetchLivePrices(async () => null, 1_700_000_000_000);
    for (const bundle of Object.values(prices)) {
      assert.equal(bundle.sources.length, 0);
      assert.equal(bundle.median, null);
      assert.equal(bundle.settleable, false);
      for (const source of bundle.sources) {
        assert.equal(source.source.includes("Ref"), false);
      }
    }
    assert.equal(prices["FED-BPS"].median, null);
    assert.equal(prices["FED-BPS"].sources.length, 0);
  });

  it("does not settle when only one real source is fresh", async () => {
    const prices = await fetchLivePrices(async (url) => {
      if (url.includes("coinbase.com") && url.includes("BTC-USD")) {
        return { data: { amount: "48000.12" } };
      }
      return null;
    }, 1_700_000_000_000);
    assert.equal(prices["BTC-5M"].sources.length, 1);
    assert.equal(prices["BTC-5M"].sources[0].source, "Coinbase");
    assert.equal(prices["BTC-5M"].settleable, false);
    assert.equal(prices["ETH-5M"].settleable, false);
  });

  it("marks a market settleable when two real sources agree", async () => {
    const prices = await fetchLivePrices(async (url) => {
      if (url.includes("BTC-USD") && url.includes("coinbase")) {
        return { data: { amount: "48000" } };
      }
      if (url.includes("kraken.com")) {
        return { result: { XXBTZUSD: { c: ["48010"] } } };
      }
      return null;
    }, 1_700_000_000_000);
    assert.equal(prices["BTC-5M"].sources.length, 2);
    assert.equal(prices["BTC-5M"].settleable, true);
    assert.ok((prices["BTC-5M"].median ?? 0) > 48000);
  });

  it("drops non-positive quotes instead of substituting a hardcoded price", () => {
    const bundle = buildBundle("SOL-5M", [
      { source: "Coinbase", price: 0, ts: 1 },
      { source: "Kraken", price: -2, ts: 1 },
    ]);
    assert.equal(bundle.sources.length, 0);
    assert.equal(bundle.median, null);
  });
});
