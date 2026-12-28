// Three ways a real person could have lost money, lost their answer or got
// stuck. Each one failed here first, then was fixed. The ledger and the AI are
// stand-ins, so nothing is spent and every bad moment can be staged.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, mock, test } from "node:test";
import { pathToFileURL } from "node:url";

class Refused extends Error { constructor(code) { super(`refused ${code}`); this.code = code; } }
const units = (usd) => BigInt(Math.round(usd * 1e7));
const dollars = (n) => Number(n) / 1e7;
const now = () => Math.floor(Date.now() / 1000);

let ledger; // job number -> what the contract holds
let calls;
let ai;
const chain = {
  CONTRACT: "C", USDC: "U", Refused, units, dollars,
  who: { renter: "renter", agent: "agent", seller: "seller", helper: "helper", fees: "fees", deployer: "x" },
  count: async () => Math.max(0, ...ledger.keys()),
  readJob: async (id) => ledger.get(Number(id)),
  call: async (role, method, args) => {
    calls.push(method);
    const job = ledger.get(Number(args.id));
    if (job?.closed) throw new Refused(3);
    if (method === "take_back") {
      if (now() < job.deadline && job.helper) throw new Refused(14);
      job.closed = true;
      return { hash: "back", value: units(30) - job.spent };
    }
    if (method === "finish") {
      job.closed = true;
      job.report = args.report;
      job.spent += units(5);
      return { hash: "closed", value: units(30) - job.spent };
    }
    return { hash: method, value: undefined };
  },
};
mock.module("../server/chain.mjs", { namedExports: chain });
mock.module("../server/ai.mjs", {
  namedExports: Object.fromEntries(["writeChecks", "planFacts", "decideVisit", "judgePhoto", "verdict"]
    .map((k) => [k, (...a) => ai[k](...a)])),
});

const onLedger = (over = {}) => {
  const j = { renter: "renter", deadline: now() + 3600, helper: null, spent: 0n, closed: false, report: null, ...over };
  return Object.assign(j, { terms: { deadline: BigInt(j.deadline) } });
};
const saved = (over) => ({
  id: "one", helperKey: "key", job: 7, home: { title: "Test", lat: 0, lon: 0 }, needs: "x", status: "visiting",
  code: 1234, steps: [], facts: [], checks: [{ id: "tap", ask: "The tap", state: "waiting", tries: [] }],
  answer: null, report: null, money: { spentOnFacts: 0, paidToHelper: 0, fee: 0, change: 0 }, deadline: now() + 3600, ...over,
});
const paidCheck = () => ({ id: "tap", ask: "The tap", state: "paid", tries: [{ photo: "aa", state: "paid", finding: "good", sees: "a tap", note: "ok" }] });

// Start the engine the way a restarted server would: from the file on disk.
const folders = [];
let boots = 0;
async function restart(job) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peephole-break-"));
  folders.push(dir);
  fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify([[job.id, job]]));
  process.env.PEEPHOLE_DATA = `${pathToFileURL(dir)}/`;
  calls = [];
  return import(`../server/jobs.mjs?boot=${++boots}`);
}
const settle = async (engine, times = 3) => { for (let i = 0; i < times; i++) { await engine.sweep(); await new Promise((r) => setTimeout(r, 10)); } };
afterEach(() => { for (const d of folders.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

test("lost money: $30 locked just before a restart still comes back", async () => {
  const deadline = now() - 60;
  ledger = new Map([[7, onLedger({ deadline })]]);
  const engine = await restart(saved({ job: null, code: null, status: "opening", deadline }));
  await settle(engine);
  assert.deepEqual(calls, ["take_back"]);
  assert.equal(engine.get("one").money.change, 30);
  assert.equal(engine.get("one").status, "returned");
});

test("lost answer: a paid visit still gets its answer when the AI trips once", async () => {
  ledger = new Map([[7, onLedger({ helper: "helper", spent: units(7) })]]);
  let tries = 0;
  ai = { verdict: async () => { if (++tries === 1) throw new Error("AI is down"); return { answer: "rent", headline: "Fine" }; } };
  const engine = await restart(saved({ status: "answering", checks: [paidCheck()], money: { spentOnFacts: 0, paidToHelper: 7, fee: 0, change: 0 } }));
  await settle(engine, 4);
  const j = engine.get("one");
  assert.equal(j.status, "done");
  assert.equal(j.answer.answer, "rent");
  assert.equal(j.money.change, 18);
  assert.equal(calls.filter((m) => m === "finish").length, 1);
});

test("stuck: a helper can send again when we restarted while looking", async () => {
  ledger = new Map([[7, onLedger({ helper: "helper" })]]);
  ai = {
    judgePhoto: async () => ({ ok: true, sees: "a tap", codeOk: true, finding: "good", note: "ok", again: "" }),
    verdict: async () => ({ answer: "rent", headline: "Fine" }),
  };
  const looking = { id: "tap", ask: "The tap", state: "looking", busy: true, tries: [{ photo: "aa", state: "looking" }] };
  const engine = await restart(saved({ checks: [looking] }));
  await engine.photo(engine.get("one"), "tap", crypto.randomBytes(200), "image/jpeg", false);
  assert.equal(engine.get("one").checks[0].state, "paid");
});
