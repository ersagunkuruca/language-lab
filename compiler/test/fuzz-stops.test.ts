// Work a pass moves, drops, repeats or joins, where that can be told (I3023):
// the evaluator, compiled JavaScript, C and WebAssembly print the same and
// stop at the same place. See fuzz-stops-programs.ts. SEED=n runs another
// program, KINDS=stop,overflow,… only those hazards, CASES=n so many cases;
// CASE=text runs the cases given, one a line; fuzz-stops-run.ts has more.

import { test } from "node:test";
import assert from "node:assert/strict";
import { skip } from "./c-harness.ts";
import { stopCases } from "./fuzz-stops-programs.ts";
import { differing } from "./fuzz-stops-run.ts";

const given = process.env.CASE, seed = Number(process.env.SEED ?? 1), count = Number(process.env.CASES ?? 30);
test(`work that stops, overflows, misses, aborts, prints or runs on fuel, in places that may not do it (I3023, ${given ? "cases given" : `seed ${seed}`})`, { skip }, async () => {
  const cases = given ? given.split("\n").map((text) => ({ text, kind: "given" })) : stopCases(seed, count, process.env.KINDS?.split(",") ?? ["stop", "overflow", "missing", "print"]);
  assert.deepEqual(await differing(cases, given ? "given" : `seed ${seed}`), []);
});
