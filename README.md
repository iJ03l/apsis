# Apsis

**Trade the whole curve, not one strike — on Stellar.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-apsis--web-22d3ee?style=flat-square)](https://apsis-web.idahorjoel.workers.dev)
[![Stellar Testnet](https://img.shields.io/badge/Stellar-Testnet_Protocol_30-7c3aed?style=flat-square)](https://lab.stellar.org/r/testnet/contract/CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

> **Live App:** [https://apsis-web.idahorjoel.workers.dev](https://apsis-web.idahorjoel.workers.dev)

Apsis is a continuous **Split-Normal (skewed Gaussian) distribution prediction market AMM** deployed live on **Stellar Testnet (Soroban Protocol 30)**. Instead of splitting conviction across fragmented binary `Yes / No` strike ladders, traders drag a continuous probability curve $(\mu, \sigma, \text{skew})$ and choose any fixed XLM stake independently in a single atomic Soroban transaction.

---

## Live Stellar Testnet Deployment (Protocol 30)

- **Contract ID:** [`CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`](https://lab.stellar.org/r/testnet/contract/CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO)
- **WASM Hash (24,465 bytes optimized):** `0d9c1d56d10184c0a0b92d87809e7240c48c9893ffdd66e3e9edf4134108b607`
- **Testnet USDC SAC:** [`CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM`](https://lab.stellar.org/r/testnet/contract/CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM) (Issuer: `GAN6OUMT5O7APRBUNYE4TG3QNQHBXGWT36X6NRBUQH4ZL6ZXVJOXMOEL`)
- **Auto-Settlement Cron:** `*/5 * * * *` Cloudflare Worker (`frontend/worker.ts`) resolves expired 5m/15m USDC rounds via 3-oracle median (Coinbase + Kraken + CoinGecko) and rolls fresh rounds.

| Action | Stellar Expert Testnet Explorer |
|---|---|
| Upload WASM | [`6eaf0c93...cfa0f`](https://stellar.expert/explorer/testnet/tx/6eaf0c932c833e0a82bff7a0c74452ae6e7aaf36b587bfc24262ba938f2cfa0f) |
| Deploy Apsis Contract | [`c942f51b...efe83`](https://stellar.expert/explorer/testnet/tx/c942f51bcecbaf7b7d96ab97487673a20d8e4256b4630612e30f54c809fefe83) |
| Deploy Testnet USDC SAC | [`4192bae8...125982`](https://stellar.expert/explorer/testnet/tx/4192bae8936427af3ab2e7cc78278c706e731505d03c398b6be042479b125982) |
| `init_market` #9 (`BTC-5M`, 5,000 USDC backing) | [`3a7db7c0...549d6c`](https://stellar.expert/explorer/testnet/tx/3a7db7c0ca18bba644a893295ad7c8d0818ac565f1fb60bf861a1d664a549d6c) |
| `init_market` #10 (`SOL-5M`, 5,000 USDC backing) | [`ff036e78...7ce11d`](https://stellar.expert/explorer/testnet/tx/ff036e78dd2955a3cce161d44e6a11aae211d4b428bc0060de0927094f7ce11d) |
| `init_market` #11 (`XLM-5M`, 5,000 USDC backing) | [`b44ab5d7...a6ddf`](https://stellar.expert/explorer/testnet/tx/b44ab5d7062fea15f2acc28eca08d8df062e7c63778374ab395d40579eaa6ddf) |
| `init_market` #12 (`ETH-5M`, 5,000 USDC backing) | [`9929739a...6ed1b1`](https://stellar.expert/explorer/testnet/tx/9929739a7ce8d81ecf3b154d3b817ff66edbf565ad4258d7513b40423e6ed1b1) |
| `init_market` #13 (`BTC-15M`, 5,000 USDC backing) | [`31eb670c...92882e`](https://stellar.expert/explorer/testnet/tx/31eb670cb69bc76c9ebebb6006688ba983434960e35f75c0f75966682292882e) |
| `init_market` #14 (`FED-BPS`, 5,000 USDC backing) | [`e73fb738...bc2b3`](https://stellar.expert/explorer/testnet/tx/e73fb7385f5d65f4ce63ca07b3df181ec66970e0e9eda398293f80eb1b8bc2b3) |
| Verified `trade_sized` (64-pt certificate on-chain) | [`d954bdb5...13df86`](https://stellar.expert/explorer/testnet/tx/d954bdb5826d9c608629d8f6f8e5acca9d410e4efd84b952b188eb024013df86) |

---

## Why Apsis (2026 Stellar Innovations)

- **Split-Normal Asymmetric Belief Curves:** Extends continuous distribution AMMs with closed-form asymmetric skew $\alpha \in [-0.5, 0.5]$ ($\sigma_L = \sigma(1-\alpha)$, $\sigma_R = \sigma(1+\alpha)$) while keeping normalization constant $1/(\sqrt{2\pi}\sigma)$ invariant.
- **On-Chain 64-Point Max-Loss Certificate:** Verifies $M h^2 / 8$ curvature slack in `no_std` fixed-point `i128` (`1e9` scale) so every trade has strictly capped max loss and `vault >= total_collateral` is guaranteed.
- **pm-AMM Millisecond Time Decay (Protocol 30):** Liquidity scales lazily as $k_t = k_0 \left(\frac{T-t}{T}\right)^{5/4}$, releasing decayed LP backing and cutting adverse selection near expiry.
- **Yield-Bearing Vault Backing:** Tracks `accrue_yield` for idle LP backing (e.g., Blend / DeFindex / tokenized T-bill yield) on top of trading fees.
- **Multi-Oracle Guard (`oracle.rs`):** Enforces median aggregation across multiple feeds (Reflector / Pyth / RedStone) with a 5-minute staleness check and 3% max-deviation circuit breaker.

## Why Stellar (Protocol 30)

- **Native Stellar Asset Contract (SAC) USDC:** Traders settle directly in native Stellar `USDC` without ERC-20 `approve()` double-transaction friction or wrapped-token fragmentation, and Freighter/Varial + 1-click Burners hold standard Stellar assets natively.
- **Fast, Sub-Cent Execution for 5-Minute Rolling Markets:** Executing `no_std` fixed-point `exp`/`ln`/`sqrt` and verifying a 64-point on-chain max-loss certificate on every 5-minute round (`BTC-5M`, `SOL-5M`, `XLM-5M`, `ETH-5M`) is economically viable thanks to Stellar's ~5s finality and sub-cent Soroban fees.
- **Built for Stellar's $5B+ RWA & Yield Ecosystem:** Unlike idle stablecoin prediction pools on other chains, Apsis's vault accounting (`accrue_yield` + `withdraw_released`) is designed to plug idle LP backing directly into Stellar's tokenized T-bills and Blend/DeFindex vaults so LPs earn base yield on top of trading fees.
- **Protocol 30 ("Bell") Ready:** Built against `soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, and `@stellar/stellar-sdk 17.4.0` (`TransactionMetaV4` XDR) with deterministic 24.4 KB optimized `wasm32v1-none` bytecode.

---

## Verification & Fuzz Tests

- **Soroban Rust Unit + `proptest` Fuzz Suite (`cargo test`):** 5 passed, 0 failed (fixed-point math accuracy, pm-AMM decay, full lifecycle & vault solvency, oracle deviation circuit breaker, 300-case `proptest` certificate fuzz).
- **100,000-Pair Brute-Force Fuzz Suite (`npm --prefix math test`):** `100,000 curve pairs (1,000,000 outcomes): 0 solvency violations.`

---

## Repository Structure

```text
├── Cargo.toml                 # Rust workspace
├── contracts/apsis/           # Soroban Rust SDK 30.0.0 smart contract
│   ├── src/lib.rs             # init_market, trade_sized, accrue_yield, resolve, claim, withdraw_released
│   ├── src/math.rs            # no_std fixed-point exp/ln/sqrt, Split-Normal PDF, 64-pt certificate
│   ├── src/oracle.rs          # Multi-oracle median + staleness & deviation circuit breaker
│   ├── src/state.rs           # Market, Position, OracleReport, DataKey
│   └── src/test.rs            # Unit, lifecycle, oracle circuit-breaker, & proptest fuzz tests
├── math/                      # TypeScript reference math & 100,000-pair brute-force fuzz harness
└── frontend/                  # Vite 6 + React 19 + Tailwind v4 + @stellar/stellar-sdk (Cloudflare Workers)
```

---

## How to Run

### 1. Test & Build the Soroban Smart Contract
```bash
cargo test
stellar contract build
```

### 2. Run the 100,000-Pair Math & Solvency Fuzz Suite
```bash
npm --prefix math install
npm --prefix math test
```

### 3. Run the Web App Locally (Connected to Live Testnet Contract)
```bash
cd frontend && npm install && npm run dev
```
*(Requires Node 22+)*

Open `http://localhost:5173` (or the live deployment at **[apsis-web.idahorjoel.workers.dev](https://apsis-web.idahorjoel.workers.dev)**), click **1-Click Testnet Burner** (auto-funded via Stellar Friendbot with 10,000 Testnet XLM), drag the curve, and click **Place Curve Trade** to submit a real `trade_sized` transaction to Stellar Testnet.

---

## Known Limits & Honesty Note
- **Testnet Only (Unaudited):** Deployed on Stellar Testnet using Native XLM SAC.
- **Oracle Feeds in UI:** Live oracle median badges in the UI are currently illustrative reference quotes; on-chain `resolve()` enforces the multi-oracle median + 5-min staleness + 3% deviation circuit breaker.

## License
MIT
