import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as chain from "./chain.mjs";
import { MENU } from "./facts.mjs";
import { HOMES } from "./homes.mjs";
import * as jobs from "./jobs.mjs";
import { find } from "./places.mjs";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
  ".woff2": "font/woff2",
};
// One list of security headers, used here and by Vercel.
const SAFE_HEADERS = JSON.parse(fs.readFileSync(path.join(WEB, "vercel.json"), "utf8")).headers[0].headers;
const MAX_PHOTO = 4 * 1024 * 1024;

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

// Every job spends test money and AI calls, so visitors get a fair share.
const hits = new Map();
function tooMany(req, what, max, minutes) {
  // Vercel names the visitor in its own header. Someone calling this server
  // directly could fake it, which is why there is a limit for everyone too.
  const ip = process.env.TRUST_PROXY
    ? String(req.headers["x-vercel-forwarded-for"] ?? req.headers["x-forwarded-for"] ?? "").split(",").at(-1).trim()
    : req.socket.remoteAddress;
  const now = Date.now();
  const over = (key, limit) => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < minutes * 60_000);
    if (recent.length >= limit) return true;
    recent.push(now);
    hits.set(key, recent);
    return false;
  };
  return over(`${what}:${ip}`, max) || over(`${what}:all`, max * 10);
}
setInterval(() => {
  for (const [k, v] of hits) if (Date.now() - v.at(-1) > 3_600_000) hits.delete(k);
}, 600_000).unref();

async function readBody(req, max) {
  const parts = [];
  let size = 0;
  for await (const p of req) {
    size += p.length;
    if (size > max) throw Object.assign(new Error("That photo is too big."), { status: 413 });
    parts.push(p);
  }
  return Buffer.concat(parts);
}

async function readJson(req) {
  try {
    const body = JSON.parse((await readBody(req, 6000)).toString() || "{}");
    if (body && typeof body === "object") return body;
  } catch { /* falls through to the same friendly answer */ }
  throw Object.assign(new Error("We could not read that."), { status: 400 });
}

function imageType(b) {
  if (b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 100 && b.subarray(0, 8).equals(Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  return null;
}

async function api(req, res, url) {
  const [, , kind, id, action, extra] = url.pathname.split("/");
  if (kind === "info" && req.method === "GET") {
    return json(res, 200, {
      homes: HOMES, menu: MENU, prices: jobs.PRICES, practice: jobs.PRACTICE,
      contract: chain.CONTRACT, usdc: chain.USDC, who: chain.who,
      cheats: Object.entries(jobs.CHEATS).map(([k, c]) => ({ id: k, ask: c.ask })),
    });
  }
  if (kind === "jobs" && !id && req.method === "POST") {
    if (tooMany(req, "job", 8, 60)) return json(res, 429, { error: "That's a lot of homes for one hour. Please try again later." });
    const body = await readJson(req);
    return json(res, 201, jobs.view(body.own ? await jobs.startOwn(body.own) : jobs.start(body.home)));
  }
  if (kind === "find" && req.method === "GET") {
    const q = (url.searchParams.get("q") ?? "").slice(0, 160);
    if (q.trim().length < 4) return json(res, 200, { places: [] });
    if (tooMany(req, "find", 40, 10)) return json(res, 429, { error: "Too many searches. Please wait a minute." });
    return json(res, 200, { places: await find(q) });
  }
  if (kind === "proof" && req.method === "GET") {
    if (!/^\d{1,9}$/.test(id ?? "")) return json(res, 400, { error: "That is not a job number." });
    if (tooMany(req, "proof", 60, 60)) return json(res, 429, { error: "Please try again later." });
    return json(res, 200, await jobs.proof(Number(id)));
  }
  if (kind === "helper" && req.method === "GET") {
    const j = jobs.byHelperKey(id);
    return j ? json(res, 200, jobs.view(j)) : json(res, 404, { error: "This visit link does not work." });
  }
  const j = kind === "jobs" ? jobs.get(id) : null;
  if (!j) return json(res, 404, { error: "Not found." });

  if (!action && req.method === "GET") return json(res, 200, jobs.view(j));
  if (action === "live" && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    const send = (v) => res.write(`data: ${JSON.stringify(v)}\n\n`);
    send(jobs.view(j));
    const stop = jobs.watch(j.id, send);
    const beat = setInterval(() => res.write(": still here\n\n"), 20_000);
    req.on("close", () => { stop(); clearInterval(beat); });
    return;
  }
  // The seller's shop window. Anyone can see the price; only a payment on the
  // ledger for this exact question opens the answer.
  if (action === "facts" && req.method === "GET") {
    if (!j.job) return json(res, 409, { error: "The money is not locked yet." });
    try {
      const r = await jobs.sell(j, extra, req.headers["x-payment-tx"] ?? null);
      if (r.status === 402) {
        return json(res, 402, { price: r.price, currency: "USDC", pay_to: r.payTo, request: r.request.toString("hex"), contract: chain.CONTRACT });
      }
      return json(res, 200, r);
    } catch (err) {
      return json(res, 402, { error: err.message });
    }
  }
  if (action === "photo" && req.method === "POST") {
    if (req.headers["x-helper-key"] !== j.helperKey) return json(res, 403, { error: "Only the hired helper can send photos." });
    if (tooMany(req, "photo", 40, 60)) return json(res, 429, { error: "That's a lot of photos. Please try again later." });
    const bytes = await readBody(req, MAX_PHOTO);
    const type = imageType(bytes);
    if (!type) return json(res, 415, { error: "Please send a JPG or PNG photo." });
    await jobs.photo(j, extra, bytes, type, req.headers["x-sample"] === "1", req.headers["x-sample-number"]);
    return json(res, 200, jobs.view(j));
  }
  if (action === "cash" && req.method === "POST") {
    if (req.headers["x-helper-key"] !== j.helperKey) return json(res, 403, { error: "Only the hired helper can cash out." });
    if (tooMany(req, "cash", 12, 60)) return json(res, 429, { error: "That's a lot of cash-outs. Please try again later." });
    return json(res, 200, await jobs.cashOut(j));
  }
  if (action === "cheat" && req.method === "POST") {
    if (!j.job) return json(res, 409, { error: "The money is not locked yet." });
    if (tooMany(req, "cheat", 60, 60)) return json(res, 429, { error: "Good effort! Please try again later." });
    return json(res, 200, await jobs.cheat(extra, j));
  }
  return json(res, 404, { error: "Not found." });
}

function file(res, full, type, cache = "no-cache") {
  fs.readFile(full, (err, data) => {
    if (err) return json(res, 404, { error: "Not found." });
    res.writeHead(200, { "content-type": type, "cache-control": cache });
    res.end(data);
  });
}

http.createServer(async (req, res) => {
  for (const { key, value } of SAFE_HEADERS) res.setHeader(key, value);
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/healthz") return json(res, 200, { ok: true });
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    const shot = /^\/photos\/([0-9a-f]{64})$/.exec(url.pathname);
    if (shot) {
      const full = fileURLToPath(jobs.photoPath(shot[1]));
      const head = fs.existsSync(full) ? fs.readFileSync(full).subarray(0, 200) : Buffer.alloc(0);
      return file(res, full, imageType(head) ?? "application/octet-stream", "private, max-age=86400");
    }
    const pages = { "/": "index.html" };
    const name = pages[url.pathname]
      ?? (url.pathname.startsWith("/visit/") ? "visit.html" : /^\/(job|proof)\//.test(url.pathname) ? "job.html" : url.pathname.slice(1));
    const full = path.resolve(WEB, name);
    const type = TYPES[path.extname(full)];
    if (!full.startsWith(WEB) || !type) return json(res, 404, { error: "Not found." });
    return file(res, full, type);
  } catch (err) {
    const known = err instanceof chain.Refused || err.status || /^(This check|Still looking|That's the most)/.test(err.message);
    if (!known) console.error(req.method, url.pathname, err);
    if (!res.headersSent) json(res, err.status ?? (known ? 409 : 500), { error: known ? err.message : "Something went wrong on our side." });
  }
}).listen(PORT, HOST, () => console.log(`Peephole is on http://${HOST}:${PORT}`));

setInterval(() => jobs.sweep().catch(console.error), 60_000).unref();
setInterval(() => jobs.refill().catch((err) => console.error("refill", err.message)), 600_000).unref();
