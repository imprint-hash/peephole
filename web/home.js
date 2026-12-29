import { $, api, cityPhoto, el, icon, post, practiceNote, price } from "/kit.js";

const stage = $("#stage");
const rail = $("#rail");
const detail = $("#detail");
const sheet = $("#mapsheet");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = matchMedia("(max-width: 820px)");
const { homes, practice } = await api("info").catch((err) => {
  rail.append(el("p", { class: "oops", style: "padding:300px 5vw" }, err.message));
  return { homes: [] };
});
practiceNote(practice);
const list = [...homes, { id: "own" }];
const isOwn = (h) => h.id === "own";
const house = (h) => `/homes/${h.id}-house.jpg`;
let city = "All";
let near = 0; // the home facing you
let chosen = false; // true once one is open

/* ---- cards that slide, turn and sway like coats on a rail ---- */
const cards = list.map((h, i) => {
  const photo = isOwn(h) ? null : el("img", { src: house(h), alt: "", draggable: "false" });
  const node = el("button", {
    class: `card${isOwn(h) ? " own" : ""}`, "aria-label": isOwn(h) ? "Check your own home" : `${h.title}, ${h.city}, ${h.rent}`,
    onclick: (e) => { if (dragged && e.detail) return; if (!chosen || i !== near) open(i); }, onfocus: () => { if (!chosen) face(i); },
  },
  photo ?? el("span", { class: "orb" }, icon("plus")),
  isOwn(h) ? null : el("span", { class: "flag num" }, price(h.rent)),
  el("span", { class: "words" }, el("small", {}, isOwn(h) ? "Any address, anywhere" : h.city), el("strong", {}, isOwn(h) ? "Check your own home" : h.title),
    el("span", { class: "go" }, isOwn(h) ? "Start here" : "View details", el("span", {}, icon("right")))));
  rail.append(node);
  return { node, photo, h, x: 0, y: 0, c: 0, turn: 0, size: 1, sway: 0, vx: 0, vy: 0, vc: 0, vturn: 0, vsize: 0, vsway: 0, spin: 0, first: true };
});
const showing = () => cards.map((k, i) => i).filter((i) => isOwn(list[i]) || city === "All" || list[i].city === city);

let W = 300;
let H = 420;
let top = 230;
function measure() {
  top = $(".hello").getBoundingClientRect().bottom - stage.getBoundingClientRect().top + (phone.matches ? 6 : 14);
  H = Math.min(stage.clientHeight - top - (phone.matches ? 100 : 104), phone.matches ? 520 : 640);
  W = Math.min(H * .76, innerWidth * (phone.matches ? .68 : .3));
  rail.style.setProperty("--w", `${W}px`);
  rail.style.setProperty("--h", `${H}px`);
}

// Where every card wants to be, given which one faces you.
function places() {
  const ids = showing();
  const wide = stage.clientWidth;
  const gap = phone.matches ? 12 : Math.max(16, wide * .018);
  const slim = W * .6;
  const out = new Map();
  if (chosen) {
    const mid = phone.matches ? wide / 2 : wide * .27;
    const size = phone.matches ? Math.min(1, (stage.clientHeight * .36) / H) : Math.min(1.24, (stage.clientHeight - 170) / H);
    for (const i of ids) {
      const d = ids.indexOf(i) - ids.indexOf(near);
      out.set(i, d === 0
        ? { x: mid, y: phone.matches ? 66 : 96, turn: 0, size, c: 0 }
        : { x: mid + d * W * .46, y: stage.clientHeight * .24, turn: d < 0 ? 50 : -50, size: .62, c: 0 });
    }
    return out;
  }
  let at = 0;
  const middle = new Map();
  for (const i of ids) { const w = i === near ? W : slim; middle.set(i, at + w / 2); at += w + gap; }
  const total = at - gap;
  const roomy = total < wide - 40;
  const shift = roomy ? (wide - total) / 2 : wide / 2 - middle.get(near);
  for (const i of ids) out.set(i, { x: middle.get(i) + shift, y: top + (i === near ? 0 : H * .06), turn: i === near ? 0 : i < near ? 46 : -46, size: i === near ? 1 : .9, c: i === near ? 1 : 0 });
  return out;
}

const spring = (k, name, want, pull, drag) => { k[`v${name}`] = (k[`v${name}`] + (want - k[name]) * pull) * drag; k[name] += k[`v${name}`]; };
function step() {
  const spots = places();
  cards.forEach((k, i) => {
    const spot = spots.get(i);
    const hide = !spot;
    k.node.style.opacity = hide ? 0 : chosen && i !== near ? .28 : 1;
    k.node.style.pointerEvents = hide || (chosen && (i !== near || phone.matches)) ? "none" : "";
    k.node.tabIndex = hide || chosen ? -1 : 0;
    if (hide) return;
    if (k.first) { Object.assign(k, { x: spot.x + stage.clientWidth * .5, y: spot.y, first: false }); }
    const before = k.vx;
    spring(k, "x", spot.x, .03, .84);
    spring(k, "y", spot.y, .035, .8);
    spring(k, "c", spot.c, .05, .78);
    spring(k, "turn", spot.turn + k.spin, .035, .84);
    spring(k, "size", spot.size, .04, .8);
    // The bottom of the card lags behind the top, so it swings as it slides.
    k.vsway = (k.vsway - k.sway * .032 + (k.vx - before) * 1.05) * .955;
    k.sway = Math.max(-15, Math.min(15, k.sway + k.vsway));
    k.node.classList.toggle("on", chosen && i === near);
    k.node.style.zIndex = i === near ? 20 : 10 - Math.abs(i - near);
    k.node.style.setProperty("--c", Math.max(0, Math.min(1, k.c)).toFixed(2));
    k.node.style.transform = `translate3d(${(k.x - W / 2).toFixed(1)}px,${k.y.toFixed(1)}px,0) scale(${k.size.toFixed(4)}) rotateZ(${k.sway.toFixed(2)}deg) translateY(${H / 2}px) perspective(1300px) rotateY(${k.turn.toFixed(2)}deg) translateY(${-H / 2}px)`;
  });
}
const settle = () => { for (let i = 0; i < 500; i++) step(); };
if (!still) {
  let before = 0;
  let owed = 0;
  const tick = (now) => {
    owed = Math.min(owed + now - (before || now), 80);
    before = now;
    if (stage.dataset.view !== "map") for (; owed >= 16; owed -= 16) step();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const moved = () => { if (still) settle(); };
addEventListener("resize", () => { if (!chosen) measure(); moved(); });

function face(i) {
  if (i === near || !showing().includes(i)) return;
  near = i;
  moved();
}
const next = (by) => { const ids = showing(); return ids[(ids.indexOf(near) + by + ids.length) % ids.length]; };

/* mouse: the card under the cursor turns to you. Touch, drag and wheel: slide. */
let dragged = false;
let start = null;
let lastX = null;
rail.addEventListener("pointermove", (e) => {
  if (chosen) return;
  if (start) {
    const by = e.clientX - start.x;
    if (Math.abs(by) > 34) { dragged = true; start.x = e.clientX; const ids = showing(); const to = ids[ids.indexOf(near) + (by < 0 ? 1 : -1)]; if (to != null) face(to); }
    return;
  }
  if (e.pointerType !== "mouse") return;
  const spots = places();
  const mine = spots.get(near);
  if (lastX != null) cards[near].vsway += Math.max(-.5, Math.min(.5, (e.clientX - lastX) * .018));
  lastX = e.clientX;
  if (Math.abs(e.clientX - mine.x) < W * .54 || e.clientY < top || e.clientY > top + H) return;
  const closest = [...spots].sort((a, b) => Math.abs(a[1].x - e.clientX) - Math.abs(b[1].x - e.clientX))[0][0];
  face(closest);
});
rail.addEventListener("pointerdown", (e) => { dragged = false; start = { x: e.clientX }; });
addEventListener("pointerup", () => { start = null; });
addEventListener("pointercancel", () => { start = null; });
let wheel = 0;
rail.addEventListener("wheel", (e) => {
  if (chosen || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  e.preventDefault();
  wheel += e.deltaX;
  if (Math.abs(wheel) > 60) { const ids = showing(); const to = ids[ids.indexOf(near) + Math.sign(wheel)]; wheel = 0; if (to != null) face(to); }
}, { passive: false });

/* ---- one home, up close ---- */
function view(name) {
  stage.dataset.view = name;
  $("#map").hidden = name !== "map";
  detail.hidden = name !== "detail";
  if (name !== "map") sheet.hidden = true;
  for (const b of $("#dock").children) b.setAttribute("aria-pressed", String(b.dataset.view === name));
}

function open(i, picked) {
  if (near !== i && chosen) cards[i].vsway += 1.2;
  resetPhoto(cards[near]);
  near = i;
  chosen = true;
  if (city !== "All" && !isOwn(list[i]) && list[i].city !== city) setCity("All");
  view("detail");
  detail.replaceChildren(...(isOwn(list[i]) ? ownPanel(picked) : homePanel(list[i])));
  detail.scrollTop = 0;
  detail.style.animation = "none"; void detail.offsetWidth; detail.style.animation = "";
  $("h2", detail).focus({ preventScroll: true });
  moved();
}
function close() {
  resetPhoto(cards[near]);
  chosen = false;
  view("homes");
  measure();
  moved();
  cards[near].node.focus({ preventScroll: true });
}
addEventListener("keydown", (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName) || stage.dataset.view === "map") return;
  if (e.key === "Escape" && chosen) close();
  if (e.key === "ArrowRight") chosen ? open(next(1)) : face(next(1));
  if (e.key === "ArrowLeft") chosen ? open(next(-1)) : face(next(-1));
});

// Changing the picture turns the card right round, and swaps it at the edge.
function resetPhoto(k) { if (k.photo) k.photo.src = house(k.h); }
function swap(k, src) {
  if (still) { k.photo.src = src; return; }
  k.vturn += 9;
  setTimeout(() => { k.photo.src = src; }, 150);
  k.vsway += .8;
}

const closeButton = () => el("button", { class: "round", type: "button", "aria-label": "Back to all homes", onclick: close }, icon("close"));
const arrows = () => {
  const ids = showing();
  return [el("button", { class: "round", type: "button", "aria-label": "Previous home", onclick: () => open(next(-1)) }, icon("left")),
    el("span", { class: "num" }, `${ids.indexOf(near) + 1} / ${ids.length}`),
    el("button", { class: "round", type: "button", "aria-label": "Next home", onclick: () => open(next(1)) }, icon("right"))];
};

function gallery(h, onpick) {
  const all = [["The house", house(h)], ["Inside", `/homes/${h.id}.jpg`], [h.city, cityPhoto(h.city)]];
  const buttons = all.map(([name, src], n) => el("button", { type: "button", "aria-pressed": String(n === 0 && !!onpick), onclick: () => {
    if (!onpick) return;
    buttons.forEach((b, m) => b.setAttribute("aria-pressed", String(m === n)));
    onpick(src);
  } }, el("img", { src, alt: `${name}, ${h.title}` }), el("span", {}, name)));
  return el("div", { class: "shots" }, buttons);
}

async function go(button, oops, body) {
  const words = button.textContent;
  button.disabled = true;
  button.textContent = "Locking the money…";
  oops.textContent = "";
  try {
    const job = await post("jobs", body);
    location.href = `/job/${job.id}`;
  } catch (err) {
    oops.textContent = err.message;
    button.disabled = false;
    button.textContent = words;
  }
}

function homePanel(h) {
  const oops = el("p", { class: "oops", role: "alert" });
  const begin = el("button", { class: "pill", onclick: () => go(begin, oops, { home: h.id }) }, "Check it with $30");
  return [
    el("div", {}, el("div", { class: "namerow" }, el("h2", { tabindex: "-1" }, h.title), closeButton()),
      el("p", { class: "where" }, icon("pin"), `${h.city}. ${h.rent}, ${h.deposit} deposit`)),
    el("dl", { class: "tiles" }, h.tiles.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
    gallery(h, (src) => swap(cards[near], src)),
    el("div", {}, el("h3", {}, "The listing says"), el("p", {}, h.claims)),
    el("div", {}, el("h3", {}, "The renter needs"), el("p", {}, h.needs)),
    el("p", { class: "note" }, "Test money, no wallet or sign-up."),
    oops, el("div", { class: "acts" }, ...arrows(), begin),
  ];
}

/* ---- finding an address, used by the search bar and the own-home form ---- */
function finder(input, box, onpick, onfail) {
  let wait;
  const look = async () => {
    const q = input.value;
    if (q.trim().length < 4) { box.hidden = true; return; }
    try {
      const { places: found } = await api(`find?q=${encodeURIComponent(q)}`);
      if (q !== input.value) return;
      box.replaceChildren(...(found.length
        ? found.map((p) => el("button", { type: "button", onclick: () => { box.hidden = true; onpick(p); } }, p.label))
        : [el("p", { class: "note" }, "No match. Try just the street and city.")]));
      box.hidden = false;
    } catch (err) { onfail(err); }
  };
  input.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(look, 650); });
  return look;
}

function ownPanel(picked) {
  const oops = el("p", { class: "oops", role: "alert" });
  const box = el("div", { class: "places", hidden: true, style: "top:100%;margin-top:6px" });
  let place = picked ?? null;
  const address = el("input", { placeholder: "Street, city", autocomplete: "off", maxlength: "160" });
  address.value = place?.label ?? "";
  address.addEventListener("input", () => { place = null; });
  finder(address, box, (p) => { place = p; address.value = p.label; needs.focus(); }, (err) => { oops.textContent = err.message; });
  const needs = el("textarea", { maxlength: "400", placeholder: "I use a wheelchair, so I need a lift and no step at the door." });
  const claims = el("textarea", { maxlength: "600", placeholder: "Quiet two-bed, lift in the building, 5 minutes to the train." });
  const begin = el("button", { class: "pill" }, "Check it with $30");
  const form = el("form", { novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    if (!place) { oops.textContent = "Type the address, then pick it from the list."; address.focus(); return; }
    if (needs.value.trim().length < 8) { oops.textContent = "Tell us what this home must have."; needs.focus(); return; }
    go(begin, oops, { own: { address: place.label, city: place.city, lat: place.lat, lon: place.lon, needs: needs.value, claims: claims.value } });
  } },
  el("label", { class: "field", style: "position:relative" }, el("span", {}, "Where is it?"), address, box),
  el("label", { class: "field" }, el("span", {}, "What must it have?"), needs),
  el("label", { class: "field" }, el("span", {}, "What does the listing say? (optional)"), claims),
  el("p", { class: "note" }, "Test money, no sign-up. The AI writes the checks. If it wants a visit, you play the helper with your phone."),
  oops, el("div", { class: "acts" }, ...arrows(), begin));
  return [el("div", { class: "namerow" }, el("h2", { tabindex: "-1" }, "Check your own home"), closeButton()), form];
}

const q = $("#q");
$("#search-icon").append(icon("search"));
$("#search button").append(icon("right"));
const lookNow = finder(q, $("#places"), (p) => { q.value = ""; open(list.length - 1, p); },
  (err) => { $("#places").replaceChildren(el("p", { class: "oops" }, err.message)); $("#places").hidden = false; });
$("#search").addEventListener("submit", (e) => { e.preventDefault(); lookNow(); });
addEventListener("pointerdown", (e) => { if (!e.target.closest(".find")) $("#places").hidden = true; });

/* ---- cities and views ---- */
function setCity(name) {
  city = name;
  for (const b of $("#cities").children) b.setAttribute("aria-pressed", String(b.textContent === name));
  if (!showing().includes(near) || name !== "All") near = showing()[0];
  if (globe) flyToCity();
  moved();
}
$("#cities").append(...["All", ...new Set(homes.map((h) => h.city))].map((name) => el("button", { "aria-pressed": String(name === "All"), onclick: () => { if (chosen) close(); setCity(name); } }, name)));
$("#dock").append(
  el("button", { "data-view": "homes", "aria-pressed": "true", onclick: () => { view("homes"); measure(); } }, icon("home"), "Homes"),
  el("button", { "data-view": "map", "aria-pressed": "false", onclick: showMap }, icon("map"), "Map"),
  el("button", { "data-view": "own", "aria-pressed": "false", onclick: () => { view("homes"); measure(); open(list.length - 1); } }, icon("plus"), "Your own"));

addEventListener("load", () => { setTimeout(() => { import("/map.js"); import("/vendor/maplibre-gl.mjs"); }, 2500); });

/* ---- the globe, with a price and a photo on every home ---- */
let globe = null;
let opening = false;
let spinning = !still;
async function showMap() {
  view("map");
  if (globe) { globe.resize(); return; }
  if (opening) return;
  opening = true;
  const { openMap, pin, warm } = await import("/map.js");
  const wide = !phone.matches;
  const made = await openMap("map", { center: [-34, 38], zoom: wide ? 1.95 : 1.2 }).catch(() => null);
  if (!made) { sheet.replaceChildren(el("p", {}, "The map can't open in this browser. The homes are all still here.")); sheet.hidden = false; return; }
  globe = made.map;
  homes.forEach((h) => new made.maplibre.Marker({
    element: pin({ text: price(h.rent), photo: `/homes/${h.id}-pin.jpg`, label: `${h.title}, ${h.city}`, onclick: () => pick(h) }),
    anchor: h.id === "ajuda" ? "right" : h.id === "arroios" ? "left" : "bottom",
  }).setLngLat([h.lon, h.lat]).addTo(globe));
  for (const what of ["mousedown", "touchstart", "wheel"]) globe.on(what, () => { spinning = false; });
  // The world fades in whole, and only then starts to turn.
  await Promise.race([made.drawn, new Promise((done) => { setTimeout(done, 7000); })]);
  $("#map").classList.add("ready");
  for (const h of homes) warm(globe, h.lon, h.lat); // so every city is there when you fly to it
  const turn = () => {
    if (spinning && stage.dataset.view === "map") { const c = globe.getCenter(); globe.jumpTo({ center: [c.lng + .045, c.lat] }); }
    requestAnimationFrame(turn);
  };
  turn();
  if (city !== "All") flyToCity();
}
const flight = (to) => { spinning = false; globe.flyTo({ duration: still ? 0 : 3800, curve: 1.5, essential: true, ...to }); };
function flyToCity() {
  sheet.hidden = true;
  if (city === "All") { flight({ center: [-34, 38], zoom: phone.matches ? 1.2 : 1.95 }); return; }
  const mine = homes.filter((h) => h.city === city);
  const mean = (key) => mine.reduce((sum, h) => sum + h[key], 0) / mine.length;
  flight({ center: [mean("lon"), mean("lat")], zoom: 11.6 });
}
function pick(h) {
  near = list.indexOf(h);
  flight({ center: [h.lon, h.lat], zoom: 14.2, padding: phone.matches ? { bottom: 330 } : { left: 420 } });
  sheet.replaceChildren(
    el("div", {}, el("div", { class: "namerow" }, el("h2", {}, h.title), el("button", { class: "round", "aria-label": "Close", onclick: () => { sheet.hidden = true; } }, icon("close"))),
      el("p", { class: "where" }, icon("pin"), `${h.city}. ${h.rent}`)),
    gallery(h), el("button", { class: "pill wide", onclick: () => open(list.indexOf(h)) }, "View details", icon("right")));
  sheet.hidden = false;
  sheet.style.animation = "none"; void sheet.offsetWidth; sheet.style.animation = "";
}

measure();
moved();
document.fonts?.ready.then(() => { if (!chosen) measure(); moved(); });
const asked = new URLSearchParams(location.search).get("home");
if (asked && list.some((h) => h.id === asked)) open(list.findIndex((h) => h.id === asked));
