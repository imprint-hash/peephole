import { $, api, el, post } from "/kit.js";

const hall = $("#hall");
const rail = $("#rail");
const caption = $("#caption");
const panel = $("#panel");
const back = $("#back");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = matchMedia("(max-width: 820px)");

const { homes } = await api("info").catch((err) => {
  caption.append(el("p", { class: "oops" }, err.message));
  return { homes: [] };
});
const list = [...homes, { id: "own" }];
let near = 0; // the door the visitor is closest to
let chosen = -1;

const doors = list.map((h, i) => {
  const own = h.id === "own";
  const node = el("button", {
    class: `door${own ? " yours" : ""}`, role: "listitem", style: own ? "" : `--c:${/^#[0-9a-f]{6}$/i.test(h.door) ? h.door : "#555"}`,
    "aria-label": own ? "Your own home. Check any address." : `${h.title}, ${h.city}, ${h.rent}`,
    onclick: () => open(i), onfocus: () => { near = i; name(); },
  },
  el("span", { class: "frame" }),
  el("span", { class: "room" }, own ? null : el("img", { src: `/homes/${h.id}.jpg`, alt: "" })),
  el("span", { class: "leaf" }, el("span", { class: "eye" }), el("span", { class: "knob" }),
    own ? el("span", { class: "word" }, "Yours") : null,
    own ? null : el("span", { class: "tag" }, el("b", {}, h.rent.replace(" a month", "")))),
  el("span", { class: "spill" }));
  rail.append(node);
  return { node, open: 0, speed: 0, swing: 0, swingSpeed: 0, want: 0 };
});

function name() {
  const h = list[near];
  if (caption.dataset.id === h.id) return;
  caption.dataset.id = h.id;
  const own = h.id === "own";
  caption.replaceChildren(
    el("div", {}, el("h2", {}, own ? "Check your own home" : h.title),
      el("p", {}, own ? "Any address, anywhere. Say what matters to you." : `${h.city}. ${h.rent}.`)),
    el("button", { class: "pill", onclick: () => open(near) }, own ? "Open your door" : "Look inside"));
}

// Doors behave like real ones: they swing on a spring, and the key tag on
// the handle is a small pendulum pushed by the door.
let pointer = null;
function step() {
  doors.forEach((d, i) => {
    if (chosen >= 0) d.want = i === chosen ? 112 : 0;
    else if (pointer) {
      const r = d.node.getBoundingClientRect();
      const off = Math.abs(pointer.x - (r.left + r.width / 2)) / (r.width * 1.15);
      const tall = pointer.y > r.top - 60 && pointer.y < r.bottom + 60;
      d.want = tall && off < 1 ? 46 * (1 - off) ** .7 : 0;
    } else d.want = i === near ? 26 : 0;
    d.speed = (d.speed + (d.want - d.open) * .028) * .86;
    d.open += d.speed;
    d.swingSpeed = (d.swingSpeed - d.swing * .035 - d.speed * .55) * .955;
    d.swing += d.swingSpeed;
    const o = Math.max(0, d.open);
    d.node.style.setProperty("--open", o.toFixed(2));
    d.node.style.setProperty("--swing", `${Math.max(-38, Math.min(38, d.swing)).toFixed(2)}deg`);
    d.node.style.setProperty("--lit", Math.min(1, .5 + o / 90).toFixed(2));
  });
}
if (still) {
  const settle = () => { for (let i = 0; i < 400; i++) step(); };
  settle();
  hall.addEventListener("settle", settle);
} else {
  let before = 0;
  let owed = 0;
  const tick = (now) => {
    owed = Math.min(owed + now - (before || now), 60);
    before = now;
    for (; owed >= 16; owed -= 16) step();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

rail.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || chosen >= 0) return;
  pointer = { x: e.clientX, y: e.clientY };
  const gaps = doors.map((d) => { const r = d.node.getBoundingClientRect(); return Math.abs(pointer.x - r.left - r.width / 2); });
  near = gaps.indexOf(Math.min(...gaps));
  name();
});
rail.addEventListener("pointerleave", () => { pointer = null; });
rail.addEventListener("scroll", () => {
  if (chosen >= 0 || !phone.matches) return;
  const mid = innerWidth / 2;
  const gaps = doors.map((d) => { const r = d.node.getBoundingClientRect(); return Math.abs(mid - r.left - r.width / 2); });
  near = gaps.indexOf(Math.min(...gaps));
  name();
}, { passive: true });

function open(i, focus = true) {
  chosen = near = (i + list.length) % list.length;
  pointer = null;
  const node = doors[chosen].node;
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  const scale = Math.min((innerHeight * .74) / h, (innerWidth * .3) / w);
  const railBox = rail.getBoundingClientRect();
  node.style.setProperty("--ts", scale.toFixed(3));
  node.style.setProperty("--tx", `${(innerWidth * .27 - (railBox.left + node.offsetLeft + w / 2)).toFixed(0)}px`);
  node.style.setProperty("--ty", `${(innerHeight * .075).toFixed(0)}px`);
  doors.forEach((d, n) => { d.node.classList.toggle("on", n === chosen); d.node.tabIndex = -1; });
  hall.classList.add("in");
  back.hidden = false;
  panel.replaceChildren(...(list[chosen].id === "own" ? ownPanel() : homePanel(list[chosen])));
  panel.hidden = false;
  panel.style.animation = "none"; void panel.offsetWidth; panel.style.animation = "";
  if (focus) $("h2", panel)?.focus();
  if (still) hall.dispatchEvent(new Event("settle"));
  if (phone.matches) node.scrollIntoView({ inline: "center", block: "nearest" });
}

function close() {
  chosen = -1;
  hall.classList.remove("in");
  panel.hidden = true;
  back.hidden = true;
  doors.forEach((d) => { d.node.classList.remove("on"); d.node.tabIndex = 0; });
  doors[near].node.focus({ preventScroll: true });
  if (still) hall.dispatchEvent(new Event("settle"));
}
back.addEventListener("click", close);
addEventListener("keydown", (e) => {
  if (chosen < 0 || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key === "Escape") close();
  if (e.key === "ArrowRight") open(chosen + 1);
  if (e.key === "ArrowLeft") open(chosen - 1);
});

const arrows = () => [
  el("button", { class: "round", style: "background:#eef2f4", "aria-label": "Previous door", onclick: () => open(chosen - 1) }, "←"),
  el("button", { class: "round", style: "background:#eef2f4", "aria-label": "Next door", onclick: () => open(chosen + 1) }, "→"),
];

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
  const start = el("button", { class: "pill", onclick: () => go(start, oops, { home: h.id }) }, "Check it with $30");
  return [
    el("img", { class: "peek", src: `/homes/${h.id}.jpg`, alt: "" }),
    el("div", {}, el("h2", { tabindex: "-1" }, h.title), el("p", { class: "rent" }, `${h.city}. ${h.rent}, ${h.deposit} deposit.`)),
    el("div", {}, el("h3", {}, "The listing says"), el("p", {}, h.claims)),
    el("div", {}, el("h3", {}, "The renter says"), el("p", {}, h.needs)),
    el("p", { class: "note" }, "Test money. No wallet or sign-up. This home is invented, the map facts are real."),
    oops,
    el("div", { class: "row" }, start, ...arrows()),
  ];
}

function ownPanel() {
  const oops = el("p", { class: "oops", role: "alert" });
  const places = el("div", { class: "places", hidden: true });
  let picked = null;
  let wait;
  const address = el("input", {
    placeholder: "Street, city", autocomplete: "off", maxlength: "160", required: true,
    oninput: () => {
      picked = null;
      clearTimeout(wait);
      wait = setTimeout(search, 650);
    },
  });
  async function search() {
    const q = address.value;
    if (q.trim().length < 4) { places.hidden = true; return; }
    try {
      const found = (await api(`find?q=${encodeURIComponent(q)}`)).places;
      if (q !== address.value) return;
      places.replaceChildren(...(found.length
        ? found.map((p) => el("button", { type: "button", onclick: () => { picked = p; address.value = p.label; places.hidden = true; needs.focus(); } }, p.label))
        : [el("p", { class: "note", style: "padding:10px 14px" }, "No match. Try the street and city only.")]));
      places.hidden = false;
    } catch (err) { oops.textContent = err.message; }
  }
  const needs = el("textarea", { maxlength: "400", required: true, placeholder: "I use a wheelchair, so I need a lift and no step at the door." });
  const claims = el("textarea", { maxlength: "600", placeholder: "Quiet two-bed, lift in the building, 5 minutes to the train." });
  const start = el("button", { class: "pill" }, "Check it with $30");
  const form = el("form", {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      if (!picked) { oops.textContent = "Type an address, then pick it from the list."; address.focus(); return; }
      if (needs.value.trim().length < 8) { oops.textContent = "Tell us what matters to you in this home."; needs.focus(); return; }
      go(start, oops, { own: { address: picked.label, city: picked.city, lat: picked.lat, lon: picked.lon, needs: needs.value, claims: claims.value } });
    },
  },
  el("label", { class: "field" }, el("span", {}, "Where is it?"), address), places,
  el("label", { class: "field" }, el("span", {}, "What must it have?"), needs),
  el("label", { class: "field" }, el("span", {}, "What does the listing say? (optional)"), claims),
  oops, el("div", { class: "row" }, start, ...arrows().map((b) => (b.type = "button", b))));
  return [
    el("div", {}, el("h2", { tabindex: "-1" }, "Check your own home"),
      el("p", { class: "rent" }, "The AI writes the checks for you. If it wants a visit, you play the helper with your phone.")),
    form,
    el("p", { class: "note" }, "Test money, no sign-up. We look the address up on OpenStreetMap, and the AI reads what you type."),
  ];
}

name();
const asked = new URLSearchParams(location.search).get("door");
if (asked && list.some((h) => h.id === asked)) open(list.findIndex((h) => h.id === asked), false);
