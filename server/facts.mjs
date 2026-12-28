// The fact seller. It answers "402 Payment Required" until the contract has
// paid for that exact request, then returns real OpenStreetMap data.
import crypto from "node:crypto";
import fs from "node:fs";

export const MENU = [
  { id: "metro_walk", price: 0.02, name: "Walk to the nearest metro", detail: "Nearest metro station and the walking time" },
  { id: "food_shops", price: 0.01, name: "Food shops nearby", detail: "Supermarkets and grocers within 500 metres" },
  { id: "train_walk", price: 0.02, name: "Walk to the nearest train", detail: "Nearest railway station and the walking time" },
  { id: "bus_walk", price: 0.01, name: "Walk to the nearest bus or tram", detail: "Nearest bus or tram stop and the walking time" },
  { id: "park_walk", price: 0.01, name: "Walk to the nearest park", detail: "Nearest park and the walking time" },
  { id: "hospital", price: 0.01, name: "Nearest hospital", detail: "Nearest hospital and how far it is" },
  { id: "loud_roads", price: 0.01, name: "Loud roads and railways", detail: "Distance to the nearest motorway, trunk road or railway" },
];

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

// Map answers are kept on disk, so a map outage does not stop repeat visits.
const KEEP = new URL("facts-cache.json", new URL(process.env.PEEPHOLE_DATA ?? "../data/", import.meta.url));
const cache = new Map(fs.existsSync(KEEP) ? JSON.parse(fs.readFileSync(KEEP, "utf8")) : []);
function remember(query, found) {
  if (cache.size >= 400) cache.delete(cache.keys().next().value);
  cache.set(query, found);
  fs.writeFile(KEEP, JSON.stringify([...cache]), () => {});
}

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
  const ask = async (url) => {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "peephole-demo/0.1" },
      body: `data=${encodeURIComponent(`[out:json][timeout:20];${query}`)}`,
      signal: AbortSignal.timeout(22_000),
    });
    if (!r.ok) throw new Error(`map service said ${r.status}`);
    const j = await r.json();
    if (j.remark) throw new Error("map service ran out of time");
    return j.elements;
  };
  for (let round = 1; ; round++) {
    try {
      const found = await Promise.any(MIRRORS.map(ask));
      remember(query, found);
      return found;
    } catch (err) {
      if (round === 2) throw new Error("The map service is not answering.", { cause: err });
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

const at = (e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon });

const PLACES = {
  train_walk: { what: "railway station", reach: 6000, tags: ['["railway"="station"]["station"!="subway"]'] },
  bus_walk: { what: "bus or tram stop", reach: 2000, tags: ['["highway"="bus_stop"]', '["railway"="tram_stop"]'] },
  park_walk: { what: "park", reach: 3000, tags: ['["leisure"="park"]'] },
  hospital: { what: "hospital", reach: 8000, tags: ['["amenity"="hospital"]'] },
};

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
      station: best.name, minutes: walk(best.m), straight_line_metres: Math.round(best.m), to: at(best.e), source,
    };
  }
  if (PLACES[id]) {
    const { what, tags, reach } = PLACES[id];
    const els = await overpass(`(${tags.map((x) => `nwr${x}${near(reach)};`).join("")});out center;`);
    const best = els.map((e) => ({ name: e.tags?.name, m: metres(home, at(e)), e })).filter((x) => Number.isFinite(x.m))
      .sort((a, b) => a.m - b.m)[0];
    if (!best) return { answer: `No ${what} within ${reach / 1000} km`, minutes: null, source };
    const mins = walk(best.m);
    return {
      answer: `${best.name ?? `Nearest ${what}`}, about ${mins} minute${mins === 1 ? "" : "s"} on foot`,
      station: best.name ?? null, minutes: mins, straight_line_metres: Math.round(best.m), to: at(best.e), source,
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
    const best = els.flatMap((e) => (e.geometry ?? []).map((g) => ({ g, m: metres(home, g), kind: e.tags?.railway ? "railway" : "main road" })))
      .sort((a, b) => a.m - b.m)[0];
    return best
      ? { answer: `Nearest ${best.kind} is about ${Math.round(best.m / 10) * 10} metres away`, metres: Math.round(best.m), to: { lat: best.g.lat, lon: best.g.lon }, source }
      : { answer: "No motorway or railway within 800 metres", metres: null, source };
  }
  throw new Error("no such fact");
}
