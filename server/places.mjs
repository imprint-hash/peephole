// Turns a typed address into a point on the map, using OpenStreetMap search.
// Its rules allow one search a second, so searches queue and are remembered.
const cache = new Map();
let line = Promise.resolve();

export function find(text) {
  const q = text.trim().replace(/\s+/g, " ").toLowerCase();
  if (cache.has(q)) return cache.get(q);
  const run = line.then(async () => {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", limit: "4", addressdetails: "1", "accept-language": "en" })}`, {
      headers: { "user-agent": "peephole-demo/0.1" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!r.ok) throw new Error(`address search said ${r.status}`);
    return (await r.json()).map((p) => ({
      label: p.display_name.slice(0, 160),
      city: p.address?.city ?? p.address?.town ?? p.address?.village ?? p.address?.state ?? p.address?.country ?? "",
      lat: Number(p.lat), lon: Number(p.lon),
    }));
  });
  line = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  cache.set(q, run);
  run.catch(() => cache.delete(q));
  return run;
}
