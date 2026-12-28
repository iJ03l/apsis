# Deploy steps for Joel

Extend TTL on the current contract before judging continues. On 28 Dec 2026 the live instance, market 1, and position 1 each had about 5.9 days of TTL left, which lands around 3 Jan 2027.

You run every command yourself. Stay on Stellar testnet.

## What stays the same

The live contract `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO` has no upgrade function. Existing markets and positions stay on that contract. Traders can still settle and claim there.

The new contract is a separate deployment. After you point the Worker and frontend at it, new 5 minute and 15 minute rounds open on the new contract. The Worker keeps settling expired rounds on the old contract.

## 1. Keep the current contract alive through judging

Install Stellar CLI 30.x, then extend the live instance and Wasm:

```bash
stellar contract extend \
  --source YOUR_TESTNET_IDENTITY \
  --network testnet \
  --id CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO \
  --ledgers-to-extend 535679
```

`535679` is the CLI maximum and is about 30 days. If judging lasts longer, run the same command again before the TTL gets short.

Persistent market and position entries have their own TTL. From the repo root, after `npm --prefix frontend install`:

```bash
cd frontend && SOURCE=YOUR_TESTNET_IDENTITY node scripts/extend-live-ttl.mjs > /tmp/apsis-extend.sh
bash /tmp/apsis-extend.sh
```

The script only prints commands. Review them, then run the shell file. This spends testnet XLM fees only.

## 2. Build and deploy the new contract

```bash
cargo test
stellar contract build
stellar contract deploy \
  --wasm target/wasm32v1-none/release/apsis.wasm \
  --source YOUR_TESTNET_IDENTITY \
  --network testnet
```

Save the new contract ID. Deployed on 28 Dec 2026:
- **Active Contract (v2):** `CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF`
- **WASM Hash:** `ae22595546db190228731b4471ac158046767c0efbd538f46fa03bf2f5635f4e` (29,718 bytes)
- **Deploy Tx:** `e288e9c3f6d7edd2d814eef10f58d6e859bb995ff73f34ce9beeaba40b14d541`

The new contract checks expiry and oracle freshness in `resolve()`, bumps storage TTL, reserves funds for unpaid trader payouts, and can void a market for refunds if it cannot settle.

## 3. Point the Worker and frontend at both contracts

Keep `DEPLOYER_SECRET` as a Cloudflare Worker secret. Set the contract IDs in `frontend/wrangler.jsonc` under `"vars"` (setting them only in the Cloudflare dashboard gets overwritten on the next `wrangler deploy`):

- `APSIS_CONTRACT_ID` = `CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF`
- `APSIS_LEGACY_CONTRACT_ID` = `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`

For a local frontend build:

```bash
export VITE_APSIS_CONTRACT_ID=CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF
export VITE_APSIS_LEGACY_CONTRACT_ID=CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO
npm --prefix frontend run build
```

Then deploy the Worker with `wrangler deploy --config frontend/wrangler.jsonc`.

## 4. Seed the first new rounds

After the Worker is live with the new ID, wait for the five minute cron, or call the existing roll endpoint for `BTC-5M`, `ETH-5M`, `SOL-5M`, `XLM-5M`, and `BTC-15M`. The cron recreates a series if it has no live round, even when an older round is still waiting to settle.

The admin account must hold enough test USDC to post 5,000 USDC backing per new round.

## 5. Existing positions

- Open or unresolved markets on the old contract stay there.
- After expiry, the Worker settles them only when Coinbase, Kraken, or CoinGecko return at least two fresh prices.
- Traders claim on the old contract with the same Claim button. The UI stores the contract ID on each position.
- `FED-BPS` on the old contract has no honest free settlement feed. Do not settle it with a hardcoded 25. The old contract cannot refund. Leave it unresolved, or handle those positions off-app if any exist. Live reads on 28 Dec 2026 showed `FED-BPS` markets with zero positions.
- Long dated `XLM-USD` market 1 on the old contract has three unclaimed positions and ends on 3 Jan 2027. Extend its storage, then settle it after expiry with real XLM prices.

## 6. New contract refunds

If a new-contract market is still unresolved 30 minutes after expiry, anyone can call `void_market`. Traders then claim stake plus fee. The cron does this automatically.
