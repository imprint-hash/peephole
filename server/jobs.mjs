// One job from "here is $30" to "here is your answer and your change".
import crypto from "node:crypto";
import fs from "node:fs";
import * as cash from "./cash.mjs";
import * as chain from "./chain.mjs";
import { MENU, lookUp, requestId } from "./facts.mjs";
import { HOMES } from "./homes.mjs";

// Practice mode needs no AI key: simple written rules stand in for the model.
// The money, the contract and the map facts stay real.
export const PRACTICE = Boolean(process.env.PEEPHOLE_PRACTICE);
const ai = PRACTICE ? await import("./practice.mjs") : await import("./ai.mjs");

export const PRICES = { budget: 30, factCap: 0.1, perCheck: 7, deskFee: 2, visitFee: 5 };
const HOUR = 3600;
const UNREAD = "We could not finish looking at that one. Please send it again.";

const DATA = new URL(process.env.PEEPHOLE_DATA ?? "../data/", import.meta.url);
fs.mkdirSync(new URL("photos/", DATA), { recursive: true });
const STORE = new URL("jobs.json", DATA);
const jobs = new Map(fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, "utf8")) : []);
const watchers = new Map();
const working = new Set(); // jobs this process is moving forward right now

// "Busy" describes work inside a process, so it means nothing after a restart.
// A photo we were still looking at can simply be sent again.
for (const j of jobs.values()) {
  for (const c of j.checks) {
    delete c.busy;
    if (c.state !== "looking") continue;
    c.state = "again";
    Object.assign(c.tries.at(-1), { state: "unread", again: UNREAD });
  }
}

function changed(j) {
  const tmp = new URL("jobs.json.tmp", DATA);
  fs.writeFileSync(tmp, JSON.stringify([...jobs]));
  fs.renameSync(tmp, STORE);
  for (const send of watchers.get(j.id) ?? []) send(view(j));
}

export function watch(id, send) {
  if (!watchers.has(id)) watchers.set(id, new Set());
  watchers.get(id).add(send);
  return () => watchers.get(id)?.delete(send);
}

export const get = (id) => jobs.get(id);
export const byHelperKey = (key) => [...jobs.values()].find((j) => j.helperKey === key);

// What the renter's screen may see. The helper's private link is included
// because in this demo the same visitor plays both people.
export function view(j) {
  const { fee, spentOnFacts, paidToHelper, change } = j.money;
  return {
    id: j.id, job: j.job, home: j.home, needs: j.needs, status: j.status, code: j.code,
    helperKey: j.helperKey, steps: j.steps, checks: j.checks, answer: j.answer,
    report: j.report, contract: chain.CONTRACT,
    cash: (j.cash ?? []).map(({ state, usd, tx }) => ({ state, usd, tx })),
    money: { budget: PRICES.budget, spentOnFacts, paidToHelper, fee, change },
  };
}

function step(j, kind, text, extra = {}) {
  j.steps.push({ at: Date.now(), kind, text, ...extra });
  changed(j);
}

const sha = (data) => crypto.createHash("sha256").update(data).digest();

function fail(j, err) {
  console.error(`job ${j.id}:`, err);
  j.status = "stuck";
  step(j, "stuck", j.code
    ? "Something went wrong on our side. We keep trying, and if we can't finish by the deadline the money left goes back with no fee."
    : "Something went wrong on our side. No fee is taken, and your money is on its way back.");
}

// One worker per job. If it fails, the job is marked and sweep picks it up.
async function work(j, job) {
  if (working.has(j.id)) return;
  working.add(j.id);
  try { await job(); } catch (err) { fail(j, err); } finally { working.delete(j.id); }
}

const clip = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// A visitor's own home. Their words are cleaned here and then only ever
// treated as text to read.
export async function startOwn({ address, city, lat, lon, claims, needs, rent }) {
  const home = {
    id: "own", own: true, title: clip(address, 120), city: clip(city, 60),
    rent: clip(rent, 40), deposit: "", claims: clip(claims, 600), lat: Number(lat), lon: Number(lon),
  };
  const want = clip(needs, 400);
  if (!home.title || !(Math.abs(home.lat) <= 85) || !(Math.abs(home.lon) <= 180)) throw said("Pick the address from the list first.");
  if (want.length < 8) throw said("Tell us what matters to you in this home.");
  const plan = await ai.writeChecks({ home: publicHome(home), needs: want });
  if (!plan.usable) throw said(plan.problem || "Please describe a home you want checked.");
  return begin(home, want, plan.checks.map((c, i) => ({ id: `c${i}`, ask: clip(c.ask, 120), why: clip(c.reason, 200) })));
}

const said = (text) => Object.assign(new Error(text), { status: 400 });

export function start(homeId) {
  const home = HOMES.find((h) => h.id === homeId);
  if (!home) throw said("Pick one of the homes.");
  const { needs, checks, tiles, ...listing } = home;
  return begin(listing, needs, checks);
}

function begin(home, needs, checks) {
  const j = {
    id: crypto.randomBytes(9).toString("base64url"),
    helperKey: crypto.randomBytes(9).toString("base64url"),
    job: null, home, needs, status: "opening", code: null, steps: [], facts: [],
    checks: checks.map((c) => ({ ...c, state: "waiting", tries: [] })),
    answer: null, report: null,
    money: { spentOnFacts: 0, paidToHelper: 0, fee: 0, change: 0 },
    deadline: Math.floor(Date.now() / 1000) + HOUR,
  };
  jobs.set(j.id, j);
  changed(j);
  work(j, () => run(j));
  return j;
}

async function run(j) {
  const { who, units } = chain;
  const opened = await chain.call("renter", "open", {
    renter: who.renter,
    terms: {
      agent: who.agent, token: chain.USDC, fee_to: who.fees,
      sellers: [who.seller], helpers: [who.helper],
      budget: units(PRICES.budget), fact_cap: units(PRICES.factCap),
      checks: j.checks.length, pay_per_check: units(PRICES.perCheck),
      desk_fee: units(PRICES.deskFee), visit_fee: units(PRICES.visitFee),
      deadline: BigInt(j.deadline),
    },
  });
  j.job = Number(opened.value);
  j.status = "facts";
  step(j, "locked", `$${PRICES.budget} is locked. Only the people you approved can be paid from it.`, { tx: opened.hash });

  const plan = await ai.planFacts({ home: publicHome(j.home), needs: j.needs, menu: MENU });
  for (const s of plan.skip) {
    step(j, "skip", `Did not buy "${MENU.find((m) => m.id === s.id).name}". ${s.reason}`);
  }
  const wanted = [...new Set(plan.buy.map((b) => b.id))];
  for (const id of wanted) {
    const item = MENU.find((m) => m.id === id);
    const { reason } = plan.buy.find((b) => b.id === id);
    // The price is only paid once the seller has the answer ready.
    const quote = await sell(j, id, null).catch((err) => console.error(`fact ${id}:`, err.message));
    if (!quote) {
      step(j, "skip", `"${item.name}" was not available just now, so nothing was paid for it.`);
      continue;
    }
    const fact = await buy(j, item, quote);
    j.facts.push({ id, name: item.name, ...fact });
    j.money.spentOnFacts += item.price;
    step(j, "fact", fact.answer, { title: item.name, why: reason, cost: item.price, tx: fact.tx, source: fact.source, fact: id, to: fact.to, minutes: fact.minutes, metres: fact.metres });
  }

  const choice = await ai.decideVisit({
    home: publicHome(j.home), needs: j.needs, facts: j.facts,
    visitCost: PRICES.perCheck * j.checks.length, checks: j.checks.map((c) => c.ask),
  });
  if (!choice.visit) {
    step(j, "no_visit", choice.reason);
    return finish(j, "No visit. A bought fact already settled it.");
  }
  const hired = await chain.call("agent", "hire", { id: BigInt(j.job), helper: who.helper });
  j.code = Number(hired.value);
  j.status = "visiting";
  step(j, "hired", choice.reason, { tx: hired.hash });
}

const publicHome = ({ title, city, rent, deposit, claims }) => ({ title, city, rent, deposit, claims });

// The agent asks the seller, is told the price, pays through the contract,
// then asks again with proof.
async function buy(j, item, quote) {
  const paid = await chain.call("agent", "buy_fact", {
    id: BigInt(j.job), seller: quote.payTo, amount: chain.units(quote.price), request: quote.request,
  });
  const fact = await sell(j, item.id, paid.hash);
  return { ...fact, tx: paid.hash };
}

const usedPayments = new Set([...jobs.values()].flatMap((j) => j.facts.map((f) => f.tx)));

// The seller's side. It trusts the ledger, not the caller.
export async function sell(j, factId, proof) {
  const item = MENU.find((m) => m.id === factId);
  if (!item) throw new Error("no such fact");
  const request = requestId(j.job, factId, j.home);
  if (!proof) {
    await lookUp(factId, j.home);
    return { status: 402, price: item.price, payTo: chain.who.seller, request };
  }
  if (usedPayments.has(proof)) throw new Error("that payment was already used");
  const paid = (await chain.eventsOf(proof)).some(({ topics, data }) =>
    topics[0] === "fact_bought" && Number(topics[1]) === j.job && data.seller === chain.who.seller
    && data.amount >= chain.units(item.price) && Buffer.from(data.request).equals(request));
  if (!paid) throw new Error("no matching payment on the ledger");
  usedPayments.add(proof);
  return lookUp(factId, j.home);
}

export const photoPath = (hash) => new URL(`photos/${hash}`, DATA);

// The demo server is small, so stop taking photos long before its disk fills.
const PHOTO_ROOM = 400 * 1024 * 1024;
const PHOTOS = new URL("photos/", DATA);
let stored = fs.readdirSync(PHOTOS).reduce((sum, f) => sum + fs.statSync(new URL(f, PHOTOS)).size, 0);

export async function photo(j, checkId, bytes, type, sample, drawn) {
  if (stored + bytes.length > PHOTO_ROOM) throw said("This demo has run out of room for photos.");
  const i = j.checks.findIndex((c) => c.id === checkId);
  const c = j.checks[i];
  if (!c || j.status !== "visiting") throw new Error("This check is not open.");
  if (c.state === "paid") throw new Error("This check is already paid.");
  if (c.busy) throw new Error("Still looking at your last photo.");
  // Only photos we really judged count. Our own trouble never uses up a try.
  if (c.tries.filter((t) => t.state !== "unread").length >= 6) throw new Error("That's the most tries for one check in this demo.");
  c.busy = true;
  try {
    const hash = sha(bytes);
    const name = hash.toString("hex");
    const sent = await chain.call("helper", "send_photo", { id: BigInt(j.job), check: i, photo: hash });
    fs.writeFileSync(photoPath(name), bytes);
    stored += bytes.length;
    const t = { photo: name, sample, sentTx: sent.hash, state: "looking" };
    c.tries.push(t);
    c.state = "looking";
    step(j, "photo", `Photo received: ${c.ask.toLowerCase()}.`, { tx: sent.hash, photo: name });

    const seen = await ai.judgePhoto({
      ...(PRACTICE && { id: c.id, drawn }),
      check: c.ask, code: j.code, dataUrl: `data:${type};base64,${bytes.toString("base64")}`,
    });
    Object.assign(t, { sees: seen.sees, codeOk: seen.codeOk, finding: seen.finding, note: seen.note, again: seen.again });
    const done = await chain.call("agent", seen.ok ? "accept" : "reject", { id: BigInt(j.job), check: i, photo: hash });
    t.tx = done.hash;
    t.state = seen.ok ? "paid" : "rejected";
    c.state = seen.ok ? "paid" : "again";
    if (seen.ok) {
      j.money.paidToHelper += PRICES.perCheck;
      step(j, "paid", seen.note, { cost: PRICES.perCheck, tx: done.hash, photo: name, finding: seen.finding });
    } else {
      step(j, "rejected", seen.again, { tx: done.hash, photo: name });
    }
  } catch (err) {
    if (c.state === "looking") {
      c.state = "again";
      Object.assign(c.tries.at(-1), { state: "unread", again: UNREAD });
    }
    throw err;
  } finally {
    delete c.busy;
    changed(j);
  }
  if (j.checks.every((x) => x.state === "paid") && j.status === "visiting") {
    work(j, () => finish(j, "Visit completed."));
  }
}

async function finish(j, visit) {
  j.status = "answering";
  changed(j);
  const photos = j.checks.filter((c) => c.state === "paid").map((c) => {
    const t = c.tries.at(-1);
    return { check: c.ask, finding: t.finding, sees: t.sees, note: t.note };
  });
  // The report is saved before it is sealed, so a restart in between can never
  // leave a fingerprint on the ledger for words we no longer have.
  if (!j.draft) {
    j.answer = await ai.verdict({
      home: publicHome(j.home), needs: j.needs, facts: j.facts.map(({ tx, ...f }) => f), visit, photos,
    });
    j.draft = JSON.stringify({
      job: j.job, home: j.home, needs: j.needs, facts: j.facts, answer: j.answer,
      photos: j.checks.map((c) => ({ check: c.ask, photo: c.tries.at(-1)?.photo ?? null })),
    });
    changed(j);
  }
  // The report's fingerprint goes on the ledger, so it cannot be edited later.
  const hash = sha(j.draft);
  const closed = await chain.call("agent", "finish", { id: BigInt(j.job), report: hash }).catch(async (err) => {
    // It may already be sealed by the call a restart cut short.
    const onLedger = err.code === 3 ? await chain.readJob(j.job) : null;
    if (!onLedger?.report || !hash.equals(Buffer.from(onLedger.report))) throw err;
    return { hash: null, value: chain.units(PRICES.budget) - onLedger.spent };
  });
  j.report = { text: j.draft, sha256: hash.toString("hex"), tx: closed.hash };
  delete j.draft;
  j.money.fee = photos.length === j.checks.length ? PRICES.visitFee : PRICES.deskFee;
  j.money.change = chain.dollars(closed.value);
  j.status = "done";
  step(j, "done", `$${j.money.change.toFixed(2)} went back to you.`, { tx: closed.hash });
}

// The helper turns one photo's pay into cash. They can never take out more
// than the contract paid them for this job.
const CASHING = new Set();
const CASH_TIME = 30 * 60_000;
const OVER = ["cash", "failed"];
export async function cashOut(j) {
  j.cash ??= [];
  if (CASHING.has(j.id)) throw said("One moment, we're still opening the last one.");
  CASHING.add(j.id);
  try {
    // A form nobody finished costs nothing, so a new one can replace it.
    const kept = () => {
      const spent = j.cash.filter((c) => c.tx || c.state === "sending");
      if (spent.some((c) => !OVER.includes(c.state))) throw said("Your last cash-out is still on its way.");
      const good = spent.filter((c) => c.state === "cash").length;
      if ((good + 1) * PRICES.perCheck > j.money.paidToHelper) throw said("You've cashed out everything you earned here.");
      return spent;
    };
    kept();
    const { id, url } = await cash.open(PRICES.perCheck);
    // Asked again, because the old form may have been sent in the meantime.
    j.cash = [...kept(), { id, usd: PRICES.perCheck, state: "form", at: Date.now() }];
    changed(j);
    followCash(j, j.cash.at(-1));
    return { url };
  } finally { CASHING.delete(j.id); }
}

const following = new Set();
async function followCash(j, c) {
  if (following.has(c.id)) return;
  following.add(c.id);
  const to = (state) => { c.state = state; changed(j); };
  try {
    // A replaced form is dropped from the list, so its follower stops here.
    while (j.cash.includes(c) && !OVER.includes(c.state)) {
      const seen = await cash.look(c.id).catch(() => null);
      if (!j.cash.includes(c)) return;
      if (seen?.done && c.tx) to("cash");
      else if (seen?.over) to("failed");
      else if (seen?.ready && c.state === "form") {
        // The form lets people change the amount. We only ever send their pay.
        if (seen.amount !== c.usd) { to("failed"); continue; }
        to("sending");
        await cash.pay(seen.to, c.usd, seen.memo, seen.memoType, (hash) => { c.tx = hash; changed(j); });
        to("sent");
      } else if (c.state === "sending") {
        // A restart cut us short. Only the ledger knows if the money left.
        const landed = c.tx && await chain.settled(c.tx);
        if (landed || !c.tx) to(landed?.status === "SUCCESS" ? "sent" : "failed");
      } else if (c.state === "form" && Date.now() - c.at > CASH_TIME) to("failed");
      if (!OVER.includes(c.state)) await new Promise((r) => setTimeout(r, 3000));
    }
  } catch (err) {
    console.error("cash", j.id, err.message);
    // If we can't tell whether it left, it stays "sending" and sweep asks again.
    if (err.sure || !c.tx) to("failed");
  } finally { following.delete(c.id); }
}

// Ask the live contract to break its own rules, and show what it says.
export const CHEATS = {
  overspend: { ask: "Make the AI spend $5 on one fact", run: (id) => ["agent", "buy_fact", { id, seller: chain.who.seller, amount: chain.units(5), request: sha("x") }] },
  stranger: { ask: "Make the AI pay someone you never approved", run: (id) => ["agent", "buy_fact", { id, seller: chain.who.deployer, amount: chain.units(0.01), request: sha("x") }] },
  no_photo: { ask: "Pay the helper with no photo", run: (id) => ["agent", "accept", { id, check: 0, photo: sha("nothing") }] },
  after: { ask: "Take money from a finished job", run: (id) => ["agent", "finish", { id, report: sha("again") }] },
};

export async function cheat(kind, j) {
  const c = CHEATS[kind];
  if (!c) throw new Error("no such trick");
  const [role, method, args] = c.run(BigInt(j.job));
  return { ask: c.ask, method, ...(await chain.simulate(role, method, args)) };
}

// What the ledger says about a report. The browser makes the fingerprint
// itself, so nobody has to take our word for it.
export async function proof(number) {
  const onLedger = await chain.readJob(number);
  return {
    job: number, closed: onLedger.closed,
    sha256: onLedger.report ? Buffer.from(onLedger.report).toString("hex") : null,
    contract: chain.CONTRACT,
  };
}

// The demo's helper, seller and fee wallets hand their test money back, so the
// demo renter never runs dry. A real renter and helper would be real people.
export async function refill(floor = 1500) {
  const { USDC, who, balance, call, dollars, units } = chain;
  if (dollars(await balance(who.renter)) > floor) return;
  for (const role of ["helper", "fees", "seller"]) {
    const has = await balance(who[role]);
    if (has < units(20)) continue;
    await call(role, "transfer", { from: who[role], to: who.renter, amount: has }, USDC);
  }
}

// The money was locked but we stopped before writing down the job number.
// The ledger still knows it: same renter, same deadline, still open.
async function findLost(j) {
  const known = new Set([...jobs.values()].map((x) => x.job));
  const last = await chain.count();
  for (let id = last; id > Math.max(0, last - 200); id--) {
    if (known.has(id)) continue;
    const found = await chain.readJob(id);
    if (found.renter === chain.who.renter && Number(found.terms.deadline) === j.deadline) return id;
    if (Number(found.terms.deadline) < j.deadline - HOUR) break;
  }
  return null;
}

// Pick up every job nobody is working on. Try again to finish a paid visit,
// and send the money back when no visit was started or the time is up. After
// the deadline the contract also pays the helper for photos we never judged.
export async function sweep() {
  const now = Date.now() / 1000;
  for (const j of jobs.values()) {
    for (const c of j.cash ?? []) if (!OVER.includes(c.state)) followCash(j, c);
    if (["done", "returned"].includes(j.status) || working.has(j.id)) continue;
    const late = now >= j.deadline + 30;
    // A helper is still out there, unless every photo is already paid for.
    if (!late && j.status === "visiting" && !j.checks.every((c) => c.state === "paid")) continue;
    await work(j, () => rescue(j, late, now)).catch(console.error);
  }
}

async function rescue(j, late, now) {
  try {
    if (!j.job) {
      // Give a transaction that was still on its way time to land.
      if (now < j.deadline - HOUR + 180) return;
      j.job = await findLost(j);
      if (!j.job) {
        j.status = "returned";
        j.money.change = PRICES.budget;
        return step(j, "returned", "The money was never locked, so nothing left your wallet.");
      }
      changed(j);
    }
    const settled = j.draft || j.steps.some((s) => s.kind === "no_visit") || j.checks.every((c) => c.state === "paid");
    if (settled && !late) return await finish(j, j.code ? "Visit completed." : "No visit. A bought fact already settled it.");
    if (j.code && !late) return;
    const back = await chain.call("renter", "take_back", { id: BigInt(j.job) }).catch(async (err) => {
      if (err.code !== 3) throw err;
      return { hash: null, value: chain.units(PRICES.budget) - (await chain.readJob(j.job)).spent };
    });
    j.status = "returned";
    j.money.change = chain.dollars(back.value);
    // Photos we never judged were paid by the contract just now.
    j.money.paidToHelper = Math.round((PRICES.budget - j.money.change - j.money.spentOnFacts) * 100) / 100;
    step(j, "returned", `${late ? "Time ran out" : "We could not finish this one"}, so $${j.money.change.toFixed(2)} went back to you. No fee.`, { tx: back.hash });
  } catch (err) {
    // Stay quiet and try again in a minute.
    j.status = "stuck";
    changed(j);
    console.error("rescue", j.id, err.message);
  }
}
