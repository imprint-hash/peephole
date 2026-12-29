// Everything that touches Stellar. Each role signs only its own calls.
import fs from "node:fs";
import { Asset, Keypair, Memo, Networks, Operation, StrKey, TransactionBuilder, WebAuth, contract, rpc, scValToNative } from "@stellar/stellar-sdk";

const root = new URL("../", import.meta.url);
const conf = JSON.parse(fs.readFileSync(new URL("deployment.json", root), "utf8"));
const secrets = process.env.PEEPHOLE_KEYS
  ? JSON.parse(process.env.PEEPHOLE_KEYS)
  : JSON.parse(fs.readFileSync(new URL(".secrets/keys.json", root), "utf8"));

export const CONTRACT = conf.contract;
export const USDC = conf.usdc;
export const RPC = conf.rpc;
export const UNIT = 10_000_000n;
export const who = Object.fromEntries(
  Object.entries(secrets).map(([role, s]) => [role, Keypair.fromSecret(s).publicKey()]),
);
const server = new rpc.Server(RPC);

export const dollars = (units) => Number(units) / Number(UNIT);
export const units = (usd) => BigInt(Math.round(usd * 1e7));
export const txLink = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

// The contract's own error names, in words a renter understands.
export const REASONS = {
  1: "That job does not exist.",
  2: "Those terms are not allowed.",
  3: "This job is already closed.",
  4: "That person is not on the list the renter approved.",
  5: "There is not enough unpromised money left.",
  6: "That costs more than the limit for one fact.",
  7: "Someone is already hired for this home.",
  8: "Nobody has been hired yet.",
  9: "There is no such check.",
  10: "This check was already paid.",
  11: "There is no photo waiting for this check.",
  12: "That photo has been used before.",
  13: "The deadline has passed.",
  14: "The helper is on the way, so the money stays until the deadline.",
  15: "The photo changed after it was looked at.",
};

export class Refused extends Error {
  constructor(code) {
    super(REASONS[code] ?? "The contract refused this.");
    this.code = code;
  }
}

function explain(err) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(err?.message ?? err));
  return m ? new Refused(Number(m[1])) : err;
}

// A refused call comes back as a normal result with the error inside it.
function throwIfRefused(tx) {
  if (tx.simulation?.error) throw explain(new Error(tx.simulation.error));
}

const clients = new Map();
function clientFor(role, address = CONTRACT) {
  const key = `${role}:${address}`;
  if (!clients.has(key)) {
    const kp = Keypair.fromSecret(secrets[role]);
    const signer = contract.basicNodeSigner(kp, Networks.TESTNET);
    const made = contract.Client.from({
      contractId: address,
      networkPassphrase: Networks.TESTNET,
      rpcUrl: RPC,
      publicKey: kp.publicKey(),
      ...signer,
    });
    made.catch(() => clients.delete(key));
    clients.set(key, made);
  }
  return clients.get(key);
}

// One wallet can only have one transaction in flight, so each role queues.
const lanes = new Map();
function inLane(role, work) {
  const run = (lanes.get(role) ?? Promise.resolve()).then(work, work);
  lanes.set(role, run.catch(() => {}));
  return run;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reading and preparing can be repeated freely, because nothing is sent yet.
async function steady(work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      const e = explain(err);
      if (e instanceof Refused || attempt === 4) throw e;
      await sleep(600 * attempt);
    }
  }
}

export function call(role, method, args, address) {
  return inLane(role, async () => {
    const tx = await steady(async () => {
      const client = await clientFor(role, address);
      const built = await client[method](args, { timeoutInSeconds: 60 });
      throwIfRefused(built);
      return built;
    });
    await tx.sign();
    const hash = Buffer.from(tx.signed.hash()).toString("hex");
    try {
      const sent = await tx.send();
      return { hash, value: sent.result?.unwrap ? sent.result.unwrap() : sent.result };
    } catch (err) {
      // The line may have dropped after the ledger took it. Never send again
      // here: ask the ledger about this exact transaction instead.
      const found = await settled(hash);
      if (found?.status === "SUCCESS") {
        return { hash, value: found.returnValue ? scValToNative(found.returnValue) : undefined };
      }
      throw explain(err);
    }
  });
}

// Prove who we are to another Stellar service. Only a real sign-in challenge,
// made by that service for this wallet, is ever signed.
export function signLogin(role, challenge, serviceKey, domain) {
  const { tx, clientAccountID } = WebAuth.readChallengeTx(challenge, serviceKey, Networks.TESTNET, domain, domain);
  if (clientAccountID !== who[role]) throw new Error("that sign-in is for someone else");
  tx.sign(Keypair.fromSecret(secrets[role]));
  return tx.toXDR();
}

// A plain payment with a memo. `sending` hears the hash before anything leaves,
// so a restart can ask the ledger instead of paying twice.
export function pay(role, { to, usd, memo, memoType, code, issuer }, sending) {
  return inLane(role, async () => {
    const note = memoType === "hash" ? Memo.hash(Buffer.from(memo, "base64")) : memoType === "id" ? Memo.id(memo) : Memo.text(memo);
    const tx = await steady(async () => new TransactionBuilder(await server.getAccount(who[role]), { fee: "10000", networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: to, asset: new Asset(code, issuer), amount: usd.toFixed(7) }))
      .addMemo(note).setTimeout(60).build());
    tx.sign(Keypair.fromSecret(secrets[role]));
    const hash = Buffer.from(tx.hash()).toString("hex");
    sending(hash);
    const sent = await server.sendTransaction(tx).catch(() => null);
    const end = sent?.status === "ERROR" ? sent : await settled(hash);
    // `sure` means it can never land, so it is safe to let someone try again.
    if (end?.status !== "SUCCESS") throw Object.assign(new Error("the payment did not land"), { sure: Boolean(end) });
    return hash;
  });
}

// Wait until a transaction has landed, failed, or can no longer land.
export async function settled(hash) {
  const end = Date.now() + 70_000;
  while (Date.now() < end) {
    const r = await server.getTransaction(hash).catch(() => null);
    if (r && r.status !== "NOT_FOUND") return r;
    await sleep(2000);
  }
  return null;
}

// Ask the live contract whether it would allow a call, without sending it.
export async function simulate(role, method, args) {
  try {
    await steady(async () => {
      const client = await clientFor(role);
      throwIfRefused(await client[method](args));
    });
    return { refused: false };
  } catch (e) {
    if (e instanceof Refused) return { refused: true, code: e.code, reason: e.message };
    throw e;
  }
}

export async function readJob(id) {
  const tx = await steady(async () => {
    const read = await (await clientFor("agent")).job({ id: BigInt(id) });
    throwIfRefused(read);
    return read;
  });
  return tx.result?.unwrap ? tx.result.unwrap() : tx.result;
}

export async function count() {
  return Number(await steady(async () => (await (await clientFor("agent")).count()).result));
}

export async function balance(address) {
  return steady(async () => (await (await clientFor("agent", USDC)).balance({ id: address })).result);
}

// The events one transaction made in our contract, as plain objects.
export async function eventsOf(hash) {
  const tx = await steady(() => server.getTransaction(hash));
  if (tx.status !== "SUCCESS") return [];
  const all = tx.events?.contractEventsXdr?.flat() ?? [];
  return all
    .map((e) => {
      const body = e.body.v0;
      return {
        contract: e.contractId ? StrKey.encodeContract(Buffer.from(e.contractId.value)) : null,
        topics: body.topics.map(scValToNative),
        data: scValToNative(body.data),
      };
    })
    .filter((e) => e.contract === CONTRACT);
}
