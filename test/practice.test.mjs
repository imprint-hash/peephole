// Practice mode has to reach the same kind of answer as the real AI on the
// four sample homes, and must never pretend it can see.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MENU } from "../server/facts.mjs";
import { HOMES } from "../server/homes.mjs";
import * as ai from "../server/practice.mjs";

const home = (id) => HOMES.find((h) => h.id === id);
const fact = (id, over) => ({ id, answer: "a fact", ...over });

test("practice mode buys only the fact each renter needs", async () => {
  for (const [id, want] of [["arroios", "metro_walk"], ["ajuda", "metro_walk"], ["neukolln", "loud_roads"], ["kensington", "hospital"]]) {
    const plan = await ai.planFacts({ needs: home(id).needs, menu: MENU });
    assert.deepEqual(plan.buy.map((b) => b.id), [want], id);
    assert.equal(plan.skip.length, MENU.length - 1);
  }
});

test("practice mode sends nobody when a must-have is broken", async () => {
  const go = async (id, f) => (await ai.decideVisit({ needs: home(id).needs, facts: [f] })).visit;
  assert.equal(await go("ajuda", fact("metro_walk", { minutes: 33 })), false);
  assert.equal(await go("arroios", fact("metro_walk", { minutes: 4 })), true);
  assert.equal(await go("neukolln", fact("loud_roads", { metres: 90 })), false);
  assert.equal(await go("neukolln", fact("loud_roads", { metres: null })), true);
  assert.equal(await go("kensington", fact("hospital", { minutes: 12 })), true);
});

test("practice mode refuses an old number and any photo it cannot read", async () => {
  const look = (over) => ai.judgePhoto({ id: "tap", code: 6917, drawn: "6917", ...over });
  assert.equal((await look()).ok, true);
  assert.equal((await look({ drawn: "2488" })).ok, false);
  assert.equal((await look({ drawn: undefined })).ok, false);
  assert.equal((await look({ id: "c0" })).ok, false);
});

test("practice mode asks for repairs when a photo shows a problem", async () => {
  const { needs } = home("arroios");
  const facts = [fact("metro_walk", { minutes: 4 })];
  assert.equal((await ai.verdict({ needs, facts, photos: [{ finding: "problem", note: "Stains." }] })).answer, "fix_first");
  assert.equal((await ai.verdict({ needs, facts, photos: [{ finding: "good", note: "Fine." }] })).answer, "rent");
});
