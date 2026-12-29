import { $, api, cityPhoto, el, follow, icon, post, practiceNote, price, txLink, usd } from "/kit.js";

const id = location.pathname.split("/")[2];
const sheet = $("#sheet");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = matchMedia("(max-width: 820px)").matches;
const { cheats, practice } = await api("info").catch(() => ({ cheats: [] }));
practiceNote(practice);

/* ---- the map: a globe that falls onto the home, then shows each fact ---- */
let map;
let kit; // the map module and library
let ready; // settles once the camera has landed, or never if there is no map
const shown = new Set();
const SIGNS = { metro_walk: "metro", train_walk: "metro", bus_walk: "metro", hospital: "hospital", park_walk: "tree", loud_roads: "rail" };
const side = () => (phone ? { top: 90, bottom: 60, left: 50, right: 50 } : { top: 130, bottom: 90, left: 90, right: Math.min(520, innerWidth * .43) + 90 });

async function openMap(home, over) {
  const here = [home.lon, home.lat];
  const jump = still || over; // a finished check has nothing to wait for
  const { openMap: make, pin, warm } = await import("/map.js");
  const made = await make("map", { center: jump ? here : [home.lon - 60, 24], zoom: jump ? 14 : 1.5, padding: side() });
  map = made.map;
  kit = { pin, maplibre: made.maplibre };
  new made.maplibre.Marker({
    element: pin({ text: home.own ? "Your home" : price(home.rent), photo: home.own ? null : `/homes/${home.id}-pin.jpg`, label: home.title }), anchor: "bottom",
  }).setLngLat(here).addTo(map);
  if (jump) return;
  // Let the globe finish drawing before it moves, but never wait long.
  const near = made.drawn.then(() => warm(map, home.lon, home.lat));
  await Promise.race([near, new Promise((done) => { setTimeout(done, 6000); })]);
  map.flyTo({ center: here, zoom: 14.2, duration: 5200, curve: 1.5, padding: side(), essential: true });
  await new Promise((done) => { map.once("moveend", done); });
}

async function showFact(home, s) {
  if (!s.to || shown.has(s.fact)) return;
  shown.add(s.fact);
  await ready;
  if (!map.isStyleLoaded()) await new Promise((done) => { map.once("idle", done); });
  const a = [home.lon, home.lat];
  const b = [s.to.lon, s.to.lat];
  const name = `line-${s.fact}`;
  const data = (end) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [a, end] } });
  map.addSource(name, { type: "geojson", data: data(a) });
  map.addLayer({ id: name, type: "line", source: name, layout: { "line-cap": "round" }, paint: { "line-color": "#3a66f0", "line-width": 6, "line-dasharray": [.2, 1.9] } });
  map.fitBounds(new kit.maplibre.LngLatBounds(a, a).extend(b), { padding: 60, maxZoom: 15.5, duration: still ? 0 : 1800 });
  const text = s.minutes ? `${s.minutes} min on foot` : `${Math.round(s.metres / 10) * 10} m away`;
  new kit.maplibre.Marker({ element: kit.pin({ text, sign: SIGNS[s.fact] ?? "pin" }), anchor: "bottom" }).setLngLat(b).addTo(map);
  if (still) { map.getSource(name).setData(data(b)); return; }
  const t0 = performance.now();
  const draw = (now) => {
    const p = Math.max(0, Math.min(1, (now - t0) / 1900));
    map.getSource(name).setData(data([a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p]));
    if (p < 1) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

/* ---- the sheet ---- */
const ANSWERS = { rent: "Rent it", fix_first: "Fix first", walk_away: "Walk away" };
const STATUS = {
  opening: "Locking the money", facts: "Buying facts", visiting: "Helper on the way", answering: "Writing the answer",
  done: "Checked", returned: "Money returned", stuck: "Stuck",
};
const part = {};
let tab = "plan";
let latest;
const fill = (node, ...kids) => { node.replaceChildren(...kids.flat().filter(Boolean)); };
const stop = (text) => String(text).replace(/[^.!?]$/, "$&.");
const stellar = (tx, words = "See it on Stellar") => (tx ? el("a", { class: "link", href: txLink(tx), target: "_blank", rel: "noopener" }, words) : null);
const busy = (words) => el("p", { class: "busy", role: "status" }, el("span", { class: "lens", "aria-hidden": "true" }), words);

function frame(v) {
  const h = v.home;
  document.title = `${h.title} · Peephole`;
  for (const n of ["answer", "money", "plan", "cheat", "receipts"]) part[n] = el("div", { role: n === "answer" ? "status" : null });
  part.plan.className = "plan"; part.cheat.className = "cheats"; part.receipts.className = "receipts";
  part.chip = el("span", { class: "chip" });
  part.hero = el("img", { src: h.own ? "/cities/lisbon.jpg" : `/homes/${h.id}-house.jpg`, alt: "" });
  if (h.own) part.hero.remove();
  const tabs = el("div", { class: "tabs", role: "tablist" }, [["plan", "The check"], ["receipts", "Receipts"], ["cheat", "Try to cheat it"]].map(([k, words]) =>
    el("button", { role: "tab", "data-tab": k, onclick: () => pickTab(k) }, words)));
  const back = el("a", { class: "round", href: "/", "aria-label": "Back to all homes" }, icon("left"));
  const top = h.own
    ? el("div", { style: "display:flex;justify-content:space-between;align-items:center" }, back, part.chip)
    : el("div", { class: "hero" }, part.hero, back, part.chip);
  const body = el("div", { class: "body", style: h.own ? "margin-top:0" : null }, h.own ? top : null,
    el("div", {}, el("div", { class: "namerow" }, el("h1", {}, h.title), h.rent ? el("b", {}, price(h.rent)) : null), el("p", { class: "where" }, v.needs)),
    part.answer, part.money, tabs, part.plan, part.receipts, part.cheat);
  fill(sheet, h.own ? null : top, body);
  pickTab(location.pathname.startsWith("/proof/") ? "receipts" : "plan");
}
function pickTab(k) {
  tab = k;
  for (const b of sheet.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === k));
  for (const n of ["plan", "receipts", "cheat"]) part[n].hidden = n !== k;
  if (latest) paint(latest);
}

function money(v) {
  const m = v.money;
  const over = v.status === "done" || v.status === "returned";
  const left = m.budget - m.spentOnFacts - m.paidToHelper - m.fee;
  const rows = [["Facts", m.spentOnFacts, "#7fa3ff"], ["Helper", m.paidToHelper, "#ffc36b"], ["Our fee", m.fee, "#b8c3d4"], [over ? "Back to you" : "Not spent", left, "#ffffff"]];
  if (!part.money.firstChild) {
    fill(part.money, el("div", { class: "money" }, el("div", { class: "line" }, el("p", { class: "big num" }), el("p", { class: "what" })),
      el("div", { class: "bar", "aria-hidden": "true" }, rows.map(([, , c]) => el("i", { style: `background:${c}` }))), el("dl")));
  }
  $(".big", part.money).textContent = usd(left);
  $(".what", part.money).textContent = over ? "back in your pocket" : `left of ${usd(m.budget)}`;
  [...part.money.querySelectorAll(".bar i")].forEach((b, i) => { b.style.flexGrow = rows[i][1]; });
  fill($("dl", part.money), rows.map(([n, a, c]) => el("div", { style: `--k:${c}` }, el("dt", {}, n), el("dd", { class: "num" }, usd(a)))));
}

function answer(v) {
  if (!v.answer || v.status !== "done" || part.answer.firstChild) return;
  const a = v.answer;
  const box = (title, items) => (items.length ? el("div", {}, el("h3", {}, title), el("ul", {}, items.map((x) => el("li", {}, x)))) : null);
  fill(part.answer, el("div", { class: `answer ${a.answer}` }, el("h2", {}, ANSWERS[a.answer]), el("p", { class: "head" }, stop(a.headline)),
    box("Why", a.because), box("Before you pay, ask", a.ask_landlord), box("Nobody checked", a.not_checked)));
  sheet.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
}

/* The check, as four plain steps. Each opens to show what happened. */
const seen = {}; // what each step showed last, so an open one is not redrawn for nothing
function stepCard(n, key, { title, thumb, chip, tone, state, inside }) {
  const print = JSON.stringify([title, chip, state, inside.print]);
  if (seen[key]?.print === print) return;
  const open = state === "now" || (seen[key]?.node.open ?? false);
  const node = el("details", { class: `step ${state === "later" ? "wait" : ""}`, open },
    el("summary", {}, thumb, el("span", { class: "name" }, el("small", {}, `Step ${n}`), el("strong", {}, title)), chip ? el("span", { class: `chip num ${tone ?? ""}` }, chip) : null),
    el("div", { class: "in" }, inside.kids().flat().filter(Boolean)));
  if (seen[key]) seen[key].node.replaceWith(node); else part.plan.append(node);
  seen[key] = { print, node };
}
const pic = (src) => el("img", { class: "thumb", src, alt: "" });
const sign = (name) => el("span", { class: "thumb" }, icon(name));
const cents = (n) => (n < 1 ? `${Math.round(n * 100)}¢` : usd(n));

function plan(v) {
  const of = (kind) => v.steps.filter((s) => s.kind === kind);
  const locked = of("locked")[0];
  const facts = of("fact");
  const skips = of("skip");
  const hired = of("hired")[0];
  const none = of("no_visit")[0];
  const settled = Boolean(hired || none || v.answer || v.status === "returned" || v.status === "stuck");
  const over = v.status === "done" || v.status === "returned" || v.status === "stuck";
  const last = v.steps.at(-1);

  stepCard(1, "lock", {
    title: "Lock your $30", thumb: sign("lock"), chip: locked ? "Locked" : null, tone: "good", state: locked ? "past" : "now",
    inside: { print: Boolean(locked), kids: () => (locked ? [el("p", {}, locked.text), stellar(locked.tx)] : [busy("Locking it on Stellar…")]) },
  });
  stepCard(2, "facts", {
    title: "Buy cheap facts", thumb: v.home.own ? sign("coins") : pic(cityPhoto(v.home.city)), chip: facts.length ? cents(v.money.spentOnFacts) : settled ? "None needed" : null,
    state: settled ? "past" : locked ? "now" : "later",
    inside: { print: [facts.length, skips.length, settled], kids: () => [
      facts.map((s) => el("div", { class: "fact" }, el("strong", {}, s.title), el("span", { class: "chip num" }, cents(s.cost)), el("p", {}, `${stop(s.text)} ${s.why ?? ""}`), stellar(s.tx))),
      settled ? null : locked ? busy("Choosing which facts are worth buying…") : el("p", {}, "The AI looks at what you need and buys only the facts that could change the answer."),
      skips.length ? el("details", { class: "skipped" }, el("summary", {}, `${skips.length} it chose not to buy`), el("ul", {}, skips.map((s) => el("li", {}, s.text)))) : null,
    ] },
  });
  const paid = v.checks.filter((c) => c.state === "paid");
  stepCard(3, "visit", {
    title: none ? "No visit needed" : "Send someone to look", thumb: v.home.own ? sign("person") : pic(`/homes/${v.home.id}.jpg`),
    chip: none ? "$0 spent" : hired ? `${paid.length} of ${v.checks.length} photos` : null, tone: none ? "good" : null,
    state: v.status === "visiting" ? "now" : settled ? "past" : "later",
    inside: { print: [v.status === "visiting", paid.length, v.checks.map((c) => c.tries.length), v.checks.map((c) => c.state)], kids: () => [
      none ? el("p", {}, none.text) : hired ? el("p", {}, stop(hired.text)) : el("p", {}, "Only if the facts look good. A local helper takes the photos you need."),
      v.status === "visiting" ? helper(v) : null,
      paid.length ? el("div", { class: "shots" }, paid.map((c) => { const t = c.tries.at(-1); return el("figure", {}, el("img", { src: `/photos/${t.photo}`, alt: t.sees, loading: "lazy" }), el("figcaption", {}, t.note, t.sample ? " (sample photo)" : "")); })) : null,
    ] },
  });
  stepCard(4, "end", {
    title: over && v.status !== "done" ? "Money back to you" : "Your answer and change", thumb: sign("check"), chip: v.status === "done" ? usd(v.money.change) : null, tone: "good",
    state: v.status === "answering" ? "now" : over ? "past" : "later",
    inside: { print: v.status, kids: () => (v.status === "answering" ? [busy("Writing your answer…")]
      : over ? [el("p", {}, last.text), stellar(last.tx)] : [el("p", {}, "Rent it, fix first, or walk away. Whatever wasn't spent comes back in the same moment.")]) },
  });
}

function helper(v) {
  const link = `${location.origin}/visit/${v.helperKey}`;
  const copy = el("button", { class: "pill light wide", onclick: async () => {
    await navigator.clipboard.writeText(link).then(() => { copy.textContent = "Copied"; }, () => { copy.textContent = link; });
  } }, "Copy link for a phone");
  return el("div", { class: "play" }, el("h2", { style: "font-size:23px" }, "Now play the helper"),
    el("p", { class: "code num" }, String(v.code)),
    el("p", {}, "Every photo must show this number on paper. It was made when the helper was hired, so an old photo can't have it."),
    el("a", { class: "pill wide", href: `/visit/${v.helperKey}`, target: "_blank" }, "Open the helper's screen"), copy);
}

const NAMES = {
  locked: "You locked $30", hired: "Helper hired", photo: "Photo received", rejected: "Photo turned down",
  done: "Answer saved, change returned", returned: "Money returned",
};
let sealed; // the check that the saved report was never edited
function receipts(v) {
  if (tab !== "receipts") return;
  const list = v.steps.filter((s) => s.tx);
  const print = `${list.length}${sealed?.ok}`;
  if (part.receipts.dataset.print === print) return;
  part.receipts.dataset.print = print;
  fill(part.receipts, el("p", { class: "note" }, "Every payment is public. Tap one to see it on Stellar."),
    sealed ? el("div", { class: `sealed ${sealed.ok ? "" : "no"}` }, icon(sealed.ok ? "lock" : "close"), el("p", {}, sealed.ok
      ? "This answer is sealed. Your browser just compared it with the copy locked on Stellar, and nothing was changed."
      : "This answer does not match the copy locked on Stellar. Don't rely on it.")) : null,
    list.length ? list.map((s) => el("a", { href: txLink(s.tx), target: "_blank", rel: "noopener" },
      el("strong", {}, s.kind === "fact" ? `Paid ${cents(s.cost)} for a fact` : s.kind === "paid" ? `Paid the helper ${usd(s.cost)}` : NAMES[s.kind] ?? s.kind),
      el("small", {}, s.kind === "fact" ? s.title : s.text), icon("right"))) : el("p", {}, "Nothing yet. The first one appears in a few seconds."));
  if (v.report && !sealed) seal(v);
}
async function seal(v) {
  try {
    const { sha256 } = await api(`proof/${v.job}`);
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v.report.text));
    sealed = { ok: [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("") === sha256 };
    receipts(v);
  } catch { /* the receipts still stand on their own */ }
}

function cheat(v) {
  const over = v.status === "done";
  const print = `${Boolean(v.job)}${over}${v.status === "returned"}`;
  if (part.cheat.dataset.print === print) return;
  part.cheat.dataset.print = print;
  if (!v.job || v.status === "returned") { fill(part.cheat, el("p", {}, v.job ? "This check is closed. Start a new one to try." : "Ready as soon as the money is locked.")); return; }
  // "Take money from a finished job" only means something once it is finished.
  fill(part.cheat, el("p", { class: "note" }, "Each button makes the AI try to break the rules on this check. The live contract answers."),
    cheats.filter((c) => (c.id === "after") === over).map((c) => {
      const out = el("em", {});
      return el("button", { onclick: async () => {
        out.textContent = "Asking the live contract…";
        const r = await post(`jobs/${id}/cheat/${c.id}`, {}).catch((err) => ({ error: err.message }));
        out.textContent = r.error ?? (r.refused ? `Refused. ${r.reason}` : "This one is allowed right now.");
      } }, c.ask, out);
    }));
}

function paint(v) {
  latest = v;
  part.chip.textContent = v.answer && v.status === "done" ? ANSWERS[v.answer.answer] : STATUS[v.status] ?? "";
  money(v); answer(v); plan(v); receipts(v); cheat(v);
  for (const s of v.steps) if (s.kind === "fact") showFact(v.home, s);
}

try {
  const first = await api(`jobs/${id}`);
  ready = openMap(first.home, first.status === "done" || first.status === "returned").catch(() => {
    $("#map").remove();
    return new Promise(() => {});
  });
  frame(first);
  paint(first);
  if (location.pathname.startsWith("/proof/")) $(".tabs", sheet).scrollIntoView({ block: "start" });
  const end = follow(id, (v) => { paint(v); if (v.status === "done" || v.status === "returned") end(); });
} catch (err) {
  fill(sheet, el("div", { class: "pad", style: "display:grid;gap:16px" }, el("h1", {}, "We can't find that check"), el("p", {}, err.message), el("a", { class: "pill", href: "/" }, "See the homes")));
}
