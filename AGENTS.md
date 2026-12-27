# AGENTS.md — Apsis Verification & Run Guide

Quick verification guide for judges and automated evaluators testing **Apsis** (*Stellar Hacks: Full Orbit*).

## Live Deployment (Zero-Setup)
- **Live App:** https://apsis-web.idahorjoel.workers.dev
- **Live 3-Oracle Price API:** https://apsis-web.idahorjoel.workers.dev/api/prices
- **Soroban Contract (Stellar Testnet Protocol 30):** `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`
- **Testnet USDC SAC:** `CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM`

## One-Command Local Verification

### 1. Run Soroban Rust Unit, Lifecycle & `proptest` Fuzz Tests
```bash
cargo test
```
Expected: `5 passed; 0 failed` (`test_fixed_point_math_accuracy`, `test_decayed_k_pm_amm`, `test_oracle_deviation_circuit_breaker`, `fuzz_max_loss_certificate_never_negative`, `test_full_market_lifecycle_and_solvency`).

### 2. Build Optimized Protocol 30 WASM
```bash
stellar contract build
```
Expected: `target/wasm32v1-none/release/apsis.wasm` (24,465 bytes optimized, 9 exported functions).

### 3. Run 100,000-Pair Brute-Force Solvency Fuzz Suite
```bash
npm --prefix math install && npm --prefix math test
```
Expected: `[Apsis Math Fuzz] Tested 100,000 curve pairs (1,000,000 outcomes): 0 solvency violations.`

### 4. Start the Web App Locally (Node 22+)
```bash
npm --prefix frontend install && npm --prefix frontend run dev
```
Open `http://localhost:5173`, click **Connect Wallet → 1-Click Testnet Burner** (auto-funded with XLM gas via Friendbot + `$1,000 Test USDC`), select any 5m/15m market, shape the curve, and click **Place Trade** to execute a live Soroban Testnet transaction.

## Environment Variables
- `VITE_APSIS_CONTRACT_ID` (optional, defaults to `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`)
- `DEPLOYER_SECRET` (Cloudflare Worker secret only; required only if self-hosting `/api/faucet`, `/api/resolve`, and the `*/5 * * * *` Cron auto-settlement worker)
