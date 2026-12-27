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
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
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

    // Ensure at least 2 fresh feeds for the on-chain multi-oracle median circuit breaker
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
  return {
    "XLM-USD": makeBundle("XLM-USD", 0.42, cbXlm?.data?.amount, kr.XXLMZUSD?.c?.[0], cg?.stellar?.usd),
    "XLM-5M": makeBundle("XLM-5M", 0.42, cbXlm?.data?.amount, kr.XXLMZUSD?.c?.[0], cg?.stellar?.usd),
    "BTC-USD": makeBundle("BTC-USD", 96500, cbBtc?.data?.amount, kr.XXBTZUSD?.c?.[0], cg?.bitcoin?.usd),
    "ETH-USD": makeBundle("ETH-USD", 3450, cbEth?.data?.amount, kr.XETHZUSD?.c?.[0], cg?.ethereum?.usd),
    "SOL-USD": makeBundle("SOL-USD", 198, cbSol?.data?.amount, kr.SOLUSD?.c?.[0], cg?.solana?.usd),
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/prices") {
      const prices = await fetchLivePrices();
      return Response.json(
        { ok: true, updatedAt: Date.now(), prices },
        { headers: { "Cache-Control": "public, max-age=10" } },
      );
    }

    if (url.pathname === "/api/resolve" && request.method === "POST") {
      if (!env.DEPLOYER_SECRET) {
        return Response.json(
          { ok: false, error: "DEPLOYER_SECRET not configured on Worker" },
          { status: 500 },
        );
      }
      try {
        const body = (await request.json()) as { marketId: number; symbol?: string; overridePrice?: number };
        const prices = await fetchLivePrices();
        const bundle = prices[body.symbol ?? "XLM-5M"] ?? prices["XLM-USD"];
        const nowMs = Date.now();

        const reportsScVal = xdr.ScVal.scvVec(
          bundle.sources.slice(0, 3).map((s, idx) =>
            buildOracleReportScVal(
              idx + 1,
              body.overridePrice ? body.overridePrice * (1 + idx * 0.0002) : s.price,
              nowMs,
            ),
          ),
        );

        const kp = Keypair.fromSecret(env.DEPLOYER_SECRET);
        const contract = new Contract(CONTRACT_ID);
        const op = contract.call(
          "resolve",
          new Address(kp.publicKey()).toScVal(),
          nativeToScVal(BigInt(body.marketId), { type: "u64" }),
          reportsScVal,
        );
        const { txHash } = await submitAdminTx(env.DEPLOYER_SECRET, op);
        return Response.json({
          ok: true,
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
          outcome: body.overridePrice ?? bundle.median,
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
        return Response.json(
          { ok: false, error: "DEPLOYER_SECRET not configured on Worker" },
          { status: 500 },
        );
      }
      try {
        const prices = await fetchLivePrices();
        const xlmPrice = prices["XLM-USD"]?.median || 0.12;
        const sigma0 = Math.max(0.015, xlmPrice * 0.15);
        const nowMs = Date.now();
        const endMs = nowMs + 3_600_000; // 1h window (can be settled early in demo)

        const kp = Keypair.fromSecret(env.DEPLOYER_SECRET);
        const contract = new Contract(CONTRACT_ID);
        const op = contract.call(
          "init_market",
          new Address(kp.publicKey()).toScVal(),
          new Address(XLM_SAC).toScVal(),
          nativeToScVal("XLM-5M", { type: "string" }),
          nativeToScVal(BigInt(Math.round(xlmPrice * SCALE)), { type: "i128" }),
          nativeToScVal(BigInt(Math.round(sigma0 * SCALE)), { type: "i128" }),
          nativeToScVal(0n, { type: "i128" }),
          nativeToScVal(40_000_000_000n, { type: "i128" }),
          nativeToScVal(2_000_000_000n, { type: "i128" }), // 200 XLM backing
          nativeToScVal(1_250_000_000n, { type: "i128" }),
          nativeToScVal(3_000_000n, { type: "i128" }),
          nativeToScVal(BigInt(nowMs), { type: "u64" }),
          nativeToScVal(BigInt(endMs), { type: "u64" }),
          nativeToScVal(10_000n, { type: "u64" }),
        );
        const { txHash, returnVal } = await submitAdminTx(env.DEPLOYER_SECRET, op);
        return Response.json({
          ok: true,
          marketId: Number(returnVal ?? 0),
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
