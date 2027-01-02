# Apsis

**Trade the whole curve — including skew — not one strike.**

Apsis is a continuous Split-Normal price-distribution AMM on **Stellar testnet** (Protocol 30 / Soroban, Test USDC SAC only, unaudited hackathon software). Instead of splitting liquidity across fragmented binary `Yes / No` strike ladders, traders shape a continuous probability curve $(\mu, \sigma, \alpha)$ and pick any fixed USDC stake in a single atomic Soroban transaction.

[![Live App](https://img.shields.io/badge/Live_App-apsis--web-00D632?style=flat-square)](https://apsis-web.idahorjoel.workers.dev)
[![Stellar Testnet v2](https://img.shields.io/badge/Stellar-Testnet_v2-0A0A0C?style=flat-square)](https://lab.stellar.org/r/testnet/contract/CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF)
[![Soroban Protocol 30](https://img.shields.io/badge/Soroban-SDK_30.0.0-blue?style=flat-square)](contracts/apsis/src/lib.rs)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

> **Built during the hackathon:** Built from scratch for *Stellar Hacks: Full Orbit* (first commit **Dec 27, 2026**).  
> **Live on Stellar testnet:** Running continuously with **9,600+ v2 contract invocations** (**10,500+ combined with v1**) and **0 contract errors** across automated 5-minute and 15-minute rolling markets.

---

## Try It Live in 30 Seconds (Judges)

1. Open **[apsis-web.idahorjoel.workers.dev](https://apsis-web.idahorjoel.workers.dev)**.
2. Click **Connect Wallet** → **1-Click Burner** (or connect **Freighter** / **Varial**). New burners are real Stellar testnet accounts funded via Friendbot, and **+$1k USDC** mints/transfers Test USDC directly to your wallet.
3. Pick any live rolling USDC market: **`BTC-5M`**, **`ETH-5M`**, **`SOL-5M`**, **`XLM-5M`**, or **`BTC-15M`**.
4. **Shape your curve** (drag the peak center $\mu$, widen or tighten width $\sigma$, and tilt left/right skew $\alpha$) and choose any USDC stake independently — the payout preview shows your exact green win zone, peak payout, and strictly capped max loss in real time.
5. Click **Place Trade** to execute on Stellar testnet, then track live P&L, share trade cards, and **Claim USDC** (or **Claim refund** if a round is voided) from the **Dashboard**.

**Worked example.** Bitcoin is trading near `48,000`. You open `BTC-5M`, stake `25` Test USDC, and center a tight curve at `48,200`. Your worst-case loss is strictly capped at `25` USDC. Five minutes later, the keeper fetches live quotes from Coinbase, Kraken, and CoinGecko. If at least two feeds are fresh and agree within 3%, the contract settles at the median and you claim in USDC. If feeds are missing, Apsis never substitutes a hardcoded price—and if a market still cannot settle 30 minutes after expiry, anyone can call `void_market()` so traders reclaim their full stake plus fee.

---

## Why Apsis & Why Stellar?

### The Problem
On traditional prediction markets, expressing a view on a continuous price forces traders to split capital across illiquid binary strike buckets (`>$48k`, `>$49k`, `>$50k`). Traders pay spreads on every leg, cannot express asymmetric tail conviction cleanly, and LPs suffer heavy adverse selection near expiry.

### The Apsis Solution
- **Continuous Split-Normal Belief Market $(\mu, \sigma, \alpha)$:** Every market maintains a single on-chain skewed-Gaussian curve with center $\mu$, width $\sigma$, and skew $\alpha \in [-0.5, 0.5]$. A trader submits `(new_mu, new_sigma, new_skew, stake)` via `trade_sized`, repricing the entire distribution in one atomic Soroban call.
- **Independent Stake & Strictly Capped Loss:** `trade_sized` scales `pos.k` proportionally to the trader's chosen USDC stake so dragging the curve never changes dollar risk. An on-chain **64-point max-loss certificate** guarantees payout $\max(0, C + k \cdot (g(X) - f(X))) \ge 0$ everywhere—your loss can never exceed your stake.
- **pm-AMM Uniform-Loss Time Decay & Payout Reserves:** Pool liquidity scales down lazily via $k_t = k_0 \left(\frac{T-t}{T}\right)^{5/4}$ on every trade and settlement to curb near-expiry LP adverse selection, while `withdraw_released()` computes `reserved_for_traders()` so LP withdrawals can never drain unpaid trader payouts or refunds.
- **Honest Multi-Oracle Guards & Refund Path:** `resolve()` enforces expiry on-chain (`now >= end_ts_ms`), requires $\ge 2$ distinct fresh reports (`<= 5 min` old, `<= 60s` future skew), and trips a circuit breaker if venue spread exceeds `3%`. If a market remains unresolved 30 minutes past expiry, permissionless `void_market()` unlocks full stake + fee refunds. `FED-BPS` starts halted because no honest free live data source exists.
- **Why Stellar & Soroban Protocol 30:**
  - **Native USDC SAC Settlement:** Direct escrow and payouts via Stellar's native Asset Contract (`token::Client`) with zero token wrapping.
  - **~5-Second Finality & Sub-Cent Fees:** Makes rolling 5-minute and 15-minute continuous curve markets viable end-to-end.
  - **Compact `no_std` Rust WASM (`29,718` bytes):** Pure `i128` fixed-point (`1e9` scale) `exp`/`sqrt`, Split-Normal PDF, 64-point max-loss certificate, and automatic instance/persistent TTL extension compiled for `wasm32v1-none` on `soroban-sdk 30.0.0`.

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Frontend (React 19 + Vite 6 + Tailwind v4 on Cloudflare Workers)    │
│  • Interactive Split-Normal SVG curve trader (CurveTrader.tsx)       │
│  • Freighter / Varial + 1-click Friendbot Testnet Burner             │
│  • Landing market grid, per-market views, Dashboard & share cards    │
│  • Dual-contract client (active v2 trades + legacy v1 claims)        │
└─────────────────────────────────┬────────────────────────────────────┘
                                  │ /api/prices · /api/faucet · /api/resolve
┌─────────────────────────────────▼────────────────────────────────────┐
│  Cloudflare Worker & 2-Min Keeper Cron (frontend/worker.ts)          │
│  • Live real-only spot oracle relay: Coinbase, Kraken, CoinGecko     │
│  • */2 * * * * cron: settles/voids expired rounds BEFORE creating    │
│    new ones; fairly rotates missing series; stays inside free-plan   │
│    50-subrequest budget via batched v2 list_markets()                │
└─────────────────────────────────┬────────────────────────────────────┘
                                  │ Soroban JSON-RPC (Protocol 30)
┌─────────────────────────────────▼────────────────────────────────────┐
│  Stellar Testnet Soroban Contract v2 (soroban-sdk 30.0.0 · 29.7 KB)  │
│  Contract ID: CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF│
│  • init_market · trade_sized · resolve · void_market · claim         │
│  • withdraw_released · set_trading_halted · extend_ttl · list_markets│
│  • Native Test USDC SAC escrow & payouts (no wrapped tokens)         │
└──────────────────────────────────────────────────────────────────────┘
```

---

## On-Chain Contract Reference (`contracts/apsis`)

### Entry Points ([`contracts/apsis/src/lib.rs`](contracts/apsis/src/lib.rs))
- **`init_market`** — Initializes a Split-Normal market $(\mu_0, \sigma_0, \alpha_0, k_0, b, \gamma, \text{fee})$, escrows LP USDC backing, bumps instance & persistent TTL, and halts `FED-BPS` by default.
- **`trade_sized`** — Fixed-stake curve trade: accepts `(to_mu, to_sigma, to_skew, stake_stroops)`, applies pm-AMM time decay, verifies the 64-point max-loss certificate, escrows stake + fee, computes `max_payout` liability reserve, and mints a `Position`.
- **`resolve`** — Enforces `now >= end_ts_ms` and validates $\ge 2$ distinct, fresh oracle reports within the 3% deviation circuit breaker before writing the median settlement outcome.
- **`void_market`** — Permissionless refund trigger callable once a market is still unresolved 30 minutes (`REFUND_GRACE_MS`) after expiry.
- **`claim`** — Transfers $\max(0, C + k \cdot (g(X) - f(X)))$ in USDC after `resolve()`, or full `collateral + fee_paid` after `void_market()`.
- **`withdraw_released`** — Lets the LP withdraw released time-decay cash, fees, and yield while enforcing `vault_bal - amount >= reserved_for_traders`.
- **`set_trading_halted`** — Admin halt/resume guard for markets without reliable live feeds.
- **`extend_ttl` / `extend_instance_ttl`** — Explicitly extends instance, WASM code, market, and position persistent TTLs.
- **`accrue_yield`** — Records admin-deposited yield on vault backing (no fake/automatic yield).
- **`list_markets` / `get_market` / `get_position` / `get_market_count` / `contract_version`** — Compact batched keeper views (`list_markets` returns up to 20 `MarketSummary` records per single RPC call) and state queries.

### Modules
- [`state.rs`](contracts/apsis/src/state.rs) — `Market`, `Position`, `MarketSummary`, `OracleReport`, and `DataKey` storage definitions.
- [`math.rs`](contracts/apsis/src/math.rs) — `1e9`-scaled `i128` `fp_exp`, `fp_sqrt`, Split-Normal PDF, pm-AMM lazy time-decay (`decayed_k`), 64-point max-loss certificate (`verify_max_loss_certificate`), and conservative `max_position_payout`.
- [`oracle.rs`](contracts/apsis/src/oracle.rs) — Multi-oracle median, duplicate-source rejection, freshness (`<= 5 min`), future-skew (`<= 60s`), and 3% spread circuit breaker (`validate_and_median_oracle`).
- [`errors.rs`](contracts/apsis/src/errors.rs) — 26 typed `#[contracterror]` codes (`MarketNotExpired`, `OracleStale`, `OracleDeviationTooHigh`, `CertificateFailed`, `VaultInsolvent`, `MarketVoided`, `RefundNotReady`, `TradingHalted`, etc.).

---

## Stellar Testnet Deployment & Verified Checks

- **Live App:** [apsis-web.idahorjoel.workers.dev](https://apsis-web.idahorjoel.workers.dev)
- **Live Price API:** [apsis-web.idahorjoel.workers.dev/api/prices](https://apsis-web.idahorjoel.workers.dev/api/prices)
- **Active Contract (v2):** [`CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF`](https://lab.stellar.org/r/testnet/contract/CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF) ([Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF))
  - **Deploy Tx:** [`e288e9c3...4d541`](https://stellar.expert/explorer/testnet/tx/e288e9c3f6d7edd2d814eef10f58d6e859bb995ff73f34ce9beeaba40b14d541)
  - **Optimized WASM Hash:** `ae22595546db190228731b4471ac158046767c0efbd538f46fa03bf2f5635f4e` (`29,718` bytes)
  - **Live Activity:** `9,600+` on-chain invocations, `0` contract errors
- **Legacy Contract (v1 claims):** [`CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`](https://stellar.expert/explorer/testnet/contract/CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO) (`872` invocations; storage TTL extended ~30 days so existing positions—including `XLM-USD` market #1 ending 3 Jan 2027—remain claimable)
- **Test USDC SAC:** `CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM` (issuer `GAN6OUMT5O7APRBUNYE4TG3QNQHBXGWT36X6NRBUQH4ZL6ZXVJOXMOEL`)
- **Keeper Cron:** `*/2 * * * *` on Cloudflare Workers ([`frontend/wrangler.jsonc`](frontend/wrangler.jsonc))

| Verification Suite | Scope | Result |
|---|---|---|
| `cargo test` ([`contracts/apsis/src/test.rs`](contracts/apsis/src/test.rs)) | Full lifecycle, solvency, early-resolve rejection, stale/spread oracle guards, `void_market` refunds, TTL bumps, `FED-BPS` halt, LP payout-reserve guard | **11 / 11 passed** |
| `npm --prefix math test` ([`math/test/fuzz.ts`](math/test/fuzz.ts)) | Brute-force max-loss & payout-cap solvency fuzz across **100,000** curve pairs (**1,000,000** outcomes) | **0 violations** |
| `npm --prefix frontend test` ([`frontend/test/`](frontend/test)) | Keeper settle-before-create priority, starvation-free series rotation, refund grace voiding, real-price-only oracle bundles, `FED-BPS` refusal | **12 / 12 passed** |

---

## Repository Structure

```text
├── contracts/apsis/         # Soroban Protocol 30 Rust contract (soroban-sdk 30.0.0)
│   └── src/                 # lib.rs, math.rs, oracle.rs, state.rs, errors.rs, test.rs
├── frontend/                # React 19 + Vite 6 + Tailwind v4 app & Cloudflare Worker
│   ├── worker.ts            # /api/prices, /api/faucet, /api/resolve, /api/void, */2 cron
│   ├── wrangler.jsonc       # Cloudflare Workers config, cron trigger & dual-contract vars
│   ├── scripts/             # extend-live-ttl.mjs (Soroban storage TTL helper)
│   ├── src/
│   │   ├── app/             # Routing, dual-contract market sync & trade orchestration
│   │   ├── components/      # CurveTrader, LandingView, DashboardView, ShareCardModal, WalletModal
│   │   ├── context/         # WalletContext (Freighter, Varial, Friendbot Burner)
│   │   ├── lib/             # Client-side Split-Normal math (amm.ts) & Soroban SDK (stellar.ts)
│   │   └── worker/          # Keeper planner (planner.ts), live prices (prices.ts), series config
│   └── test/                # planner.test.ts & prices.test.ts
├── math/                    # Reference Split-Normal math & 100k-pair solvency fuzz harness
├── docs/                    # DEPLOY.md (contract/Worker deploy & TTL steps) & DORAHACKS.md
└── AGENTS.md                # Quick verification checklist for judges & evaluators
```

---

## Local Development & Verification

Requires Rust + Stellar CLI `30.x` (for contract builds) and **Node 22+**.

```bash
# 1. Run Soroban contract unit tests (11 passed)
cargo test

# 2. Build optimized Protocol 30 WASM (target/wasm32v1-none/release/apsis.wasm)
stellar contract build

# 3. Run 100,000-pair solvency fuzz suite (0 violations)
npm --prefix math install && npm --prefix math test

# 4. Run Worker planner/oracle tests (12 passed) and frontend production build
npm --prefix frontend install && npm --prefix frontend test && npm --prefix frontend run build

# 5. Run frontend dev server (http://localhost:5173)
npm --prefix frontend run dev
```

Local `/api/*` routes (prices, faucet, settlement) require running the Worker with `wrangler dev` inside `frontend/`. See [docs/DEPLOY.md](docs/DEPLOY.md) for deployment and TTL maintenance steps.

---

## Credits & Prior Art

- **Paradigm**, *Distribution Markets* (Dave White, Dec 2024) and *pm-AMM* (Moallemi & Robinson, Nov 2024).
- **Predict / `sparkfun-labs/pm-amm`** (MIT) — fixed-point & lazy time-accrual pattern reference.
- **`aniemerg/distribution-markets`** (MIT) — continuous distribution payout structure reference.
- **[Xigma](https://github.com/iJ03l/xigma)** — earlier Gaussian-only Solana prototype by the same author. Apsis extends that foundation natively on **Stellar Soroban Protocol 30** with:
  1. **Asymmetric Split-Normal skew** ($\alpha \in [-0.5, 0.5]$) on-chain instead of symmetric Gaussians only.
  2. **Native Stellar Asset Contract (SAC) USDC** escrow and settlement without wrapped tokens.
  3. **On-chain oracle freshness, expiry, duplicate-source, and 3% spread guards** plus permissionless **`void_market()` refunds** after a 30-minute grace window.
  4. **Explicit Soroban storage TTL management** and **LP payout-reserve protection** (`reserved_for_traders`).

---

## What's Next & Known Limits

### Post-Hackathon Roadmap
- Third-party smart contract security audit before handling real value.
- On-chain oracle integration (e.g., Reflector or sub-minute Stellar price feeds) to remove the keeper price-submission trust assumption.
- Mainnet launch with real Stellar USDC SAC and permissionless multi-LP liquidity pools.

### Known Limits
- **Testnet only / unaudited** — uses Test USDC SAC only, not a mainnet product, and does not pay a guaranteed yield.
- **Keeper-submitted prices:** The contract enforces expiry, freshness, source count ($\ge 2$), duplicate rejection, and a 3% spread circuit breaker on-chain, but the Worker keeper still submits the signed CEX quotes rather than reading Reflector directly. Reflector's public feed updates about every five minutes, which is coarse for 5-minute rounds; Apsis therefore uses live Coinbase, Kraken, and CoinGecko spot quotes and refuses to settle when fewer than two fresh feeds respond.
- **No automatic Blend or T-bill yield:** `accrue_yield()` only records yield when the admin actually deposits tokens.
- **`FED-BPS` paused:** Trading is halted because no honest free live Fed rate feed exists.
- **Cloudflare Free Plan limits:** The keeper runs on `*/2 * * * *`, settles/voids expired rounds before creating new ones, and caps RPC subrequests per tick (`<= 48`).

---

## License

This project is licensed under the [MIT License](LICENSE).
