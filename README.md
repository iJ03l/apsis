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
- **Collateral Token (Native XLM SAC):** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

| Action | Stellar Expert Testnet Explorer |
|---|---|
| Upload WASM | [`6eaf0c93...cfa0f`](https://stellar.expert/explorer/testnet/tx/6eaf0c932c833e0a82bff7a0c74452ae6e7aaf36b587bfc24262ba938f2cfa0f) |
| Deploy Contract | [`c942f51b...efe83`](https://stellar.expert/explorer/testnet/tx/c942f51bcecbaf7b7d96ab97487673a20d8e4256b4630612e30f54c809fefe83) |
| `init_market` #1 (`XLM-USD`, 500 XLM backing) | [`2391ce32...2b106`](https://stellar.expert/explorer/testnet/tx/2391ce3251a87e3291aa201ec7d310dfbd28891667f55298e5323ae2fac2b106) |
| `init_market` #2 (`BTC-USD`, 500 XLM backing) | [`9138a703...6f852`](https://stellar.expert/explorer/testnet/tx/9138a703f8c8c3091e1593974b613c38301ebf86b0800ba177ab4e7e8586f852) |
| `init_market` #3 (`SOL-USD`, 500 XLM backing) | [`d35188bf...bf6a6`](https://stellar.expert/explorer/testnet/tx/d35188bf9de90e4e06c8e677ca577b1a3adf4d5a569663e033d4266f362bf6a6) |
| `init_market` #4 (`ETH-USD`, 500 XLM backing) | [`1dfb4a68...521da`](https://stellar.expert/explorer/testnet/tx/1dfb4a68aacc71972513f0fd7843668a98e6d778c6f605794c8b0b82740521da) |
| `init_market` #5 (`FED-BPS`, 500 XLM backing) | [`102223e2...4b9b6b`](https://stellar.expert/explorer/testnet/tx/102223e22bdafe25c578c6d8e560407402713efdacfec2a65ff95770904b9b6b) |
| `init_market` #6 (`XLM-5M` Fast Round, 300 XLM backing) | [`887ed005...3d8b26`](https://stellar.expert/explorer/testnet/tx/887ed00567858c22429f519710dc6f4904ef71ce573047f7b1cf257e7b3d8b26) |
| `trade_sized` (Market #1, 10 XLM + 0.3% fee, 64-pt cert) | [`d954bdb5...13df86`](https://stellar.expert/explorer/testnet/tx/d954bdb5826d9c608629d8f6f8e5acca9d410e4efd84b952b188eb024013df86) |

---

## Why Apsis (2026 Stellar Innovations)

- **Split-Normal Asymmetric Belief Curves:** Extends continuous distribution AMMs with closed-form asymmetric skew $\alpha \in [-0.5, 0.5]$ ($\sigma_L = \sigma(1-\alpha)$, $\sigma_R = \sigma(1+\alpha)$) while keeping normalization constant $1/(\sqrt{2\pi}\sigma)$ invariant.
- **On-Chain 64-Point Max-Loss Certificate:** Verifies $M h^2 / 8$ curvature slack in `no_std` fixed-point `i128` (`1e9` scale) so every trade has strictly capped max loss and `vault >= total_collateral` is guaranteed.
- **pm-AMM Millisecond Time Decay (Protocol 30):** Liquidity scales lazily as $k_t = k_0 \left(\frac{T-t}{T}\right)^{5/4}$, releasing decayed LP backing and cutting adverse selection near expiry.
- **Yield-Bearing Vault Backing:** Tracks `accrue_yield` for idle LP backing (e.g., Blend / DeFindex / tokenized T-bill yield) on top of trading fees.
- **Multi-Oracle Guard (`oracle.rs`):** Enforces median aggregation across multiple feeds (Reflector / Pyth / RedStone) with a 5-minute staleness check and 3% max-deviation circuit breaker.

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
