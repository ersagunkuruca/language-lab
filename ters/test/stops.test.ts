// A stop ends the run with its reason, and no handler in the program gets
// it (SPEC §8.4, L221): an overflow and a `stop with` inside a handler of
// Abort stop on the evaluator and in compiled JavaScript alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { makeRunner, runMain } from "../src/lang/run.ts";
import { ABORT_OP, S } from "../src/lang/std.ts";
import { B } from "../src/prelude.ts";
import { session } from "./text-session.ts";


async function underHandler(inner: (k: Lang) => Id, why: RegExp) {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.handle(inner(k), [{ variant: ABORT_OP, names: ["why"], body: () => k.lit("caught") }])));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  assert.throws(() => runMain(code, info, main, { print: () => {}, names }), why);
  const defs = compiledDefs(code, info, names, ["main"]) as unknown as Record<string, () => unknown>;
  assert.throws(() => (typeof defs.main === "function" ? defs.main() : defs.main), why);
}

test("an overflow inside a handler of Abort still stops", () =>
  underHandler((k) => k.call(S.show, k.call(B.mul, k.lit(1e308), k.lit(10))), /too big for a Float64/));

test("a stop with a reason inside a handler of Abort still stops", () =>
  underHandler((k) => k.call(S.stop, k.lit("shapes differ")), /shapes differ/));

// A stop inside a function run backwards (SPEC §7.4, I2061). It ended the
// run as soon as the search looked at the arm that stops, though another
// gives an answer, and with a stack trace rather than the reason.
const TOLD = `if n = 0 then stop with("none here") else n`;
function program(body: string) {
  const { s, fill } = session();
  fill("told", ["n"], TOLD);
  fill("q", ["k"], body);
  const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const run = makeRunner(code, info, { print: () => {}, names }), q = code.defs.find((d) => names[d] === "q")!;
  const js = (compiledDefs(code, info, names, ["q"]) as unknown as Record<string, (k: unknown) => unknown>).q;
  return [(k: number) => [...run.call(run.value(q), k)][0], js];
}
test("a way that stops is no answer of a search, and the others are found", () => {
  for (const ask of program(`show(all(inverse((n) => told(n), 9))) ++ show(all(inverse((n) => told(n), k)))`)) assert.equal(ask(0), "[9][]");
  for (const ask of program(`show(all(inverse((v) => if v < 3 then v + told(k) else v + 0 * k, 9)))`)) assert.equal(ask(0), "[9]");
});
test("a stop every answer would go through ends the run with its reason", () => {
  for (const ask of program(`first(inverse((v) => v + told(k), 9), else 5)`)) {
    assert.equal(ask(1), 8);
    assert.throws(() => ask(0), /none here/);
  }
});

// A Float64 too big to hold stops where it is used, and one nothing uses
// never does (SPEC §3.3), in a search too (I2062): it took any way that
// made one for a way without an answer.
const BIG = "if k = 0 then as float64(1e200) else 2.0";
test("an overflow nothing uses loses no answer of a search", () => {
  for (const ask of program(`y = ${BIG}; show(all(inverse((v) => (b = [y * y]; v + length(b)), 9))) ++ show(all(inverse((v) => (b = (v, y * y); b.first), 9)))`)) assert.equal(ask(0), "[8][9]");
});
test("an overflow every answer would use stops the run, and on a way only tried it is no answer", () => {
  for (const ask of program(`y = ${BIG}; first(inverse((v) => v + (if y * y < 1.0 then 1 else 2), 9), else 5)`)) {
    assert.equal(ask(1), 7);
    assert.throws(() => ask(0), /too big for a Float64/);
  }
  for (const ask of program(`y = ${BIG}; show(all(inverse((v) => if v < 3 then (if y * y + 1.0 < 1.0 then 9 else 2) else v, 9)))`)) assert.equal(ask(0), "[9]");
});
