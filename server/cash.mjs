// The helper's way out of crypto. This speaks Stellar's own cash-out standards
// (SEP-10 to sign in, SEP-24 to withdraw) to the public practice service that
// the Stellar Development Foundation runs on testnet. No real cash comes out.
import * as chain from "./chain.mjs";

const SERVICE = "https://testanchor.stellar.org";
const HOME = "testanchor.stellar.org";
const SIGNING_KEY = "GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR";
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OVER = { error: 1, expired: 1, refunded: 1, too_small: 1, too_large: 1, no_market: 1 };

async function ask(path, { token, ...opts } = {}) {
  const r = await fetch(SERVICE + path, {
    ...opts, signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`cash-out service said ${r.status} ${body.error ?? ""}`);
  return body;
}

let pass = { token: null, until: 0 };
async function signIn() {
  if (Date.now() < pass.until) return pass.token;
  const q = new URLSearchParams({ account: chain.who.helper, home_domain: HOME });
  const { transaction } = await ask(`/auth?${q}`);
  const signed = chain.signLogin("helper", transaction, SIGNING_KEY, HOME);
  const { token } = await ask("/auth", { method: "POST", body: JSON.stringify({ transaction: signed }) });
  pass = { token, until: Date.now() + 10 * 60_000 };
  return token;
}

// Opens a withdrawal. The helper types their details on the service's own
// page, so they never pass through us.
export async function open(usd) {
  const { id, url } = await ask("/sep24/transactions/withdraw/interactive", {
    method: "POST", token: await signIn(),
    body: JSON.stringify({ asset_code: "USDC", asset_issuer: ISSUER, account: chain.who.helper, amount: String(usd) }),
  });
  if (new URL(url).protocol !== "https:" || !new URL(url).hostname.endsWith(".stellar.org")) throw new Error("unexpected cash-out page");
  return { id, url };
}

export async function look(id) {
  const { transaction: t } = await ask(`/sep24/transaction?id=${encodeURIComponent(id)}`, { token: await signIn() });
  return {
    ready: t.status === "pending_user_transfer_start", done: t.status === "completed", over: Boolean(OVER[t.status]),
    status: t.status, amount: Number(t.amount_in), to: t.withdraw_anchor_account, memo: t.withdraw_memo, memoType: t.withdraw_memo_type,
  };
}

export const pay = (to, usd, memo, memoType, sending) =>
  chain.pay("helper", { to, usd, memo, memoType, code: "USDC", issuer: ISSUER }, sending);
