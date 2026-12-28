#!/usr/bin/env node
/**
 * Print stellar CLI commands that extend TTL for the currently deployed
 * Apsis contract, its Wasm code, and every market and position entry.
 *
 * This script does not submit transactions. Joel runs the printed commands.
 *
 * Usage:
 *   node scripts/extend-live-ttl.mjs
 *   CONTRACT_ID=C... SOURCE=joel-testnet LEDGERS=535679 node scripts/extend-live-ttl.mjs
 */
import {
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const RPC = process.env.RPC_URL || "https://soroban-testnet.stellar.org";
const CONTRACT_ID =
  process.env.CONTRACT_ID || "CBL5NZ4PADS6YRNTAJV732SUCSGKWVSJR66GMYTWWJOVPWJSO5VA5QFO";
const SOURCE = process.env.SOURCE || "joel-testnet";
const LEDGERS = process.env.LEDGERS || "535679";
const SIM = "GBC4U7P5ISRZXCR5KXVPL5XFYT5QK7MFLFYDSKM2ZLSQ24ETH3XVIX5U";

const server = new rpc.Server(RPC);

async function simulateRead(method, args = []) {
  const account = await server.getAccount(SIM);
  const contract = new Contract(CONTRACT_ID);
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

function keyXdr(scv) {
  return scv.toXDR("base64");
}

function marketKey(id) {
  return keyXdr(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Market"), nativeToScVal(BigInt(id), { type: "u64" })]));
}

function positionKey(marketId, positionId) {
  return keyXdr(
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Position"),
      nativeToScVal(BigInt(marketId), { type: "u64" }),
      nativeToScVal(BigInt(positionId), { type: "u64" }),
    ]),
  );
}

const count = Number(await simulateRead("get_market_count"));
console.log(`# Extend instance and Wasm for ${CONTRACT_ID}`);
console.log(
  `stellar contract extend --source ${SOURCE} --network testnet --id ${CONTRACT_ID} --ledgers-to-extend ${LEDGERS}`,
);
console.log(`# Market count: ${count}`);

for (let id = 1; id <= count; id++) {
  const market = await simulateRead("get_market", [nativeToScVal(BigInt(id), { type: "u64" })]);
  console.log(
    `stellar contract extend --source ${SOURCE} --network testnet --id ${CONTRACT_ID} --key-xdr ${marketKey(id)} --durability persistent --ledgers-to-extend ${LEDGERS}`,
  );
  const positions = Number(market.position_count || 0);
  for (let p = 1; p <= positions; p++) {
    console.log(
      `stellar contract extend --source ${SOURCE} --network testnet --id ${CONTRACT_ID} --key-xdr ${positionKey(id, p)} --durability persistent --ledgers-to-extend ${LEDGERS}`,
    );
  }
}
