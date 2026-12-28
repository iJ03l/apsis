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
import { durationForSymbol, planKeeperActions, type KeeperAction, type KeeperMarket } from "./src/worker/planner";
import {
  bundleForSymbol,
  fetchLivePrices,
  type PriceBundle,
} from "./src/worker/prices";
import { FREE_PLAN_SUBREQUEST_BUDGET, isFedSymbol } from "./src/worker/series";

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  DEPLOYER_SECRET?: string;
  APSIS_CONTRACT_ID?: string;
  APSIS_LEGACY_CONTRACT_ID?: string;
}

const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_CONTRACT_ID = "CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF";
const DEFAULT_LEGACY_CONTRACT_ID = "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";
const USDC_SAC = "CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM";
const SCALE = 1_000_000_000;
const SIM_SOURCE = "GBC4U7P5ISRZXCR5KXVPL5XFYT5QK7MFLFYDSKM2ZLSQ24ETH3XVIX5U";

class SubrequestBudget {
  used = 0;
  constructor(private readonly limit = FREE_PLAN_SUBREQUEST_BUDGET) {}
  take(n = 1): boolean {
    if (this.used + n > this.limit) return false;
    this.used += n;
    return true;
  }
}

function activeContractId(env: Env): string {
  return env.APSIS_CONTRACT_ID || DEFAULT_CONTRACT_ID;
}

function legacyContractId(env: Env): string {
  return env.APSIS_LEGACY_CONTRACT_ID || DEFAULT_LEGACY_CONTRACT_ID;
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

async function simulateRead(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  budget: SubrequestBudget,
): Promise<unknown | null> {
  if (!budget.take(2)) return null;
  const server = new rpc.Server(TESTNET_RPC_URL);
  const account = await server.getAccount(SIM_SOURCE);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) return null;
  return scValToNative(sim.result.retval);
}

async function submitAdminTx(
  secret: string,
  op: xdr.Operation,
  budget: SubrequestBudget,
): Promise<{ txHash: string; returnVal?: unknown }> {
  if (!budget.take(4)) {
    throw new Error("Cloudflare subrequest budget exhausted");
  }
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
  for (let i = 0; i < 8 && getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    if (!budget.take(1)) break;
    await new Promise((r) => setTimeout(r, 1200));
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

async function contractVersion(contractId: string, budget: SubrequestBudget): Promise<number> {
  const val = await simulateRead(contractId, "contract_version", [], budget);
  return typeof val === "number" || typeof val === "bigint" ? Number(val) : 1;
}

async function loadMarkets(
  contractId: string,
  version: number,
  budget: SubrequestBudget,
): Promise<KeeperMarket[]> {
  const countVal = await simulateRead(contractId, "get_market_count", [], budget);
  const count = Number(countVal ?? 0);
  if (!count) return [];

  const loaded: KeeperMarket[] = [];
  const seen = new Set<number>();

  const pushMarket = (raw: any) => {
    const id = Number(raw.id);
    if (!id || seen.has(id)) return;
    seen.add(id);
    loaded.push({
      id,
      symbol: String(raw.symbol),
      resolved: Boolean(raw.resolved),
      voided: Boolean(raw.voided),
      endTs: Number(raw.end_ts_ms),
    });
  };

  if (version >= 2) {
    const start = Math.max(1, count - 19);
    const summaries = (await simulateRead(
      contractId,
      "list_markets",
      [
        nativeToScVal(BigInt(start), { type: "u64" }),
        nativeToScVal(20, { type: "u32" }),
      ],
      budget,
    )) as any[] | null;
    if (Array.isArray(summaries)) {
      for (const row of summaries) {
        const id = Number(row.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        loaded.push({
          id,
          symbol: String(row.symbol),
          resolved: Boolean(row.resolved),
          voided: Boolean(row.voided),
          endTs: Number(row.end_ts_ms),
        });
      }
    }
  }

  const ids: number[] = [];
  for (let id = 1; id <= Math.min(8, count); id++) ids.push(id);
  if (count >= 14) ids.push(14);
  const lookbackStart = Math.max(1, count - 15);
  for (let id = lookbackStart; id <= count; id++) ids.push(id);

  for (const id of ids) {
    if (seen.has(id)) continue;
    const raw = await simulateRead(
      contractId,
      "get_market",
      [nativeToScVal(BigInt(id), { type: "u64" })],
      budget,
    );
    if (raw) pushMarket(raw);
  }

  return loaded;
}

async function createFastUsdcMarket(
  secret: string,
  contractId: string,
  symbol: string,
  durationMin: number,
  prices: Record<string, PriceBundle>,
  budget: SubrequestBudget,
): Promise<{ marketId: number; txHash: string }> {
  const bundle = bundleForSymbol(prices, symbol);
  if (!bundle?.median || bundle.sources.length < 1) {
    throw new Error(`No real spot price available to open ${symbol}`);
  }
  const spot = bundle.median;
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
  const k0Scaled = BigInt(Math.max(10_000_000_000, Math.round(5000 * 2.506628 * sigma0 * SCALE)));
  const nowMs = Date.now();
  const endMs = nowMs + durationMin * 60_000;

  const kp = Keypair.fromSecret(secret);
  const contract = new Contract(contractId);
  const op = contract.call(
    "init_market",
    new Address(kp.publicKey()).toScVal(),
    new Address(USDC_SAC).toScVal(),
    nativeToScVal(symbol, { type: "string" }),
    nativeToScVal(BigInt(Math.round(spot * SCALE)), { type: "i128" }),
    nativeToScVal(BigInt(Math.round(sigma0 * SCALE)), { type: "i128" }),
    nativeToScVal(0n, { type: "i128" }),
    nativeToScVal(k0Scaled, { type: "i128" }),
    nativeToScVal(50_000_000_000n, { type: "i128" }),
    nativeToScVal(1_250_000_000n, { type: "i128" }),
    nativeToScVal(3_000_000n, { type: "i128" }),
    nativeToScVal(BigInt(nowMs), { type: "u64" }),
    nativeToScVal(BigInt(endMs), { type: "u64" }),
    nativeToScVal(30_000n, { type: "u64" }),
  );
  const { txHash, returnVal } = await submitAdminTx(secret, op, budget);
  return { marketId: Number(returnVal ?? 0), txHash };
}

async function resolveMarketOnChain(
  secret: string,
  contractId: string,
  marketId: number,
  symbol: string,
  prices: Record<string, PriceBundle>,
  budget: SubrequestBudget,
): Promise<{ txHash: string; outcome: number }> {
  if (isFedSymbol(symbol)) {
    throw new Error("FED-BPS has no free live settlement feed");
  }
  const bundle = bundleForSymbol(prices, symbol);
  if (!bundle?.settleable || bundle.median === null) {
    throw new Error(`Need two fresh real prices to settle ${symbol}`);
  }
  const nowMs = Date.now();
  const reportsScVal = xdr.ScVal.scvVec(
    bundle.sources.slice(0, 3).map((s, idx) =>
      buildOracleReportScVal(idx + 1, s.price, s.ts || nowMs),
    ),
  );
  const kp = Keypair.fromSecret(secret);
  const contract = new Contract(contractId);
  const op = contract.call(
    "resolve",
    new Address(kp.publicKey()).toScVal(),
    nativeToScVal(BigInt(marketId), { type: "u64" }),
    reportsScVal,
  );
  const { txHash } = await submitAdminTx(secret, op, budget);
  return { txHash, outcome: bundle.median };
}

async function voidMarketOnChain(
  secret: string,
  contractId: string,
  marketId: number,
  budget: SubrequestBudget,
): Promise<string> {
  const contract = new Contract(contractId);
  const op = contract.call("void_market", nativeToScVal(BigInt(marketId), { type: "u64" }));
  const { txHash } = await submitAdminTx(secret, op, budget);
  return txHash;
}

async function extendMarketTtl(
  secret: string,
  contractId: string,
  marketId: number,
  budget: SubrequestBudget,
): Promise<string> {
  const contract = new Contract(contractId);
  const op = contract.call("extend_ttl", nativeToScVal(BigInt(marketId), { type: "u64" }));
  const { txHash } = await submitAdminTx(secret, op, budget);
  return txHash;
}

async function runContractKeeper(
  env: Env,
  contractId: string,
  prices: Record<string, PriceBundle>,
  budget: SubrequestBudget,
  allowCreate: boolean,
): Promise<void> {
  if (!env.DEPLOYER_SECRET) return;
  const version = await contractVersion(contractId, budget);
  const markets = await loadMarkets(contractId, version, budget);
  const actions = planKeeperActions({
    nowMs: Date.now(),
    markets,
    prices,
    supportsRefunds: version >= 2,
    supportsTtl: version >= 2,
    maxActions: 5,
  }).filter((action) => allowCreate || action.type !== "create");

  for (const action of actions) {
    try {
      await executeAction(env.DEPLOYER_SECRET, contractId, action, prices, budget);
    } catch {
      // Isolate keeper failures so one market cannot block the rest of the series.
    }
  }
}

async function executeAction(
  secret: string,
  contractId: string,
  action: KeeperAction,
  prices: Record<string, PriceBundle>,
  budget: SubrequestBudget,
): Promise<void> {
  if (action.type === "create") {
    await createFastUsdcMarket(
      secret,
      contractId,
      action.symbol,
      action.durationMin,
      prices,
      budget,
    );
    return;
  }
  if (action.type === "resolve") {
    await resolveMarketOnChain(secret, contractId, action.marketId, action.symbol, prices, budget);
    return;
  }
  if (action.type === "void") {
    await voidMarketOnChain(secret, contractId, action.marketId, budget);
    return;
  }
  await extendMarketTtl(secret, contractId, action.marketId, budget);
}

async function findMarketContract(
  env: Env,
  marketId: number,
  budget: SubrequestBudget,
): Promise<{ contractId: string; market: any; version: number } | null> {
  const ids = Array.from(new Set([activeContractId(env), legacyContractId(env)]));
  for (const contractId of ids) {
    const version = await contractVersion(contractId, budget);
    const market = await simulateRead(
      contractId,
      "get_market",
      [nativeToScVal(BigInt(marketId), { type: "u64" })],
      budget,
    );
    if (market) return { contractId, market, version };
  }
  return null;
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.DEPLOYER_SECRET) return;
    const budget = new SubrequestBudget();
    try {
      if (!budget.take(6)) return;
      const prices = await fetchLivePrices();
      const active = activeContractId(env);
      const legacy = legacyContractId(env);
      await runContractKeeper(env, active, prices, budget, true);
      if (legacy !== active) {
        await runContractKeeper(env, legacy, prices, budget, false);
      }
    } catch {
      // Cron best-effort. The next five-minute tick retries remaining work.
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const budget = new SubrequestBudget();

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
        const { txHash } = await submitAdminTx(env.DEPLOYER_SECRET, op, budget);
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
        const body = (await request.json()) as {
          marketId: number;
          symbol?: string;
          contractId?: string;
        };
        const found = body.contractId
          ? await (async () => {
              const version = await contractVersion(body.contractId!, budget);
              const market = await simulateRead(
                body.contractId!,
                "get_market",
                [nativeToScVal(BigInt(body.marketId), { type: "u64" })],
                budget,
              );
              return market ? { contractId: body.contractId!, market, version } : null;
            })()
          : await findMarketContract(env, body.marketId, budget);
        if (!found) {
          return Response.json({ ok: false, error: "Market not found" }, { status: 404 });
        }
        const m = found.market;
        if (m.resolved) {
          return Response.json({ ok: false, error: "Market already resolved" }, { status: 400 });
        }
        if (m.voided) {
          return Response.json({ ok: false, error: "Market was voided for refunds" }, { status: 400 });
        }
        if (Date.now() < Number(m.end_ts_ms)) {
          return Response.json(
            { ok: false, error: "Market is still live. It settles after expiry." },
            { status: 400 },
          );
        }
        const symbol = String(m.symbol || body.symbol || "");
        if (isFedSymbol(symbol)) {
          return Response.json(
            {
              ok: false,
              error:
                "FED-BPS has no free live data source. After the refund window, traders can reclaim stake on the new contract.",
            },
            { status: 400 },
          );
        }

        const prices = await fetchLivePrices();
        const bundle = bundleForSymbol(prices, symbol);
        if (!bundle?.settleable) {
          return Response.json(
            { ok: false, error: "Not enough fresh real prices to settle. Retry later." },
            { status: 503 },
          );
        }
        const { txHash, outcome } = await resolveMarketOnChain(
          env.DEPLOYER_SECRET,
          found.contractId,
          body.marketId,
          symbol,
          prices,
          budget,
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

    if (url.pathname === "/api/void" && request.method === "POST") {
      if (!env.DEPLOYER_SECRET) {
        return Response.json({ ok: false, error: "DEPLOYER_SECRET not set" }, { status: 500 });
      }
      try {
        const body = (await request.json()) as { marketId: number };
        const found = await findMarketContract(env, body.marketId, budget);
        if (!found) {
          return Response.json({ ok: false, error: "Market not found" }, { status: 404 });
        }
        if (found.version < 2) {
          return Response.json(
            {
              ok: false,
              error: "Refunds require the new contract. Existing markets stay on the current contract.",
            },
            { status: 400 },
          );
        }
        const txHash = await voidMarketOnChain(
          env.DEPLOYER_SECRET,
          found.contractId,
          body.marketId,
          budget,
        );
        return Response.json({
          ok: true,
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
        if (isFedSymbol(symbol)) {
          return Response.json(
            { ok: false, error: "FED-BPS trading is disabled until a real free data source exists." },
            { status: 400 },
          );
        }
        const durationMin = body.durationMin ?? durationForSymbol(symbol);
        const prices = await fetchLivePrices();
        const { marketId, txHash } = await createFastUsdcMarket(
          env.DEPLOYER_SECRET,
          activeContractId(env),
          symbol,
          durationMin,
          prices,
          budget,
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
