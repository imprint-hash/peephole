// Makes the testnet wallets this demo uses and buys them Circle test USDC.
// Safe to run again: it keeps existing keys and only fills what is missing.
import fs from "node:fs";
import {
  Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder,
} from "@stellar/stellar-sdk";

const FILE = new URL("../.secrets/keys.json", import.meta.url);
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const ROLES = ["deployer", "renter", "agent", "seller", "helper", "fees"];
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

fs.mkdirSync(new URL("../.secrets/", import.meta.url), { recursive: true, mode: 0o700 });
const keys = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
for (const r of ROLES) keys[r] ??= Keypair.random().secret();
fs.writeFileSync(FILE, JSON.stringify(keys, null, 2), { mode: 0o600 });

async function ready(role) {
  const kp = Keypair.fromSecret(keys[role]);
  const id = kp.publicKey();
  let acct = await horizon.loadAccount(id).catch(() => null);
  if (!acct) {
    const r = await fetch(`https://friendbot.stellar.org?addr=${id}`);
    if (!r.ok) throw new Error(`${role}: friendbot said ${r.status}`);
    acct = await horizon.loadAccount(id);
  }
  const line = acct.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC.issuer);
  const buy = role === "renter" && Number(line?.balance ?? 0) < 300;
  if (!line || buy) {
    const tx = new TransactionBuilder(acct, { fee: String(BASE_FEE * 100), networkPassphrase: Networks.TESTNET });
    if (!line) tx.addOperation(Operation.changeTrust({ asset: USDC }));
    if (buy) {
      tx.addOperation(Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(), sendAmount: "2000", destination: id, destAsset: USDC, destMin: "300", path: [],
      }));
    }
    const built = tx.setTimeout(60).build();
    built.sign(kp);
    await horizon.submitTransaction(built);
    acct = await horizon.loadAccount(id);
  }
  const usd = acct.balances.find((b) => b.asset_code === "USDC")?.balance;
  console.log(role.padEnd(9), id, `${usd} USDC`);
}

const done = await Promise.allSettled(ROLES.map(ready));
for (const [i, d] of done.entries()) {
  if (d.status === "rejected") {
    const why = d.reason?.response?.data?.extras?.result_codes ?? d.reason?.message;
    console.error(ROLES[i], "failed:", why);
    process.exitCode = 1;
  }
}
