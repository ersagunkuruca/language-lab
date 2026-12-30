// Random questions asked backwards at one seed (backwards-questions.ts): no
// answer is wrong, and no search ends without one that is right. The Nightly
// asks for ten minutes at the night's seed and compares with the day before
// (backwards-reference.ts, I4004).
import assert from "node:assert/strict";
import { test } from "node:test";
import { askAll, question, worse, type Asked } from "./backwards-questions.ts";

test("random questions run backwards: every answer right, and one found wherever the search ends", () => {
  const seed = Number(process.env.SEED ?? 1);
  const { asked, wrong } = askAll(Array.from({ length: 40 }, (_, i) => question(seed, i)));
  assert.deepEqual(wrong, [], `seed ${seed}`);
  // Most are asked and end, or this would say nothing.
  assert.ok(asked.length >= 40 && asked.filter((a) => a.ended).length > asked.length / 2, `${asked.length} asked, ${asked.filter((a) => a.ended).length} ended`);
});

test("against an older search: a lost answer, one that no longer ends and a new claim are worse; more answers aren't", () => {
  const a = (what: string, solved: string[], ended = true, loose: string[] = []): Asked => ({ what, ended, solved, loose });
  const then = [a("lost", ["1", "2"]), a("ends", ["1"]), a("claims", []), a("more", ["1"], false), a("gone", ["1"])];
  const now = [a("lost", ["2"]), a("ends", ["1"], false), a("claims", [], true, ["_"]), a("more", ["1", "2"])];
  assert.deepEqual(worse(now, then).map((w) => `${w.what}: ${w.how}`), ["lost: no longer finds 1", "ends: no longer ends", "claims: now says any value will do in _"]);
});
