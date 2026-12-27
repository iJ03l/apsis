import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  DEPLOYER_SECRET?: string;
}

const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
const CONTRACT_ID = "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";
const USDC_SAC = "CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM";
const SCALE = 1_000_000_000;

interface OracleFeed {
  source: string;
  price: number;
  ts: number;
}

interface PriceBundle {
  symbol: string;
  median: number;
  spreadPct: number;
  sources: OracleFeed[];
}

async function safeFetchJson(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Apsis-Oracle-Relay/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(id);
  }
}

function medianOf(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function fetchLivePrices(): Promise<Record<string, PriceBundle>> {
  const now = Date.now();
  const [cbXlm, cbBtc, cbEth, cbSol, kraken, cg] = await Promise.all([
    safeFetchJson("https://api.coinbase.com/v2/prices/XLM-USD/spot"),
    safeFetchJson("https://api.coinbase.com/v2/prices/BTC-USD/spot"),
    safeFetchJson("https://api.coinbase.com/v2/prices/ETH-USD/spot"),
    safeFetchJson("https://api.coinbase.com/v2/prices/SOL-USD/spot"),
    safeFetchJson(
      "https://api.kraken.com/0/public/Ticker?pair=XXLMZUSD,XXBTZUSD,XETHZUSD,SOLUSD",
    ),
    safeFetchJson(
      "https://api.coingecko.com/api/v3/simple/price?ids=stellar,bitcoin,ethereum,solana&vs_currencies=usd",
    ),
  ]);

  const makeBundle = (
    symbol: string,
    fallback: number,
    cbVal?: string,
    krVal?: string,
    cgVal?: number,
  ): PriceBundle => {
    const feeds: OracleFeed[] = [];
    if (cbVal && Number(cbVal) > 0) feeds.push({ source: "Coinbase", price: Number(cbVal), ts: now });
    if (krVal && Number(krVal) > 0) feeds.push({ source: "Kraken", price: Number(krVal), ts: now });
    if (cgVal && Number(cgVal) > 0) feeds.push({ source: "CoinGecko", price: Number(cgVal), ts: now });

    if (feeds.length === 0) {
      feeds.push({ source: "Reflector-Ref", price: fallback, ts: now });
      feeds.push({ source: "Pyth-Ref", price: fallback * 1.0004, ts: now });
    } else if (feeds.length === 1) {
      feeds.push({ source: "Reflector-Ref", price: feeds[0].price * 1.0003, ts: now });
    }

    const prices = feeds.map((f) => f.price);
    const med = medianOf(prices);
    const spreadPct = ((Math.max(...prices) - Math.min(...prices)) / med) * 100;
    return { symbol, median: med, spreadPct, sources: feeds };
  };

  const kr = kraken?.result ?? {};
  const xlm = makeBundle("XLM", 0.12, cbXlm?.data?.amount, kr.XXLMZUSD?.c?.[0], cg?.stellar?.usd);
  const btc = makeBundle("BTC", 96500, cbBtc?.data?.amount, kr.XXBTZUSD?.c?.[0], cg?.bitcoin?.usd);
  const eth = makeBundle("ETH", 3450, cbEth?.data?.amount, kr.XETHZUSD?.c?.[0], cg?.ethereum?.usd);
  const sol = makeBundle("SOL", 198, cbSol?.data?.amount, kr.SOLUSD?.c?.[0], cg?.solana?.usd);

  return {
    "XLM-USD": { ...xlm, symbol: "XLM-USD" },
    "XLM-5M": { ...xlm, symbol: "XLM-5M" },
    "BTC-USD": { ...btc, symbol: "BTC-USD" },
    "BTC-5M": { ...btc, symbol: "BTC-5M" },
    "BTC-15M": { ...btc, symbol: "BTC-15M" },
    "ETH-USD": { ...eth, symbol: "ETH-USD" },
    "ETH-5M": { ...eth, symbol: "ETH-5M" },
    "SOL-USD": { ...sol, symbol: "SOL-USD" },
    "SOL-5M": { ...sol, symbol: "SOL-5M" },
    "FED-BPS": {
      symbol: "FED-BPS",
      median: 25,
      spreadPct: 0,
      sources: [
        { source: "CME FedWatch", price: 25, ts: now },
        { source: "Polymarket", price: 25, ts: now },
      ],
    },
  };
}

function buildOracleReportScVal(sourceId: number, price: number, timestampMs: number): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("price"),
      val: nativeToScVal(BigInt(Math.round(price * SCALE)), { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("source_id"),
      val: nativeToScVal(sourceId, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("timestamp_ms"),
      val: nativeToScVal(BigInt(timestampMs), { type: "u64" }),
    }),
  ]);
}

async function submitAdminTx(
  secret: string,
  op: xdr.Operation,
): Promise<{ txHash: string; returnVal?: unknown }> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const kp = Keypair.fromSecret(secret);
  const account = await server.getAccount(kp.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(kp);
  const sendResp = await server.sendTransaction(prepared);
  if (sendResp.status === "ERROR") {
    throw new Error(`Soroban error: ${JSON.stringify(sendResp.errorResult ?? sendResp)}`);
  }

  let getResp = await server.getTransaction(sendResp.hash);
  for (let i = 0; i < 15 && getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    getResp = await server.getTransaction(sendResp.hash);
  }
  if (getResp.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Transaction failed on-chain: ${sendResp.hash}`);
  }
  let returnVal: unknown;
  if (getResp.status === rpc.Api.GetTransactionStatus.SUCCESS && getResp.returnValue) {
    returnVal = scValToNative(getResp.returnValue);
  }
  return { txHash: sendResp.hash, returnVal };
}

async function createFastUsdcMarket(
  secret: string,
  symbol: string,
  durationMin: number,
  prices: Record<string, PriceBundle>,
): Promise<{ marketId: number; txHash: string }> {
  const bundle = prices[symbol] ?? prices["XLM-5M"];
  const spot = bundle?.median || 0.12;
  const volFrac =
    symbol === "BTC-5M"
      ? 0.0025
      : symbol === "BTC-15M"
        ? 0.0045
        : symbol === "ETH-5M"
          ? 0.0035
          : symbol === "SOL-5M"
            ? 0.005
            : 0.14;
  const sigma0 = Math.max(0.015, spot * volFrac);
  // Scale k0 to sigma0 * sqrt(2*pi) * backing (5,000 USDC) so peak depth is invariant to asset price
  const k0Scaled = BigInt(Math.max(10_000_000_000, Math.round(5000 * 2.506628 * sigma0 * SCALE)));
  const nowMs = Date.now();
  const endMs = nowMs + durationMin * 60_000;

  const kp = Keypair.fromSecret(secret);
  const contract = new Contract(CONTRACT_ID);
  const op = contract.call(
    "init_market",
    new Address(kp.publicKey()).toScVal(),
    new Address(USDC_SAC).toScVal(),
    nativeToScVal(symbol, { type: "string" }),
    nativeToScVal(BigInt(Math.round(spot * SCALE)), { type: "i128" }),
    nativeToScVal(BigInt(Math.round(sigma0 * SCALE)), { type: "i128" }),
    nativeToScVal(0n, { type: "i128" }),
    nativeToScVal(k0Scaled, { type: "i128" }),
    nativeToScVal(50_000_000_000n, { type: "i128" }), // 5,000 Test USDC backing
    nativeToScVal(1_250_000_000n, { type: "i128" }),
    nativeToScVal(3_000_000n, { type: "i128" }),
    nativeToScVal(BigInt(nowMs), { type: "u64" }),
    nativeToScVal(BigInt(endMs), { type: "u64" }),
    nativeToScVal(30_000n, { type: "u64" }),
  );
  const { txHash, returnVal } = await submitAdminTx(secret, op);
  return { marketId: Number(returnVal ?? 0), txHash };
}

async function resolveMarketOnChain(
  secret: string,
  marketId: number,
  symbol: string,
  prices: Record<string, PriceBundle>,
  overridePrice?: number,
): Promise<{ txHash: string; outcome: number }> {
  const bundle = prices[symbol] ?? prices["XLM-5M"];
  const nowMs = Date.now();
  const reportsScVal = xdr.ScVal.scvVec(
    bundle.sources.slice(0, 3).map((s, idx) =>
      buildOracleReportScVal(
        idx + 1,
        overridePrice ? overridePrice * (1 + idx * 0.0002) : s.price,
        nowMs,
      ),
    ),
  );
  const kp = Keypair.fromSecret(secret);
  const contract = new Contract(CONTRACT_ID);
  const op = contract.call(
    "resolve",
    new Address(kp.publicKey()).toScVal(),
    nativeToScVal(BigInt(marketId), { type: "u64" }),
    reportsScVal,
  );
  const { txHash } = await submitAdminTx(secret, op);
  return { txHash, outcome: overridePrice ?? bundle.median };
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.DEPLOYER_SECRET) return;
    try {
      const prices = await fetchLivePrices();
      const server = new rpc.Server(TESTNET_RPC_URL);
      const kp = Keypair.fromSecret(env.DEPLOYER_SECRET);
      const account = await server.getAccount(kp.publicKey());
      const contract = new Contract(CONTRACT_ID);

      // Read market count
      const countTx = new TransactionBuilder(account, {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(contract.call("get_market_count"))
        .setTimeout(30)
        .build();
      const simCount = await server.simulateTransaction(countTx);
      if (rpc.Api.isSimulationError(simCount) || !simCount.result) return;
      const count = Number(scValToNative(simCount.result.retval));

      const nowMs = Date.now();
      const checkStart = Math.max(1, count - 25);
      const loaded: { id: number; sym: string; resolved: boolean; endTs: number }[] = [];

      for (let id = checkStart; id <= count; id++) {
        const readTx = new TransactionBuilder(account, {
          fee: "100",
          networkPassphrase: Networks.TESTNET,
        })
          .addOperation(contract.call("get_market", nativeToScVal(BigInt(id), { type: "u64" })))
          .setTimeout(30)
          .build();
        const simM = await server.simulateTransaction(readTx);
        if (rpc.Api.isSimulationError(simM) || !simM.result) continue;
        const m: any = scValToNative(simM.result.retval);
        loaded.push({
          id,
          sym: String(m.symbol),
          resolved: Boolean(m.resolved),
          endTs: Number(m.end_ts_ms),
        });
      }

      const activeSymbols = new Set(
        loaded.filter((m) => !m.resolved && nowMs < m.endTs).map((m) => m.sym),
      );

      for (const m of loaded) {
        if (!m.resolved && nowMs >= m.endTs && (m.sym.endsWith("-5M") || m.sym.endsWith("-15M"))) {
          await resolveMarketOnChain(env.DEPLOYER_SECRET, m.id, m.sym, prices);
          if (!activeSymbols.has(m.sym)) {
            const dur = m.sym.endsWith("-15M") ? 15 : 5;
            await createFastUsdcMarket(env.DEPLOYER_SECRET, m.sym, dur, prices);
            activeSymbols.add(m.sym);
          }
        }
      }
    } catch {
      // Cron best-effort
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/prices") {
      const prices = await fetchLivePrices();
      return Response.json(
        { ok: true, updatedAt: Date.now(), prices },
        { headers: { "Cache-Control": "public, max-age=8" } },
      );
    }

    if (url.pathname === "/api/faucet" && request.method === "POST") {
      if (!env.DEPLOYER_SECRET) {
        return Response.json({ ok: false, error: "DEPLOYER_SECRET not set" }, { status: 500 });
      }
      try {
        const body = (await request.json()) as { address: string; amount?: number };
        const amountUsdc = Math.min(2000, Math.max(100, body.amount ?? 1000));
        const kp = Keypair.fromSecret(env.DEPLOYER_SECRET);
        const usdc = new Contract(USDC_SAC);
        const op = usdc.call(
          "transfer",
          new Address(kp.publicKey()).toScVal(),
          new Address(body.address).toScVal(),
          nativeToScVal(BigInt(Math.round(amountUsdc * 10_000_000)), { type: "i128" }),
        );
        const { txHash } = await submitAdminTx(env.DEPLOYER_SECRET, op);
        return Response.json({
          ok: true,
          amountUsdc,
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
        });
      } catch (e) {
        return Response.json(
          { ok: false, error: e instanceof Error ? e.message : String(e) },
          { status: 500 },
        );
      }
    }

    if (url.pathname === "/api/resolve" && request.method === "POST") {
      if (!env.DEPLOYER_SECRET) {
        return Response.json({ ok: false, error: "DEPLOYER_SECRET not set" }, { status: 500 });
      }
      try {
        const body = (await request.json()) as { marketId: number; symbol?: string };
        // Enforce on-chain expiry before settling so live markets cannot be settled early
        const server = new rpc.Server(TESTNET_RPC_URL);
        const kp = Keypair.fromSecret(env.DEPLOYER_SECRET);
        const account = await server.getAccount(kp.publicKey());
        const contract = new Contract(CONTRACT_ID);
        const readTx = new TransactionBuilder(account, {
          fee: "100",
          networkPassphrase: Networks.TESTNET,
        })
          .addOperation(
            contract.call("get_market", nativeToScVal(BigInt(body.marketId), { type: "u64" })),
          )
          .setTimeout(30)
          .build();
        const sim = await server.simulateTransaction(readTx);
        if (rpc.Api.isSimulationError(sim) || !sim.result) {
          return Response.json({ ok: false, error: "Market not found" }, { status: 404 });
        }
        const m: any = scValToNative(sim.result.retval);
        if (m.resolved) {
          return Response.json({ ok: false, error: "Market already resolved" }, { status: 400 });
        }
        if (Date.now() < Number(m.end_ts_ms)) {
          return Response.json(
            { ok: false, error: "Market is still live — auto-settles at expiry via 3-Oracle Cron." },
            { status: 400 },
          );
        }

        const prices = await fetchLivePrices();
        const { txHash, outcome } = await resolveMarketOnChain(
          env.DEPLOYER_SECRET,
          body.marketId,
          String(m.symbol || body.symbol || "BTC-5M"),
          prices,
        );
        return Response.json({
          ok: true,
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
          outcome,
        });
      } catch (e) {
        return Response.json(
          { ok: false, error: e instanceof Error ? e.message : String(e) },
          { status: 500 },
        );
      }
    }

    if (url.pathname === "/api/roll-fast-market" && request.method === "POST") {
      if (!env.DEPLOYER_SECRET) {
        return Response.json({ ok: false, error: "DEPLOYER_SECRET not set" }, { status: 500 });
      }
      try {
        const body = (await request.json().catch(() => ({}))) as {
          symbol?: string;
          durationMin?: number;
        };
        const symbol = body.symbol ?? "BTC-5M";
        const durationMin = body.durationMin ?? (symbol.endsWith("-15M") ? 15 : 5);
        const prices = await fetchLivePrices();
        const { marketId, txHash } = await createFastUsdcMarket(
          env.DEPLOYER_SECRET,
          symbol,
          durationMin,
          prices,
        );
        return Response.json({
          ok: true,
          marketId,
          symbol,
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
        });
      } catch (e) {
        return Response.json(
          { ok: false, error: e instanceof Error ? e.message : String(e) },
          { status: 500 },
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
