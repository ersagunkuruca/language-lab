// Generated programs on every engine (C101, REVIEW-2026-11-02c §3): small
// random typed definitions over Float64, Int, Bool and List Int, built from
// the palette's own parts (arithmetic, comparisons, if, let, a match on a
// list, map with a closure, the prelude's list jobs), each shown as text.
// The evaluator's text is the meaning; compiled JavaScript, WebAssembly
// and C must give the same. The examples (examples-agree.test.ts, I111)
// only check what some example does; these reach the corners none does.
//
// Every definition goes into one program, so each engine builds once: a
// few seconds in all. SEED=n runs another set (the failing seed is in the
// message); FUZZ=n makes n definitions instead of 40.
//
// Prior art: Csmith (Yang, Chen, Eide and Regehr, "Finding and
// understanding bugs in C compilers", PLDI 2011), differential testing of
// one program across compilers; QuickCheck's generators of typed values
// (Claessen and Hughes, 2000).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { program } from "./fuzz-programs.ts";
import { HOLDS, INPUTS, compare } from "./fuzz-compare.ts";
import { shrunk } from "./fuzz-shrink.ts";

const COUNT = Number(process.env.FUZZ ?? 40);
// The seeds (T18b): SEED=n alone, or seed 1 and every seed kept in
// fuzz-seeds.json, a seed some night's run found a difference at (the
// Nightly runs the night's seed too). A kept seed stays until its bug is
// fixed and the definition that showed it has a test of its own. Until
// then it runs as a todo naming its row, so main stays green; SEED=n runs
// it as a test.
const kept = (JSON.parse(readFileSync(join(import.meta.dirname, "fuzz-seeds.json"), "utf8")) as { seeds: { seed: number; row: string }[] }).seeds;
const SEEDS: { seed: number; row?: string }[] = process.env.SEED ? [{ seed: Number(process.env.SEED) }] : [{ seed: 1 }, ...kept.filter((k) => k.seed !== 1)];

for (const { seed: SEED, row } of SEEDS) test(`generated programs: the evaluator, compiled JavaScript, WebAssembly and C give the same text (C101, seed ${SEED})`, row ? { todo: `kept until ${row}` } : {}, async () => {
  const p = program(SEED, COUNT, INPUTS.map(([, , xs]) => xs));
  assert.deepEqual(p.info.errors.map((e) => e.message), [], `seed ${SEED}`);
  const { differ, compared, unsupported, held } = await compare(p, SEED);
  console.log(`seed ${SEED}: JavaScript from the core IR compared ${compared}${unsupported.size ? `, skipped ${[...unsupported].join(", ")}` : ""}; ${held} of ${HOLDS} held decisions run`);
  // The first difference cut down (T18c), unless SHRINK=0.
  if ((differ[0]?.i ?? -1) >= 0 && process.env.SHRINK !== "0") console.log(await shrunk(p, differ[0], (q, i) => compare(q, SEED, [i]).then((c) => c.differ)));
  assert.deepEqual(differ.map((d) => d.text), []);
});
