import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { SCALE, type CurveParams } from "./amm";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const APSIS_CONTRACT_ID =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APSIS_CONTRACT_ID ||
  "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";

export interface SorobanTradeResult {
  txHash: string;
  explorerUrl: string;
  positionId: string;
}

/**
 * Builds, simulates, signs, and submits a real `trade_sized` invocation
 * to the deployed Apsis Soroban contract on Stellar Testnet.
 */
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

  // Poll for confirmation (up to ~25s)
  let getResp = await server.getTransaction(sendResp.hash);
  let attempts = 0;
  while (getResp.status === rpc.Api.GetTransactionStatus.NOT_FOUND && attempts < 15) {
    await new Promise((r) => setTimeout(r, 1500));
    getResp = await server.getTransaction(sendResp.hash);
    attempts++;
  }

  if (getResp.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Soroban transaction failed on-chain (tx ${sendResp.hash})`);
  }

  return {
    txHash: sendResp.hash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendResp.hash}`,
    positionId: sendResp.hash.slice(0, 10),
  };
}
