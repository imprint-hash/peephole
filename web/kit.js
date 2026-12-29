// Small shared helpers. Text is always set as text, never as HTML.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
// The web font loads on the side, so a slow connection never holds the page.
document.head.append(el("link", {
  rel: "stylesheet",
  href: "https://fonts.googleapis.com/css2?family=Urbanist:wght@500;600;700&display=swap",
}));

// Line icons, drawn here so nothing extra has to load.
const DRAW = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5", right: "M4 12h16M13 5l7 7-7 7", left: "M20 12H4M11 5l-7 7 7 7",
  home: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6", map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14", plus: "M12 5v14M5 12h14",
  pin: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 7.500a2.300 2.300 0 1 0 0 4.600 2.300 2.300 0 0 0 0-4.600",
  metro: "M7 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM5 11h14M8 17l-2 3M16 17l2 3M9 14h.01M15 14h.01",
  hospital: "M4 4h16v16H4zM12 8v8M8 12h8", rail: "M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8", tree: "M12 21v-6M12 3l6 8h-3l3 4H6l3-4H6z",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3", coins: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v8M14.500 9.500h-4a1.300 1.300 0 0 0 0 2.500h3a1.300 1.300 0 0 1 0 2.500h-4",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M5 20a7 7 0 0 1 14 0", check: "M5 12.500l4.500 4.500L19 7", close: "M6 6l12 12M18 6L6 18",
};
export function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "ico"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", DRAW[name] ?? DRAW.pin); s.append(p);
  return s;
}
export const cityPhoto = (city) => `/cities/${String(city).toLowerCase().replace(/[^a-z]/g, "")}.jpg`;
export const price = (rent) => String(rent).replace(" a month", "");

// Said plainly on screen whenever no real AI is behind the answers.
export const practiceNote = (on) => on && document.body.append(el("p", { class: "practice" }, "Practice mode: simple rules stand in for the AI. The contract and the map facts are real."));

export const $ = (s, root = document) => root.querySelector(s);
export const usd = (n) => `$${Number(n).toFixed(2)}`;
export const txLink = (hash) => `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(hash)}`;

export async function api(path, options = {}) {
  const r = await fetch(`/api/${path}`, options).catch(() => null);
  if (!r) throw new Error("We could not reach Peephole. Check your connection and try again.");
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? "Something went wrong on our side. Please try again.");
  return body;
}
export const post = (path, body) => api(path, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

// Live updates, with plain polling as the fallback when streams are blocked.
export function follow(id, show) {
  let most = 0; // a late, older update must never undo a newer one
  const onView = (v) => { if (v.steps.length >= most) { most = v.steps.length; show(v); } };
  let timer;
  let last = 0;
  const poll = async () => {
    const v = await api(`jobs/${id}`).catch(() => null);
    if (v) { last = Date.now(); onView(v); }
  };
  const live = new EventSource(`/api/jobs/${id}/live`);
  live.onmessage = (e) => { last = Date.now(); onView(JSON.parse(e.data)); };
  timer = setInterval(() => { if (Date.now() - last > 6000) poll(); }, 3000);
  return () => { live.close(); clearInterval(timer); };
}
