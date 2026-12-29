// Turning pay into cash moves the helper's own money, so these check that it
// can never pay twice, pay too much, or trust an amount typed into a form.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, mock, test } from "node:test";
import { pathToFileURL } from "node:url";

let anchor; // what the cash-out service says
let paid;
let landed;
mock.module("../server/chain.mjs", { namedExports: { CONTRACT: "C", who: {}, settled: async () => landed } });
mock.module("../server/ai.mjs", { namedExports: {} });
mock.module("../server/cash.mjs", {
  namedExports: {
    open: async () => ({ id: `w${++anchor.opened}`, url: "https://x.stellar.org" }),
    look: async () => ({ to: "bank", memo: "1", memoType: "id", ...anchor.says }),
    pay: async (to, usd, memo, type, sending) => { sending("tx"); await anchor.paying?.(); paid.push(usd); anchor.says = { done: true }; },
  },
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peephole-"));
process.env.PEEPHOLE_DATA = pathToFileURL(`${dir}/`).href;
const job = (id, over) => [id, { id, status: "done", steps: [], checks: [], facts: [], money: { paidToHelper: 21 }, ...over }];
fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify([
  job("full"), job("none", { money: { paidToHelper: 0 } }), job("typed"), job("race"),
  job("cut", { cash: [{ id: "old", usd: 7, state: "sending", tx: "tx", at: Date.now() }] }),
]));
const jobs = await import("../server/jobs.mjs");
const until = async (ok) => { for (let i = 0; i < 80 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(ok()); };
beforeEach(() => { paid = []; landed = null; anchor = { opened: 0, says: {} }; });

test("the helper can cash out what they earned and not a cent more", async () => {
  const j = jobs.get("full");
  for (let n = 1; n <= 3; n++) {
    anchor.says = { ready: true, amount: 7 };
    await jobs.cashOut(j);
    await until(() => j.cash.filter((c) => c.state === "cash").length === n);
  }
  await assert.rejects(jobs.cashOut(j), /everything you earned/);
  await assert.rejects(jobs.cashOut(jobs.get("none")), /everything you earned/);
  assert.deepEqual(paid, [7, 7, 7]);
});

test("a changed amount in the form is never paid", async () => {
  const j = jobs.get("typed");
  anchor.says = { ready: true, amount: 10 };
  await jobs.cashOut(j);
  await until(() => j.cash[0].state === "failed");
  assert.deepEqual(paid, []);
});

test("a second click while money is leaving cannot pay twice", async () => {
  const j = jobs.get("race");
  let go;
  anchor.paying = () => new Promise((r) => { go = r; });
  anchor.says = { ready: true, amount: 7 };
  await jobs.cashOut(j);
  await until(() => go);
  await assert.rejects(jobs.cashOut(j), /still on its way/);
  go();
  await until(() => j.cash[0].state === "cash");
  assert.deepEqual(paid, [7]);
});

test("a restart in the middle asks the ledger and does not pay again", async () => {
  const [c] = jobs.get("cut").cash;
  anchor.says = { ready: true, amount: 7 };
  await jobs.sweep();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(c.state, "sending", "we don't know yet, so nothing is decided");
  landed = { status: "SUCCESS" };
  await until(() => c.state === "sent");
  anchor.says = { done: true };
  await until(() => c.state === "cash");
  assert.deepEqual(paid, []);
});
