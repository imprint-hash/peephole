import { $, api, el, follow, txLink, usd } from "/kit.js";

const key = location.pathname.split("/")[2];
const root = $("#visit");
// Where the blank paper sits in each sample photo (1200 x 900).
const PAPER = { tap: [234, 395, 60, -.03], damp: [253, 684, 62, .02], lock: [364, 348, 92, -.01] };
const busy = new Map(); // check id -> picture being looked at
const oops = new Map();
let view;

const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const toJpg = (canvas) => new Promise((ok) => canvas.toBlob(ok, "image/jpeg", .88));

async function sample(id, code) {
  const img = await load(`/samples/${id}.jpg`);
  const c = el("canvas", { width: "1200", height: "900" });
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0, 1200, 900);
  const [x, y, size, turn] = PAPER[id];
  await document.fonts.load(`700 ${size}px Urbanist`).catch(() => {});
  g.translate(x, y); g.rotate(turn);
  g.font = `700 ${size}px Urbanist, sans-serif`;
  g.fillStyle = "#20254f"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(String(code), 0, 0);
  return toJpg(c);
}

// Phone photos are huge, so shrink them. This also drops the hidden location.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await load(url);
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el("canvas", { width: String(Math.round(img.naturalWidth * k)), height: String(Math.round(img.naturalHeight * k)) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await toJpg(c);
  } catch { throw new Error("We could not open that picture. Try a JPG or PNG."); } finally { URL.revokeObjectURL(url); }
}

async function send(check, make, number) {
  oops.delete(check.id);
  try {
    const blob = await make();
    busy.set(check.id, URL.createObjectURL(blob));
    draw();
    view = await api(`jobs/${view.id}/photo/${check.id}`, {
      method: "POST", body: blob,
      headers: { "content-type": "image/jpeg", "x-helper-key": key, ...(number ? { "x-sample": "1", "x-sample-number": String(number) } : {}) },
    });
  } catch (err) { oops.set(check.id, err.message); }
  busy.delete(check.id);
  draw();
}

function card(c, open) {
  const t = c.tries.at(-1);
  const pic = busy.get(c.id);
  const pay = usd(7);
  const kids = [el("div", { class: "head" }, el("h2", {}, c.ask), el("span", { class: `chip ${c.state === "paid" ? "good" : ""}` }, c.state === "paid" ? `Paid ${pay}` : pay))];
  if (pic) kids.push(el("div", { class: "lookbox busy" }, el("img", { src: pic, alt: "Your photo" })));
  else if (t) kids.push(el("img", { src: `/photos/${t.photo}`, alt: t.sees ?? "Your photo" }));
  if (c.state === "paid") kids.push(el("p", {}, t.note), el("a", { class: "receipt", href: txLink(t.tx), target: "_blank", rel: "noopener" }, "See your pay on Stellar"));
  if (open && !pic) {
    if (["rejected", "unread"].includes(t?.state)) kids.push(el("p", { class: "oops", role: "alert" }, t.again));
    if (oops.has(c.id)) kids.push(el("p", { class: "oops", role: "alert" }, oops.get(c.id)));
    const input = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: () => input.files[0] && send(c, () => shrink(input.files[0])) });
    const take = el("button", { class: "pill wide", onclick: () => input.click() }, "Take the photo");
    const acts = [input];
    if (PAPER[c.id]) {
      acts.push(el("button", { class: "pill wide", onclick: () => send(c, () => sample(c.id, view.code), view.code) }, "Use a sample photo"),
        el("button", { class: "pill light wide", onclick: () => { const old = 1000 + ((view.code + 3571) % 9000); send(c, () => sample(c.id, old), old); } }, "Cheat: send an old photo"));
      take.classList.add("light");
    }
    acts.push(take);
    kids.push(el("div", { class: "acts" }, acts));
  }
  return el("section", { class: `card ${!open && c.state !== "paid" ? "later" : ""}` }, kids);
}

function draw() {
  const v = view;
  $("#earned").textContent = `Earned ${usd(v.money.paidToHelper)}`;
  if (v.status !== "visiting") {
    const over = v.checks.every((c) => c.state === "paid");
    return root.replaceChildren(
      el("h1", {}, over ? `All done. You earned ${usd(v.money.paidToHelper)}.` : "This visit isn't open."),
      el("p", {}, over ? "Your pay landed as each photo passed. The renter is getting their answer now." : "The money may still be locking, or the job is finished."),
      el("a", { class: "pill", href: `/job/${v.id}` }, "See the renter's screen"), ...v.checks.filter((c) => c.state === "paid").map((c) => card(c, false)));
  }
  const next = v.checks.findIndex((c) => c.state !== "paid");
  root.replaceChildren(
    el("div", { class: `front ${v.home.own ? "bare" : ""}` }, v.home.own ? null : el("img", { src: `/homes/${v.home.id}-house.jpg`, alt: "" }),
      el("div", {}, el("h1", {}, v.home.title), el("p", {}, "You're the local helper. You're paid the moment each photo passes."))),
    el("div", { class: "number" }, el("span", {}, "Write this on paper and keep it in every photo"), el("b", { class: "num" }, String(v.code))),
    ...v.checks.map((c, i) => card(c, i === next)));
}

try {
  view = await api(`helper/${key}`);
  draw();
  const stop = follow(view.id, (v) => {
    const same = JSON.stringify([v.status, v.checks]) === JSON.stringify([view.status, view.checks]);
    view = v;
    if (!same && !busy.size) draw();
    if (v.status === "done" || v.status === "returned") stop();
  });
} catch (err) {
  root.replaceChildren(el("h1", {}, "We can't find that visit"), el("p", {}, err.message), el("a", { class: "pill", href: "/" }, "Go to Peephole"));
}
