import { $, api, el, txLink } from "/kit.js";

const id = location.pathname.split("/")[2];
const root = $("#proof");
const print = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
  .map((b) => b.toString(16).padStart(2, "0")).join("");

try {
  const v = await api(`jobs/${id}`);
  if (!v.report) throw new Error("This check has no report yet.");
  const ledger = await api(`proof/${v.job}`);
  const box = el("div", { class: "match", role: "status" });
  const area = el("textarea", { class: "print", "aria-label": "The report", spellcheck: "false", oninput: check });
  area.value = v.report.text;
  async function check() {
    const mine = await print(area.value);
    const ok = mine === ledger.sha256;
    box.className = `match ${ok ? "yes" : "no"}`;
    box.replaceChildren(el("h2", {}, ok ? "This is the original report" : "This report was changed"),
      el("p", {}, "Fingerprint your browser just made"), el("p", { class: "sum" }, mine),
      el("p", {}, "Fingerprint saved on Stellar"), el("p", { class: "sum" }, ledger.sha256));
  }
  root.replaceChildren(
    el("h1", {}, "Was this report changed?"),
    el("p", {}, "When the AI finished, the report's fingerprint was saved on Stellar. Change even one letter below and it stops matching."),
    box, area,
    el("div", { style: "display:flex;flex-wrap:wrap;gap:10px" },
      el("button", { class: "pill quiet", onclick: () => { area.value = v.report.text; check(); } }, "Put it back"),
      el("a", { class: "pill quiet", href: txLink(v.report.tx), target: "_blank", rel: "noopener" }, "See it on Stellar"),
      el("a", { class: "pill", href: `/job/${v.id}` }, "Back to the check")));
  await check();
} catch (err) {
  root.replaceChildren(el("h1", {}, "No report to check"), el("p", {}, err.message), el("a", { class: "pill", href: "/" }, "Back to the doors"));
}
