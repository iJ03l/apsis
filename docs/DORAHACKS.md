# DoraHacks replacement description

Copy the text below into the Stellar Hacks: Full Orbit entry if you want the public description to match the code.

---

Apsis is a testnet price-distribution prediction market on Stellar for traders who want to forecast where a price will settle, not just whether it goes up or down.

You pick a short market such as BTC-5M, drag a curve toward the price you expect, and stake test USDC. Your worst loss is the stake. If the settlement price lands near your curve, you can make more than the stake. If it lands far away, you lose the stake and nothing more.

Example: Bitcoin is near 48,000. You stake 25 USDC on BTC-5M and center your curve at 48,200 with a tight range. Five minutes later the Worker reads live Coinbase, Kraken, and CoinGecko prices. If at least two of those prices are fresh, the market settles at the median. You then claim in USDC. If the feeds are missing, the market does not settle on made-up numbers. If it still cannot settle after 30 minutes, you can reclaim your stake and fee.

Apsis runs on Stellar testnet with a Soroban contract and a Cloudflare Worker cron. Rolling crypto markets reopen on their own. The Fed funds market is paused because there is no free live data source for it.

Live app: https://apsis-web.idahorjoel.workers.dev
Active contract (v2): CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF
Legacy contract (existing claims): CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO

This is unaudited testnet software. It is not a mainnet product and it does not pay a guaranteed yield.
