// Stands in for the model when there is no AI key. These are plain rules for
// the four sample homes, so anyone can run a whole job and watch the contract
// work. It cannot read a photo or a new address, and it says so.
const number = (text, pattern) => Number(pattern.exec(text)?.[1] ?? NaN);

// What each sample home's renter insists on, and the fact that settles it.
const MUSTS = [
  { fact: "metro_walk", asks: /metro/i, limit: /within a (\d+) minute/i, breaks: (f, n) => f.minutes == null || f.minutes > n, unit: "minute limit" },
  { fact: "hospital", asks: /hospital/i, limit: /within a (\d+) minute/i, breaks: (f, n) => f.minutes == null || f.minutes > n, unit: "minute limit" },
  { fact: "loud_roads", asks: /railway|motorway/i, limit: /at least (\d+) metres/i, breaks: (f, n) => f.metres != null && f.metres < n, unit: "metre limit" },
];
const mustsOf = (needs) => MUSTS.filter((m) => m.asks.test(needs));

function broken(needs, facts) {
  for (const m of mustsOf(needs)) {
    const fact = facts.find((f) => f.id === m.fact);
    const limit = number(needs, m.limit);
    if (fact && m.breaks(fact, limit)) return `${fact.answer}. That breaks the renter's ${limit} ${m.unit}.`;
  }
  return null;
}

export async function writeChecks() {
  return { usable: false, problem: "Practice mode only knows the four sample homes. Checking your own address needs the real AI.", checks: [] };
}

export async function planFacts({ needs, menu }) {
  const wanted = mustsOf(needs).map((m) => m.fact);
  return {
    buy: menu.filter((m) => wanted.includes(m.id)).map((m) => ({ id: m.id, reason: "The renter named this as a must-have." })),
    skip: menu.filter((m) => !wanted.includes(m.id)).map((m) => ({ id: m.id, reason: "The renter did not ask about it." })),
  };
}

export async function decideVisit({ needs, facts }) {
  const problem = broken(needs, facts);
  return problem
    ? { visit: false, reason: problem }
    : { visit: true, reason: "No bought fact breaks a must-have, so someone has to look inside." };
}

const SAMPLES = {
  tap: { sees: "A kitchen tap with the water running.", finding: "good", note: "The water runs." },
  damp: { sees: "A bathroom ceiling with dark stains and peeling paint.", finding: "problem", note: "There are dark, mold-like stains on the ceiling." },
  lock: { sees: "The inside of a front door with a lock and chain.", finding: "good", note: "The lock and chain look intact." },
};

// It cannot see, so it only accepts the sample photos, and it is told which
// number was drawn on them. The real AI is never given that hint.
export async function judgePhoto({ id, code, drawn }) {
  const known = SAMPLES[id];
  if (!known || !/^\d{4}$/.test(drawn ?? "")) {
    return { sees: "A photo practice mode cannot read.", codeOk: false, ok: false, finding: "unclear", note: "", again: "Practice mode can only judge the sample photos. Press \"Use a sample photo\"." };
  }
  const ok = drawn === String(code);
  return { ...known, codeOk: ok, ok, again: ok ? "" : `Write ${code} on a piece of paper and keep it in the photo.` };
}

export async function verdict({ needs, facts, photos }) {
  const problem = broken(needs, facts);
  const found = photos.filter((p) => p.finding === "problem");
  const base = { ask_landlord: [], not_checked: ["Who owns the home", "Anything outside the photos"] };
  if (problem) return { ...base, answer: "walk_away", headline: "A must-have is broken", because: [problem] };
  const seen = [...facts.map((f) => f.answer), ...photos.map((p) => p.note)];
  return found.length
    ? { ...base, answer: "fix_first", headline: "Fix this before you pay", because: seen, ask_landlord: found.map((p) => `Fix this first: ${p.note}`) }
    : { ...base, answer: "rent", headline: "Nothing found should stop you", because: seen };
}
