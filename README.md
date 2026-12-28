# Apsis

Apsis is a Stellar testnet app for people who want to bet on **where** a price will be, not only whether it goes up or down.

You choose a short crypto market, drag a curve toward the price you expect, and stake test USDC. Your loss cannot exceed that stake. If the real settlement price lands near your curve, you can receive more than you staked. If it lands far away, you lose the stake.

**Worked example.** Bitcoin is trading near 48,000. You open BTC-5M, stake 25 USDC, and center a tight curve at 48,200. After five minutes the keeper reads live prices from Coinbase, Kraken, and CoinGecko. If at least two of those prices are fresh, the market settles at the median. You claim in USDC. If the feeds are down, Apsis does not invent a price. On the new contract, if the market still cannot settle 30 minutes after expiry, you can reclaim your stake and fee.

[Live app](https://apsis-web.idahorjoel.workers.dev) · [Current testnet contract](https://lab.stellar.org/r/testnet/contract/CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO)

This is unaudited testnet software. Joel deploys contract and Worker updates himself. See [docs/DEPLOY.md](docs/DEPLOY.md).

## What the live app does today

- Rolling USDC markets: `BTC-5M`, `ETH-5M`, `SOL-5M`, `XLM-5M`, `BTC-15M`.
- Traders connect Freighter, Varial, or a local testnet burner key. The burner is a real testnet account funded by Friendbot, not a fake login.
- Prices shown in the UI come from `/api/prices`. That endpoint returns only live Coinbase, Kraken, and CoinGecko quotes. If a source fails, it is omitted. Nothing is filled in with a hardcoded number.
- `FED-BPS` has no free live data source. New trading on that market is disabled. The old contract cannot refund it. The new contract can void it after the refund window.
- Settlement uses the median of at least two real prices. One surviving feed is not enough.

The current deployed contract is `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`. It cannot be upgraded. Existing users still settle and claim there. The code in this repo is the next contract: it enforces expiry and oracle freshness on-chain, extends storage TTL, reserves vault funds for unpaid trader payouts, and adds a refund path.

## Current testnet deployment

- **App:** https://apsis-web.idahorjoel.workers.dev
- **Price API:** https://apsis-web.idahorjoel.workers.dev/api/prices
- **Contract:** `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`
- **Test USDC SAC:** `CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM` (issuer `GAN6OUMT5O7APRBUNYE4TG3QNQHBXGWT36X6NRBUQH4ZL6ZXVJOXMOEL`)
- **Cron:** `*/5 * * * *` on the Cloudflare Worker in `frontend/worker.ts`

USDC markets 9 through 14 were the first USDC rounds. Later rolling rounds reuse the same contract. `XLM-USD` market 1 is an older XLM-token market with unclaimed positions and ends on 3 Jan 2027.

## How a trade works

1. The pool publishes a split-normal curve: center `mu`, width `sigma`, and skew.
2. You move that curve and choose a USDC stake.
3. The contract checks a 64-point max-loss certificate so the stake covers the worst loss.
4. After expiry, `resolve()` needs two fresh oracle reports. The new contract also refuses to resolve before `end_ts_ms`.
5. You claim `max(0, stake + k * (your_curve(price) - old_curve(price)))`.

Liquidity providers post the USDC backing. Time decay can release some of that backing, but withdrawals cannot leave the vault short of unpaid trader payouts or refunds.

## Tests

```bash
cargo test
stellar contract build
npm --prefix math install && npm --prefix math test
npm --prefix frontend install && npm --prefix frontend test && npm --prefix frontend run build
```

Contract tests cover math, a full trade lifecycle, early resolution, stale oracle reports, refunds, TTL extension, Fed market halt, and LP withdrawals that try to drain winner funds.

The math fuzz checks 100,000 curve pairs and also checks that a reserved payout cap covers the actual payout.

Worker tests cover dropped-series recovery, missing price feeds, and refusal to settle `FED-BPS` on a fake 25.

## Run locally

```bash
npm --prefix frontend install
npm --prefix frontend run dev
```

Open `http://localhost:5173`. Node 22+ is required. Local `/api/*` routes need the Worker (`wrangler dev` from `frontend/`) if you want prices or the faucet.

## Limits

- Testnet only. Not audited.
- The keeper still submits prices. The new contract checks expiry, freshness, source count, and spread, but it does not read Reflector by itself.
- Reflector is a better trust model because prices live on Stellar, but its public feed updates about every five minutes. That is coarse for a five minute market, so Apsis still uses faster public CEX quotes and refuses to settle when those quotes are missing.
- There is no automatic Blend or T-bill yield. `accrue_yield` only records yield if the admin actually deposits tokens.
- Cloudflare free plan limits apply: the cron stays on a five minute schedule and caps RPC work per tick.

## License

MIT
