import {
  Account,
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
  "CBGSDEUF4XC56Q2NUKK3MQITNDKIB4BRKLAE7NXYOMWEWGETHAZM63UF";

export const APSIS_LEGACY_CONTRACT_ID =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APSIS_LEGACY_CONTRACT_ID ||
  "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";

export const USDC_ISSUER = "GAN6OUMT5O7APRBUNYE4TG3QNQHBXGWT36X6NRBUQH4ZL6ZXVJOXMOEL";
export const USDC_SAC = "CAA2VTYN2ZM6VTRXI34KKZRCJQNAITNXGA4ID2T6HRDAZMVJZ7A36JNM";

const SIM_SOURCE_ACCOUNT = "GBC4U7P5ISRZXCR5KXVPL5XFYT5QK7MFLFYDSKM2ZLSQ24ETH3XVIX5U";

export interface OnChainMarket {
  id: number;
  contractId: string;
  symbol: string;
  token: string;
  mu: number;
  sigma: number;
  skew: number;
  k0: number;
  k: number;
  bUsdc: number;
  totalCollateralUsdc: number;
  accruedFeesUsdc: number;
  releasedCashUsdc: number;
  yieldAccruedUsdc: number;
  positionCount: number;
  startTsMs: number;
  endTsMs: number;
  antiSnipeMs: number;
  resolved: boolean;
  outcome: number;
  voided: boolean;
  tradingHalted: boolean;
}

export interface SorobanTradeResult {
  txHash: string;
  explorerUrl: string;
  positionId: number;
}

export interface SorobanClaimResult {
  txHash: string;
  explorerUrl: string;
  payoutUsdc: number;
}

async function simulateRead(
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
  contractId = APSIS_CONTRACT_ID,
): Promise<any> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const account = new Account(SIM_SOURCE_ACCOUNT, "0");
  const contract = new Contract(contractId);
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

export async function fetchMarketCountOnChain(contractId = APSIS_CONTRACT_ID): Promise<number> {
  const val = await simulateRead("get_market_count", [], contractId);
  return Number(val ?? 0);
}

export async function fetchMarketOnChain(
  marketId: number,
  contractId = APSIS_CONTRACT_ID,
): Promise<OnChainMarket> {
  const m = await simulateRead(
    "get_market",
    [nativeToScVal(BigInt(marketId), { type: "u64" })],
    contractId,
  );
  return {
    id: Number(m.id),
    contractId,
    symbol: String(m.symbol),
    token: String(m.token),
    mu: Number(m.mu) / SCALE,
    sigma: Number(m.sigma) / SCALE,
    skew: Number(m.skew) / SCALE,
    k0: Number(m.k0) / SCALE,
    k: Number(m.k) / SCALE,
    bUsdc: Number(m.b) / 10_000_000,
    totalCollateralUsdc: Number(m.total_collateral) / 10_000_000,
    accruedFeesUsdc: Number(m.accrued_fees) / 10_000_000,
    releasedCashUsdc: Number(m.released_cash) / 10_000_000,
    yieldAccruedUsdc: Number(m.yield_accrued) / 10_000_000,
    positionCount: Number(m.position_count),
    startTsMs: Number(m.start_ts_ms),
    endTsMs: Number(m.end_ts_ms),
    antiSnipeMs: Number(m.anti_snipe_ms),
    resolved: Boolean(m.resolved),
    outcome: Number(m.outcome) / SCALE,
    voided: Boolean(m.voided),
    tradingHalted: Boolean(m.trading_halted),
  };
}

export interface OnChainPosition {
  id: number;
  marketId: number;
  trader: string;
  fromMu: number;
  fromSigma: number;
  fromSkew: number;
  toMu: number;
  toSigma: number;
  toSkew: number;
  k: number;
  collateralUsdc: number;
  claimed: boolean;
}

export async function fetchPositionOnChain(
  marketId: number,
  positionId: number,
  contractId = APSIS_CONTRACT_ID,
): Promise<OnChainPosition> {
  const p = await simulateRead(
    "get_position",
    [
      nativeToScVal(BigInt(marketId), { type: "u64" }),
      nativeToScVal(BigInt(positionId), { type: "u64" }),
    ],
    contractId,
  );
  return {
    id: Number(p.id),
    marketId: Number(p.market_id),
    trader: String(p.trader),
    fromMu: Number(p.from_mu) / SCALE,
    fromSigma: Number(p.from_sigma) / SCALE,
    fromSkew: Number(p.from_skew) / SCALE,
    toMu: Number(p.to_mu) / SCALE,
    toSigma: Number(p.to_sigma) / SCALE,
    toSkew: Number(p.to_skew) / SCALE,
    k: Number(p.k) / SCALE,
    collateralUsdc: Number(p.collateral) / 10_000_000,
    claimed: Boolean(p.claimed),
  };
}

async function fetchMarketsForContract(
  contractId: string,
  extraMarketIds: number[] = [],
): Promise<OnChainMarket[]> {
  const count = await fetchMarketCountOnChain(contractId);
  const isLegacy = contractId === APSIS_LEGACY_CONTRACT_ID && contractId !== APSIS_CONTRACT_ID;
  const start = Math.max(1, count - (isLegacy ? 5 : 14));
  const idSet = new Set<number>();
  for (let id = start; id <= count; id++) idSet.add(id);
  if (isLegacy) {
    if (count >= 1) idSet.add(1);
    if (count >= 14) idSet.add(14);
  }
  for (const id of extraMarketIds) {
    if (id >= 1 && id <= count) idSet.add(id);
  }
  const ids = Array.from(idSet);
  const results = await Promise.allSettled(ids.map((id) => fetchMarketOnChain(id, contractId)));
  return results
    .filter((r): r is PromiseFulfilledResult<OnChainMarket> => r.status === "fulfilled")
    .map((r) => r.value)
    .filter((m) => m.token === USDC_SAC || extraMarketIds.includes(m.id));
}

export async function fetchAllUsdcMarketsOnChain(
  extraMarketIds: number[] = [],
): Promise<OnChainMarket[]> {
  const active = await fetchMarketsForContract(APSIS_CONTRACT_ID, extraMarketIds).catch(() => []);
  if (APSIS_LEGACY_CONTRACT_ID === APSIS_CONTRACT_ID) return active;
  const legacy = await fetchMarketsForContract(APSIS_LEGACY_CONTRACT_ID, extraMarketIds).catch(
    () => [],
  );
  return [...active, ...legacy];
}

async function signAndSendPrepared(params: {
  publicKey: string;
  secretKey?: string | null;
  signExternal?: (xdr: string) => Promise<string>;
  operation: ReturnType<Contract["call"]>;
}): Promise<{ txHash: string; returnVal?: any }> {
  const server = new rpc.Server(TESTNET_RPC_URL);
  const account = await server.getAccount(params.publicKey);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(params.operation)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  let signedTx = prepared;

  if (params.secretKey) {
    prepared.sign(Keypair.fromSecret(params.secretKey));
  } else if (params.signExternal) {
    const signedXdr = await params.signExternal(prepared.toXDR());
    signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as typeof prepared;
  } else {
    throw new Error("No wallet signer available");
  }

  const sendResp = await server.sendTransaction(signedTx);
  if (sendResp.status === "ERROR") {
    throw new Error(
      `Soroban sendTransaction failed: ${JSON.stringify(sendResp.errorResult ?? sendResp)}`,
    );
  }

  let getResp = await server.getTransaction(sendResp.hash);
  for (let i = 0; i < 18 && getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    getResp = await server.getTransaction(sendResp.hash);
  }

  if (getResp.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Transaction failed on-chain (${sendResp.hash})`);
  }

  let returnVal: any;
  if (getResp.status === rpc.Api.GetTransactionStatus.SUCCESS && getResp.returnValue) {
    returnVal = scValToNative(getResp.returnValue);
  }

  return { txHash: sendResp.hash, returnVal };
}

export async function submitTradeSizedOnTestnet(params: {
  publicKey: string;
  secretKey?: string | null;
  signExternal?: (xdr: string) => Promise<string>;
  marketId: number;
  to: CurveParams;
  stakeUsdc: number;
  contractId?: string;
}): Promise<SorobanTradeResult> {
  const contract = new Contract(params.contractId || APSIS_CONTRACT_ID);
  const op = contract.call(
    "trade_sized",
    new Address(params.publicKey).toScVal(),
    nativeToScVal(BigInt(params.marketId), { type: "u64" }),
    nativeToScVal(BigInt(Math.round(params.to.mu * SCALE)), { type: "i128" }),
    nativeToScVal(BigInt(Math.round(params.to.sigma * SCALE)), { type: "i128" }),
    nativeToScVal(BigInt(Math.round(params.to.skew * SCALE)), { type: "i128" }),
    nativeToScVal(BigInt(Math.round(params.stakeUsdc * 10_000_000)), { type: "i128" }),
  );

  const { txHash, returnVal } = await signAndSendPrepared({
    publicKey: params.publicKey,
    secretKey: params.secretKey,
    signExternal: params.signExternal,
    operation: op,
  });

  return {
    txHash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    positionId: Number(returnVal ?? 1),
  };
}

export async function submitClaimOnTestnet(params: {
  publicKey: string;
  secretKey?: string | null;
  signExternal?: (xdr: string) => Promise<string>;
  marketId: number;
  positionId: number;
  contractId?: string;
}): Promise<SorobanClaimResult> {
  const contract = new Contract(params.contractId || APSIS_CONTRACT_ID);
  const op = contract.call(
    "claim",
    new Address(params.publicKey).toScVal(),
    nativeToScVal(BigInt(params.marketId), { type: "u64" }),
    nativeToScVal(BigInt(params.positionId), { type: "u64" }),
  );

  const { txHash, returnVal } = await signAndSendPrepared({
    publicKey: params.publicKey,
    secretKey: params.secretKey,
    signExternal: params.signExternal,
    operation: op,
  });

  return {
    txHash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    payoutUsdc: Number(returnVal ?? 0) / 10_000_000,
  };
}
