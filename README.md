# Apsis

Apsis is a Stellar testnet price-distribution AMM for traders who want to forecast **where** a price will settle, not only whether it goes up or down.

You choose a short crypto market, drag a curve toward the price you expect, and stake test USDC. Your loss cannot exceed that stake. If the real settlement price lands near your curve, you can receive more than you staked. If it lands far away, you lose the stake.

**Worked example.** Bitcoin is trading near 48,000. You open BTC-5M, stake 25 USDC, and center a tight curve at 48,200. After five minutes the keeper reads live prices from Coinbase, Kraken, and CoinGecko. If at least two of those prices are fresh, the market settles at the median. You claim in USDC. If the feeds are down, Apsis does not invent a price. If the market still cannot settle 30 minutes after expiry, you can reclaim your stake and fee.

[Live app](https://apsis-web.idahorjoel.workers.dev) · [Active testnet contract (v2)](https://lab.stellar.org/r/testnet/contract/CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF)

This is unaudited testnet software. See [docs/DEPLOY.md](docs/DEPLOY.md) for deployment and TTL maintenance steps.

## What the live app does today

- Rolling USDC markets: `BTC-5M`, `ETH-5M`, `SOL-5M`, `XLM-5M`, `BTC-15M`.
- Traders connect Freighter, Varial, or a local testnet burner key. The burner is a real testnet account funded by Friendbot, not a fake login.
- Prices shown in the UI come from `/api/prices`. That endpoint returns only live Coinbase, Kraken, and CoinGecko quotes. If a source fails, it is omitted. Nothing is filled in with a hardcoded number.
- `FED-BPS` has no free live data source. New trading on that market is disabled.
- Settlement uses the median of at least two real prices. One surviving feed is not enough.

New rolling rounds run on contract `CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF` (v2), which enforces expiry and oracle freshness on-chain, extends storage TTL, reserves vault funds for unpaid trader payouts, and supports refunds via `void_market()`. Existing positions from earlier rounds stay claimable on legacy contract `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO` (v1), which cannot be upgraded and whose storage TTL has been extended.

## Current testnet deployment

- **App:** https://apsis-web.idahorjoel.workers.dev
- **Price API:** https://apsis-web.idahorjoel.workers.dev/api/prices
- **Active Contract (v2):** `CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF` (deploy tx `e288e9c3f6d7edd2d814eef10f58d6e859bb995ff73f34ce9beeaba40b14d541`, WASM hash `ae22595546db190228731b4471ac158046767c0efbd538f46fa03bf2f5635f4e`, 29,718 bytes)
- **Legacy Contract (v1 claims):** `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`
- **Test USDC SAC:** `CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM` (issuer `GAN6OUMT5O7APRBUNYE4TG3QNQHBXGWT36X6NRBUQH4ZL6ZXVJOXMOEL`)
- **Cron:** `*/2 * * * *` on the Cloudflare Worker in `frontend/worker.ts`

Legacy USDC markets 9 through 14 and `XLM-USD` market 1 (ending 3 Jan 2027, 3 positions) remain readable and claimable on the legacy contract. New 5m and 15m rolling rounds run on the active v2 contract.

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
- Cloudflare free plan limits apply: the cron runs every two minutes (`*/2 * * * *`), prioritizes settling expired rounds before opening new ones, and caps RPC subrequests per tick.

## License

MIT
