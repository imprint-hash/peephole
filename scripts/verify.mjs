// Checks our claims against Stellar itself. It needs no key, no wallet and no
// account, and it never talks to our server.
import crypto from "node:crypto";
import fs from "node:fs";
import { rpc, scValToNative, xdr, contract as sc } from "@stellar/stellar-sdk";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
const live = read("deployment.json");
const { people, jobs, cash_out: cash } = read("receipts.json");
const HORIZON = "https://horizon-testnet.stellar.org";
const server = new rpc.Server(live.rpc);
const cents = (usd) => Math.round(usd * 1e7);
let bad = 0;
let good = 0;

const say = (ok, text, why = "") => {
  if (ok) good++; else bad++;
  console.log(`${ok ? "  ok  " : " FAIL "} ${text}${ok || !why ? "" : `\n        ${why}`}`);
};

async function steady(work) {
  for (let i = 1; ; i++) {
    try { return await work(); } catch (err) {
      if (i === 4) throw err;
      await new Promise((r) => setTimeout(r, 800 * i));
    }
  }
}

async function receipt(hash) {
  return steady(async () => {
    const r = await fetch(`${HORIZON}/transactions/${hash}/operations`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`Horizon said ${r.status}`);
    const [op] = (await r.json())._embedded.records;
    const [address, method, ...args] = op.parameters.map((p) => scValToNative(xdr.ScVal.fromXDR(p.value, "base64")));
    const moves = (op.asset_balance_changes ?? []).map((m) => [m.from, m.to, cents(Number(m.amount))]);
    return { ok: op.transaction_successful, address, method, args, moves };
  });
}

const same = (a, b) => JSON.stringify([...a].map(String).sort()) === JSON.stringify([...b].map(String).sort());

async function step(job, [text, method, hash, moves]) {
  const r = await receipt(hash);
  const want = moves.map(([from, to, usd]) => [people[from], people[to], cents(usd)]);
  // Every call after "open" names the job it belongs to.
  const right = r.ok && r.address === live.contract && r.method === method && same(r.moves, want)
    && (method === "open" || Number(r.args[0]) === job);
  return [right, `${text}  ${hash.slice(0, 8)}…`, `ledger says ${r.address} ${r.method} ${JSON.stringify(r.moves)}`];
}

console.log("\nThe contract");
const wasm = await steady(() => server.getContractWasmByContractId(live.contract));
const onLedger = crypto.createHash("sha256").update(wasm).digest("hex");
say(onLedger === live.wasm_sha256, `Live code has the fingerprint in deployment.json  ${onLedger.slice(0, 8)}…`, `ledger has ${onLedger}`);
const built = new URL("../target/wasm32v1-none/release/peephole.wasm", import.meta.url);
if (fs.existsSync(built)) {
  const ours = crypto.createHash("sha256").update(fs.readFileSync(built)).digest("hex");
  say(ours === onLedger, "The contract built from this source is the live one, byte for byte", `this build is ${ours}`);
} else console.log("  --   Build the contract first to compare it with the live one (see README).");

const client = await steady(() => sc.Client.from({
  contractId: live.contract, rpcUrl: live.rpc, networkPassphrase: "Test SDF Network ; September 2015",
}));
for (const j of jobs) {
  console.log(`\n${j.title}`);
  for (const line of await Promise.all(j.steps.map((s) => step(j.job, s)))) say(...line);
  const read = (await steady(() => client.job({ id: BigInt(j.job) }))).result;
  const job = read?.unwrap ? read.unwrap() : read;
  say(job.closed, `Job ${j.job} is closed`);
  if (j.report) say(Buffer.from(job.report ?? []).toString("hex") === j.report, "The saved report still has its fingerprint");
  const flow = (to) => j.steps.flatMap((s) => s[3]).filter((m) => (m[1] === "contract") === to).reduce((n, m) => n + cents(m[2]), 0);
  if (j.steps[0][1] === "open") say(flow(true) === flow(false), `Money in equals money out: $${flow(true) / 1e7}`);
}

console.log("\nCashing out");
const [out] = (await steady(async () => (await fetch(`${HORIZON}/transactions/${cash.tx}/operations`, { signal: AbortSignal.timeout(15_000) })).json()))._embedded.records;
say(out.transaction_successful && out.type === "payment" && out.asset_code === "USDC" && out.from === people.helper
  && out.to === cash.to && cents(Number(out.amount)) === cents(cash.usd), `${cash.title}  ${cash.tx.slice(0, 8)}…`);

console.log(`\n${good} checks passed, ${bad} failed.`);
process.exitCode = bad ? 1 : 0;
