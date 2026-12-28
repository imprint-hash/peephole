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
  href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700;12..96,800&family=Instrument+Sans:wght@400;500;600;700&display=swap",
}));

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
export function follow(id, onView) {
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
