// The fact seller. It answers "402 Payment Required" until the contract has
// paid for that exact request, then returns real OpenStreetMap data.
import crypto from "node:crypto";

export const MENU = [
  { id: "metro_walk", price: 0.02, name: "Walk to the nearest metro", detail: "Nearest metro station and the walking time" },
  { id: "food_shops", price: 0.01, name: "Food shops nearby", detail: "Supermarkets and grocers within 500 metres" },
  { id: "loud_roads", price: 0.01, name: "Loud roads and railways", detail: "Distance to the nearest motorway, trunk road or railway" },
];

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const cache = new Map();

export const requestId = (job, fact, home) =>
  crypto.createHash("sha256").update(`peephole:${job}:${fact}:${home.lat},${home.lon}`).digest();

function metres(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

async function overpass(query) {
  if (cache.has(query)) return cache.get(query);
  const tries = MIRRORS.map(async (url) => {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "peephole-demo/0.1" },
      body: `data=${encodeURIComponent(`[out:json][timeout:20];${query}`)}`,
      signal: AbortSignal.timeout(25_000),
    });
    if (!r.ok) throw new Error(`map service said ${r.status}`);
    const j = await r.json();
    if (j.remark) throw new Error("map service ran out of time");
    return j.elements;
  });
  const found = await Promise.any(tries);
  cache.set(query, found);
  return found;
}

const at = (e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon });

// Straight line x 1.3 for street corners, at 80 metres a minute.
const walk = (m) => Math.max(1, Math.round((m * 1.3) / 80));

export async function lookUp(id, home) {
  const near = (m) => `(around:${m},${home.lat},${home.lon})`;
  const source = "OpenStreetMap contributors (ODbL)";
  if (id === "metro_walk") {
    // Stations are tagged in several ways, and entrances are what you walk to.
    const els = await overpass(
      `(nwr["station"="subway"]${near(6000)};nwr["railway"="station"]["subway"="yes"]${near(6000)};`
        + `node["railway"="subway_entrance"]${near(6000)};);out center;`,
    );
    const all = els.map((e) => ({ kind: e.tags?.railway, name: e.tags?.name, m: metres(home, at(e)), e }));
    const best = all.sort((a, b) => a.m - b.m)[0];
    if (best?.kind === "subway_entrance") {
      // An entrance often has no name, so borrow it from the closest station.
      const stations = all.filter((s) => s.kind !== "subway_entrance" && s.name);
      best.name = stations.sort((a, b) => metres(at(best.e), at(a.e)) - metres(at(best.e), at(b.e)))[0]?.name;
    }
    if (best) best.name ??= "Nearest";
    if (!best) return { answer: "No metro station within 6 km", minutes: null, source };
    return {
      answer: `${best.name} station, about ${walk(best.m)} minute${walk(best.m) === 1 ? "" : "s"} on foot`,
      station: best.name, minutes: walk(best.m), straight_line_metres: Math.round(best.m), source,
    };
  }
  if (id === "food_shops") {
    const els = await overpass(`nwr["shop"~"^(supermarket|convenience|greengrocer)$"]${near(500)};out center;`);
    return { answer: `${els.length} food shops within 500 metres`, count: els.length, source };
  }
  if (id === "loud_roads") {
    const els = await overpass(
      `(way["highway"~"^(motorway|trunk)$"]["tunnel"!="yes"]${near(800)};way["railway"="rail"]["tunnel"!="yes"]${near(800)};);out geom;`,
    );
    const m = Math.min(...els.flatMap((e) => (e.geometry ?? []).map((g) => metres(home, g))));
    return Number.isFinite(m)
      ? { answer: `Nearest loud road or railway is about ${Math.round(m / 10) * 10} metres away`, metres: Math.round(m), source }
      : { answer: "No motorway or railway within 800 metres", metres: null, source };
  }
  throw new Error("no such fact");
}
