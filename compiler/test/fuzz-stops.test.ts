// Work a pass moves, drops, repeats or joins, where that can be told (I3023):
// the evaluator, compiled JavaScript, C and WebAssembly print the same and
// stop at the same place. See fuzz-stops-programs.ts. SEED=n runs another
// program, KINDS=stop,overflow,… only those hazards, CASES=n so many cases;
// EVERY=n takes each place in turn with n hazards of each kind (SEED=1, 2, …
// its parts); TOGETHER=n puts n in one program;
// CASE=text runs the cases given, one a line; fuzz-stops-run.ts has more.

import { test } from "node:test";
import assert from "node:assert/strict";
import { skip } from "./c-harness.ts";
import { everyCase, stopCases } from "./fuzz-stops-programs.ts";
import { differing } from "./fuzz-stops-run.ts";

const given = process.env.CASE, seed = Number(process.env.SEED ?? 1), count = Number(process.env.CASES ?? 30), every = Number(process.env.EVERY ?? 0), together = Number(process.env.TOGETHER ?? 6), kinds = process.env.KINDS?.split(",");
test(`work that stops, overflows, misses, aborts, prints or runs on fuel, in places that may not do it (I3023, ${given ? "cases given" : `seed ${seed}`})`, { skip }, async () => {
  const cases = given ? given.split("\n").map((text) => ({ text, kind: "given" })) : (every ? everyCase(seed, count, every, kinds) : stopCases(seed, count, kinds));
  // A few at a time: how a program stores its lists, and so which passes
  // find something in a case, goes by all its cases.
  const differ: string[] = [], left: Record<string, number> = {};
  for (let i = 0; i < cases.length; i += together) differ.push(...await differing(cases.slice(i, i + together), `${given ? "given" : `seed ${seed}`} from ${i}`, left));
  assert.deepEqual(differ, []);
  // A target may say it can't compile a case, but not most of them.
  for (const [how, n] of Object.entries(left)) assert.ok(given || n <= cases.length / 2, `${how} left out ${n} of ${cases.length} cases`);
});
