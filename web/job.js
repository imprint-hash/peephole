import { $, api, el, follow, post, txLink, usd } from "/kit.js";

const id = location.pathname.split("/")[2];
const sheet = $("#sheet");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = matchMedia("(max-width: 820px)").matches;
const { cheats } = await api("info").catch(() => ({ cheats: [] }));

/* ---- the map: a globe that falls onto the home, then shows each fact ---- */
let maplibre;
let map;
let ready; // settles once the camera has landed, or never if there is no map
const shown = new Set();
const side = () => (phone ? { top: 70, bottom: 60, left: 50, right: 50 } : { top: 110, bottom: 90, left: 90, right: Math.min(500, innerWidth * .42) + 90 });

// The map code is big, so it loads on the side. The money and the steps never
// wait for it, and without it the sheet still tells the whole story.
async function openMap(home, over) {
  const here = [home.lon, home.lat];
  const jump = still || over; // a finished check has nothing to wait for
  maplibre = await import("/vendor/maplibre-gl.mjs");
  map = new maplibre.Map({
    container: "map", style: "https://tiles.openfreemap.org/styles/positron", attributionControl: false,
    center: jump ? here : [home.lon - 70, 20], zoom: jump ? 14 : 1.4, padding: side(),
  });
  map.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-left");
  map.on("style.load", () => map.setProjection({ type: "globe" }));
  await new Promise((done) => { map.on("load", done); });
  new maplibre.Marker({ element: el("div", { class: "pin" }, home.own ? "Your home" : home.rent.replace(" a month", "")), anchor: "left" }).setLngLat(here).addTo(map);
  if (jump) return;
  // Let the globe finish drawing before it moves, but never wait long.
  await Promise.race([new Promise((done) => { map.once("idle", done); }), new Promise((done) => { setTimeout(done, 4000); })]);
  map.flyTo({ center: here, zoom: 14, duration: 5200, curve: 1.5, padding: side(), essential: true });
  await new Promise((done) => { map.once("moveend", done); });
}

async function showFact(home, s) {
  if (!s.to || shown.has(s.fact)) return;
  shown.add(s.fact);
  await ready;
  const a = [home.lon, home.lat];
  const b = [s.to.lon, s.to.lat];
  const name = `line-${s.fact}`;
  const data = (end) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [a, end] } });
  map.addSource(name, { type: "geojson", data: data(a) });
  map.addLayer({ id: name, type: "line", source: name, layout: { "line-cap": "round" }, paint: { "line-color": "#1b66d2", "line-width": 5, "line-dasharray": [.2, 2] } });
  const box = new maplibre.LngLatBounds(a, a).extend(b);
  map.fitBounds(box, { padding: 40, maxZoom: 15.5, duration: still ? 0 : 1800 });
  const text = s.minutes ? `${s.minutes} min on foot` : `${Math.round(s.metres / 10) * 10} m away`;
  new maplibre.Marker({ element: el("div", { class: "pin spot" }, text), anchor: b[1] > a[1] ? "bottom" : "top" }).setLngLat(b).addTo(map);
  if (still) return map.getSource(name).setData(data(b));
  const t0 = performance.now();
  const draw = (now) => {
    const p = Math.min(1, (now - t0) / 1900);
    map.getSource(name).setData(data([a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p]));
    if (p < 1) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

/* ---- the sheet ---- */
const parts = {};
const slot = (name, node) => { parts[name].replaceChildren(...[node].flat().filter(Boolean)); };
const DOING = {
  opening: "Locking the money on Stellar", facts: "Deciding which facts are worth buying",
  visiting: "Waiting for the helper's photos", answering: "Writing your answer",
};
const TITLES = {
  locked: "Money locked", hired: "Helper hired", no_visit: "No visit needed", photo: "Photo in",
  paid: "Check passed, helper paid", rejected: "Photo turned down", done: "Change returned",
  returned: "Money returned", stuck: "Stuck",
};
const ANSWERS = { rent: "Rent it", fix_first: "Fix first", walk_away: "Walk away" };

function frame(v) {
  document.title = `${v.home.title} · Peephole`;
  for (const n of ["head", "answer", "money", "helper", "steps", "cheat", "links"]) parts[n] = el("section");
  sheet.replaceChildren(...Object.values(parts));
  slot("head", [el("h1", {}, v.home.title), el("p", { class: "note" }, v.needs)]);
}

function money(v) {
  const m = v.money;
  const over = v.status === "done" || v.status === "returned";
  const spent = m.spentOnFacts + m.paidToHelper + m.fee;
  const rows = [
    ["Facts", m.spentOnFacts, "#7fb0ff"], ["Helper", m.paidToHelper, "#f4c42f"], ["Our fee", m.fee, "#c9b3ff"],
    [over ? "Back to you" : "Not spent", m.budget - spent, "#ffffff"],
  ];
  if (!parts.money.firstChild) {
    slot("money", el("div", { class: "money" }, el("p", { class: "what" }), el("p", { class: "big num" }),
      el("div", { class: "bar", "aria-hidden": "true" }, rows.map(([, , c]) => el("i", { style: `background:${c}` }))), el("dl")));
  }
  $(".what", parts.money).textContent = over ? "Back in your pocket" : `Left of your ${usd(m.budget)}`;
  $(".big", parts.money).textContent = usd(m.budget - spent);
  [...parts.money.querySelectorAll(".bar i")].forEach((b, i) => { b.style.flexGrow = rows[i][1]; });
  $("dl", parts.money).replaceChildren(...rows.map(([n, a, c]) => el("div", { style: `--k:${c}` }, el("dt", {}, n), el("dd", { class: "num" }, usd(a)))));
}

let drawn = 0;
function steps(v) {
  if (!parts.steps.firstChild) slot("steps", [el("h2", {}, "What the AI did"), el("ol", { class: "steps" }), el("p", { class: "thinking", role: "status" })]);
  const list = $(".steps", parts.steps);
  for (; drawn < v.steps.length; drawn++) {
    const s = v.steps[drawn];
    if (s.kind === "skip") {
      let box = list.lastElementChild;
      if (!box?.classList.contains("skipped")) list.append(box = el("details", { class: "skipped" }, el("summary"), el("ul")));
      $("ul", box).append(el("li", {}, s.text));
      const n = $("ul", box).children.length;
      $("summary", box).textContent = `${n} fact${n === 1 ? "" : "s"} it chose not to buy`;
      continue;
    }
    list.append(el("li", { class: s.kind },
      el("strong", {}, s.title ?? TITLES[s.kind] ?? s.kind),
      s.cost ? el("span", { class: "chip num" }, s.cost < 1 ? `${Math.round(s.cost * 100)}¢` : usd(s.cost)) : el("span"),
      el("span", { class: "why" }, s.text.replace(/[^.!?]$/, "$&."), s.why ? ` ${s.why}` : ""),
      s.tx ? el("a", { class: "receipt", href: txLink(s.tx), target: "_blank", rel: "noopener" }, "See it on Stellar") : null));
    if (s.kind === "fact") showFact(v.home, s);
  }
  const doing = $(".thinking", parts.steps);
  const words = DOING[v.status];
  if (doing.dataset.now !== v.status) {
    doing.dataset.now = v.status;
    doing.replaceChildren(...(words ? [el("span", { class: "lens", "aria-hidden": "true" }), `${words}…`] : []));
  }
}

function helper(v) {
  if (v.status !== "visiting") return slot("helper", null);
  if (parts.helper.firstChild) return;
  const link = `${location.origin}/visit/${v.helperKey}`;
  const copy = el("button", { class: "pill quiet", onclick: async () => {
    await navigator.clipboard.writeText(link).then(() => { copy.textContent = "Copied"; }, () => { copy.textContent = link; });
  } }, "Copy link for a phone");
  slot("helper", el("div", { class: "helper" },
    el("h2", { style: "margin:0" }, "Now play the helper"),
    el("p", {}, "Every photo must show this number on paper. It was made on Stellar when the helper was hired, so an old photo can't have it."),
    el("p", { class: "code num" }, String(v.code)),
    el("a", { class: "pill", href: `/visit/${v.helperKey}`, target: "_blank" }, "Open the helper's screen"), copy));
}

function answer(v) {
  if (!v.answer || v.status !== "done" || parts.answer.firstChild) return;
  const a = v.answer;
  const box = (title, items) => (items.length ? el("div", {}, el("h3", {}, title), el("ul", {}, items.map((x) => el("li", {}, x)))) : null);
  const shots = v.checks.filter((c) => c.state === "paid").map((c) => {
    const t = c.tries.at(-1);
    return el("figure", {}, el("img", { src: `/photos/${t.photo}`, alt: t.sees, loading: "lazy" }),
      el("figcaption", {}, t.note, t.sample ? " (sample photo)" : ""));
  });
  slot("answer", el("div", { class: `answer ${a.answer}` },
    el("h1", { tabindex: "-1" }, ANSWERS[a.answer]), el("p", { style: "font-size:19px;font-weight:600" }, a.headline),
    box("Why", a.because), shots.length ? el("div", { class: "shots" }, shots) : null,
    box("Before you pay, ask", a.ask_landlord), box("Nobody checked", a.not_checked)));
  slot("links", el("div", { class: "links" },
    el("a", { class: "pill quiet", href: `/proof/${v.id}` }, "Check this report"), el("a", { class: "pill", href: "/" }, "Check another home")));
  sheet.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
}

function cheat(v) {
  const over = v.status === "done";
  if (!v.job || v.status === "returned" || parts.cheat.dataset.over === String(over)) return;
  parts.cheat.dataset.over = over;
  // "Take money from a finished job" only means something once it is finished.
  const buttons = cheats.filter((c) => (c.id === "after") === over).map((c) => {
    const out = el("em", {});
    const b = el("button", { onclick: async () => {
      out.textContent = "Asking the live contract…";
      const r = await post(`jobs/${id}/cheat/${c.id}`, {}).catch((err) => ({ error: err.message }));
      out.textContent = r.error ?? (r.refused ? `Refused. ${r.reason}` : "This one is allowed right now.");
    } }, c.ask, out);
    return b;
  });
  slot("cheat", [el("h2", {}, "Try to cheat it"), el("div", { class: "cheats" }, buttons),
    el("p", { class: "note", style: "margin-top:8px" }, "Each button asks the real contract, as the AI, to break its own rules on this job.")]);
}

try {
  const first = await api(`jobs/${id}`);
  frame(first);
  ready = openMap(first.home, first.status === "done" || first.status === "returned").catch(() => {
    $("#map").remove();
    return new Promise(() => {});
  });
  const paint = (v) => { money(v); helper(v); steps(v); answer(v); cheat(v); };
  paint(first);
  const stop = follow(id, (v) => { paint(v); if (v.status === "done" || v.status === "returned") stop(); });
} catch (err) {
  sheet.replaceChildren(el("h1", {}, "We can't find that check"), el("p", {}, err.message), el("a", { class: "pill", href: "/" }, "Back to the doors"));
}
