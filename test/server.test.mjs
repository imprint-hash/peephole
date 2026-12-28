// The web server's own rules. No network, no money, no AI calls.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";

const PORT = 18787;
const base = `http://127.0.0.1:${PORT}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), "peephole-test-"));
const roles = ["deployer", "renter", "agent", "seller", "helper", "fees"];
const visiting = {
  id: "job-one", helperKey: "helper-one", job: 1, needs: "x", status: "visiting", code: 1234, steps: [], facts: [],
  home: { id: "own", title: "Test", city: "", rent: "", lat: 0, lon: 0 },
  checks: [{ id: "tap", ask: "The tap", state: "waiting", tries: [] }],
  answer: null, report: null, money: { spentOnFacts: 0, paidToHelper: 0, fee: 0, change: 0 },
  deadline: Math.floor(Date.now() / 1000) + 3600,
};
let server;

before(async () => {
  fs.writeFileSync(path.join(data, "jobs.json"), JSON.stringify([[visiting.id, visiting]]));
  server = spawn(process.execPath, [fileURLToPath(new URL("../server/index.mjs", import.meta.url))], {
    env: {
      ...process.env, PORT: String(PORT), PEEPHOLE_DATA: `${pathToFileURL(data)}/`, SERV_KEY: "none", TRUST_PROXY: "1",
      PEEPHOLE_KEYS: JSON.stringify(Object.fromEntries(roles.map((r) => [r, Keypair.random().secret()]))),
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/healthz`).catch(() => null)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});
after(() => { server.kill(); fs.rmSync(data, { recursive: true, force: true }); });

const post = (url, body, headers = {}) => fetch(base + url, { method: "POST", body, headers });

test("the front page comes with its security headers", async () => {
  const r = await fetch(base);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
});

test("info never includes a secret", async () => {
  const text = await (await fetch(`${base}/api/info`)).text();
  assert.equal(JSON.parse(text).homes.length, 4);
  assert.doesNotMatch(text, /\bS[A-Z2-7]{55}\b/);
});

test("files outside the web folder stay private", async () => {
  for (const p of ["/..%2f.secrets%2fkeys.json", "/%2e%2e/.secrets/keys.json", "/../deployment.json", "/vercel.json"]) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
});

test("only the hired helper can send photos", async () => {
  const r = await post("/api/jobs/job-one/photo/tap", "x");
  assert.equal(r.status, 403);
});

test("a file that is not a photo is refused", async () => {
  const r = await post("/api/jobs/job-one/photo/tap", "<svg onload=alert(1)>".repeat(20), { "x-helper-key": "helper-one" });
  assert.equal(r.status, 415);
});

test("a photo that is too big is refused", async () => {
  const r = await post("/api/jobs/job-one/photo/tap", Buffer.alloc(4 * 1024 * 1024 + 1), { "x-helper-key": "helper-one" }).catch(() => ({ status: 413 }));
  assert.equal(r.status, 413);
});

test("bad requests get a clear answer", async () => {
  assert.equal((await post("/api/jobs", "{nope")).status, 400);
  assert.equal((await post("/api/jobs", JSON.stringify({ home: "castle" }))).status, 400);
  assert.equal((await post("/api/jobs", JSON.stringify({ own: { address: "A", lat: 999, lon: 0, needs: "a lift please" } }))).status, 400);
  assert.equal((await fetch(`${base}/api/proof/abc`)).status, 400);
  assert.equal((await fetch(`${base}/api/helper/wrong`)).status, 404);
});

test("one visitor cannot use up everyone's share", async () => {
  const from = (ip) => post("/api/jobs", JSON.stringify({ home: "castle" }), { "x-vercel-forwarded-for": ip });
  for (let i = 0; i < 8; i++) assert.equal((await from("203.0.113.1")).status, 400);
  assert.equal((await from("203.0.113.1")).status, 429);
  assert.equal((await from("203.0.113.2")).status, 400);
});
