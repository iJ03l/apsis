# AGENTS.md: Apsis verification guide

Quick verification guide for judges and automated evaluators testing **Apsis** (*Stellar Hacks: Full Orbit*).

## Live deployment
- **Live App:** https://apsis-web.idahorjoel.workers.dev
- **Price API:** https://apsis-web.idahorjoel.workers.dev/api/prices
- **Current Soroban contract (Stellar testnet):** `CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO`
- **Testnet USDC SAC:** `CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM`

The live Worker and contract stay on the current deployment until Joel deploys this branch. Existing positions remain claimable on the current contract.

## Local verification

### 1. Contract tests
```bash
cargo test
```
Expected: 11 passed, including expiry, stale oracle, refund, TTL, Fed halt, and withdrawal reserve tests.

### 2. Optimized Protocol 30 WASM
```bash
stellar contract build
```

### 3. Math fuzz
```bash
npm --prefix math install && npm --prefix math test
```
Expected: `100,000 curve pairs (1,000,000 outcomes): 0 solvency violations.`

### 4. Worker tests and frontend build
```bash
npm --prefix frontend install
npm --prefix frontend test
npm --prefix frontend run build
```

### 5. Web app
```bash
npm --prefix frontend run dev
```
Open `http://localhost:5173`. Connect a testnet wallet, pick a live 5m or 15m market, and place a real testnet trade.

## Environment variables
- `VITE_APSIS_CONTRACT_ID` defaults to the current contract until Joel deploys the new one
- `VITE_APSIS_LEGACY_CONTRACT_ID` keeps claims working on the current contract
- `APSIS_CONTRACT_ID` and `APSIS_LEGACY_CONTRACT_ID` are Worker vars
- `DEPLOYER_SECRET` is a Cloudflare Worker secret for faucet, settlement, and cron

See `docs/DEPLOY.md` for the exact deploy and TTL steps.
