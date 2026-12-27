import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { SCALE, type CurveParams } from "./amm";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const APSIS_CONTRACT_ID =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APSIS_CONTRACT_ID ||
  "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";

// Public read-only simulation account (deployer address on testnet)
const SIM_SOURCE_ACCOUNT = "GBC4U7P5ISRZXCR5KXVPL5XFYT5QK7MFLFYDSKM2ZLSQ24ETH3XVIX5U";

export interface OnChainMarket {
  id: number;
  symbol: string;
  mu: number;
  sigma: number;
  skew: number;
  k0: number;
  k: number;
  bXlm: number;
  totalCollateralXlm: number;
  accruedFeesXlm: number;
  releasedCashXlm: number;
  yieldAccruedXlm: number;
  positionCount: number;
  startTsMs: number;
  endTsMs: number;
  resolved: boolean;
  outcome: number;
}

export interface SorobanTradeResult {
  txHash: string;
  explorerUrl: string;
  positionId: number;
}

export interface SorobanClaimResult {
  txHash: string;
  explorerUrl: string;
  payoutXlm: number;
}

async function simulateRead(method: string, args: ReturnType<typeof nativeToScVal>[]): Promise<any> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const account = await server.getAccount(SIM_SOURCE_ACCOUNT);
  const contract = new Contract(APSIS_CONTRACT_ID);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) {
    throw new Error(`Simulation failed for ${method}`);
  }
  return scValToNative(sim.result.retval);
}

export async function fetchMarketCountOnChain(): Promise<number> {
  const val = await simulateRead("get_market_count", []);
  return Number(val ?? 0);
}

export async function fetchMarketOnChain(marketId: number): Promise<OnChainMarket> {
  const m = await simulateRead("get_market", [nativeToScVal(BigInt(marketId), { type: "u64" })]);
  return {
    id: Number(m.id),
    symbol: String(m.symbol),
    mu: Number(m.mu) / SCALE,
    sigma: Number(m.sigma) / SCALE,
    skew: Number(m.skew) / SCALE,
    k0: Number(m.k0) / SCALE,
    k: Number(m.k) / SCALE,
    bXlm: Number(m.b) / 10_000_000,
    totalCollateralXlm: Number(m.total_collateral) / 10_000_000,
    accruedFeesXlm: Number(m.accrued_fees) / 10_000_000,
    releasedCashXlm: Number(m.released_cash) / 10_000_000,
    yieldAccruedXlm: Number(m.yield_accrued) / 10_000_000,
    positionCount: Number(m.position_count),
    startTsMs: Number(m.start_ts_ms),
    endTsMs: Number(m.end_ts_ms),
    resolved: Boolean(m.resolved),
    outcome: Number(m.outcome) / SCALE,
  };
}

export async function fetchAllOnChainMarkets(): Promise<OnChainMarket[]> {
  const count = await fetchMarketCountOnChain();
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  const results = await Promise.allSettled(ids.map((id) => fetchMarketOnChain(id)));
  return results
    .filter((r): r is PromiseFulfilledResult<OnChainMarket> => r.status === "fulfilled")
    .map((r) => r.value);
}

export async function submitTradeSizedOnTestnet(params: {
  secretKey: string;
  marketId: number;
  to: CurveParams;
  stakeXlm: number;
}): Promise<SorobanTradeResult> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const keypair = Keypair.fromSecret(params.secretKey);
  const account = await server.getAccount(keypair.publicKey());

  const contract = new Contract(APSIS_CONTRACT_ID);

  const newMu = BigInt(Math.round(params.to.mu * SCALE));
  const newSigma = BigInt(Math.round(params.to.sigma * SCALE));
  const newSkew = BigInt(Math.round(params.to.skew * SCALE));
  const stakeStroops = BigInt(Math.round(params.stakeXlm * 10_000_000));

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "trade_sized",
        new Address(keypair.publicKey()).toScVal(),
        nativeToScVal(BigInt(params.marketId), { type: "u64" }),
        nativeToScVal(newMu, { type: "i128" }),
        nativeToScVal(newSigma, { type: "i128" }),
        nativeToScVal(newSkew, { type: "i128" }),
        nativeToScVal(stakeStroops, { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);

  const sendResp = await server.sendTransaction(prepared);
  if (sendResp.status === "ERROR") {
    throw new Error(
      `Soroban sendTransaction failed: ${JSON.stringify(sendResp.errorResult ?? sendResp)}`,
    );
  }

  let getResp = await server.getTransaction(sendResp.hash);
  let attempts = 0;
  while (getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND && attempts < 18) {
    await new Promise((r) => setTimeout(r, 1500));
    getResp = await server.getTransaction(sendResp.hash);
    attempts++;
  }

  if (getResp.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Soroban transaction failed on-chain (tx ${sendResp.hash})`);
  }

  let positionId = 1;
  if (getResp.status === rpc.Api.GetTransactionStatus.SUCCESS && getResp.returnValue) {
    positionId = Number(scValToNative(getResp.returnValue));
  }

  return {
    txHash: sendResp.hash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendResp.hash}`,
    positionId,
  };
}

export async function submitClaimOnTestnet(params: {
  secretKey: string;
  marketId: number;
  positionId: number;
}): Promise<SorobanClaimResult> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const keypair = Keypair.fromSecret(params.secretKey);
  const account = await server.getAccount(keypair.publicKey());

  const contract = new Contract(APSIS_CONTRACT_ID);

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "claim",
        new Address(keypair.publicKey()).toScVal(),
        nativeToScVal(BigInt(params.marketId), { type: "u64" }),
        nativeToScVal(BigInt(params.positionId), { type: "u64" }),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);

  const sendResp = await server.sendTransaction(prepared);
  if (sendResp.status === "ERROR") {
    throw new Error(
      `Claim sendTransaction failed: ${JSON.stringify(sendResp.errorResult ?? sendResp)}`,
    );
  }

  let getResp = await server.getTransaction(sendResp.hash);
  let attempts = 0;
  while (getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND && attempts < 18) {
    await new Promise((r) => setTimeout(r, 1500));
    getResp = await server.getTransaction(sendResp.hash);
    attempts++;
  }

  if (getResp.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Claim failed on-chain (tx ${sendResp.hash})`);
  }

  let payoutXlm = 0;
  if (getResp.status === rpc.Api.GetTransactionStatus.SUCCESS && getResp.returnValue) {
    payoutXlm = Number(scValToNative(getResp.returnValue)) / 10_000_000;
  }

  return {
    txHash: sendResp.hash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendResp.hash}`,
    payoutXlm,
  };
}
