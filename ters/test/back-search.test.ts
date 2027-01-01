// Run's search for a function run backwards (editor/backSearch.ts, BACKLOG
// E127): cut short, it keeps the answers it found and says there may be
// more, so the page shows the first answer at once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Lang } from "../src/lang/dsl.ts";
import { base, baseNames, loadProgram } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { B } from "../src/prelude.ts";
import { PAIR_V } from "../src/lang/std.ts";
import { canGiveMore, searchBackwards } from "../../editor/backSearch.ts";
import { holdsOutside } from "../src/lang/relate.ts";

const inputs = (a: { values: Record<string, string> }) => Object.entries(a.values).filter(([k]) => k !== "out").map(([, v]) => v);

// The Fibonacci numbers with signs that take turns (1, 1, 0, 1, −1, 2, −3,
// 5, −8, 13, …): signed(a, b, k) = if k = 0 then a else signed(b, a − b,
// k − 1). They go both ways, so nothing tells the search a second answer
// can't come (fibFast's walk stops since L83b).
function signedFib() {
  const k = new Lang();
  const signed = k.def("signed"), fast = k.def("signedFib");
  k.define(signed, k.fn(["a", "b", "k"], (a, b, i) => k.if(k.equal(i, k.lit(0)), a, k.call(signed, b, k.call(B.sub, a, b), k.call(B.sub, i, k.lit(1))))));
  k.define(fast, k.fn(["n"], (n) => k.call(signed, k.lit(1), k.lit(1), n)));
  return { code: base(k.code), names: baseNames(k.names), fast };
}

test("cut short after the first answer, the search keeps it and says there may be more", () => {
  const { code, names, fast } = signedFib();
  // Found in a few steps; the search for a second one goes on for thousands.
  const steps = { n: 0 };
  const cut = searchBackwards(code, fast, { out: 13 }, names, () => ++steps.n > 400);
  assert.equal(cut.cut, true);
  assert.equal(cut.error, undefined);
  assert.deepEqual(cut.answers.map(inputs), [["9"]]);
});

test("a search that ends on its own isn't cut", () => {
  const k = new Lang();
  const twice = k.def("twice");
  k.define(twice, k.fn(["x"], (x) => k.call(B.add, x, x)));
  const r = searchBackwards(base(k.code), twice, { out: 8 }, baseNames(k.names), () => false);
  assert.equal(r.cut, undefined);
  assert.deepEqual(r.answers.map(inputs), [["4"]]);
});

// What the search can't do is told apart from what the program does wrong,
// so Run says it in its own words (I9100).
test("a function from outside, and a search too deep, are told apart from a fault", () => {
  const k = new Lang();
  const twice = k.def("twice");
  k.define(twice, k.fn(["x", "y"], (x, y) => k.call(B.add, x, y)));
  const [code, names] = [base(k.code), baseNames(k.names)], x = (k.code.nodes[(k.code.nodes[twice] as { body: string }).body] as { params: string[] }).params[0];
  const other = () => 1, made = { tag: "record", fields: [1, { tag: "record", fields: [other] }] };
  // Only calling it stops the search (I2063).
  const calls = new Lang(), uses = calls.def("uses");
  calls.define(uses, calls.fn(["f", "y"], (f, y) => calls.call(f, y)));
  const f = (calls.code.nodes[(calls.code.nodes[uses] as { body: string }).body] as { params: string[] }).params[0];
  assert.equal(searchBackwards(base(calls.code), uses, { [f]: other, out: 8 }, baseNames(calls.names)).outside, true);
  assert.deepEqual([made, 3, { tag: "record", fields: [1, "a"] }].map(holdsOutside), [true, false, false]);
  const deep = searchBackwards(code, twice, { [x]: 3, out: 8 }, names, () => { throw new RangeError("Maximum call stack size exceeded"); });
  assert.equal(deep.deep, true);
  assert.equal(deep.outside, undefined);
});

// One that is only held is carried as it is, equal only to itself (I2063):
// crew's rank of is asked for a name on a floor whose idle workers hold one.
test("a function from outside that isn't called is carried along", () => {
  const k = new Lang();
  const kept = k.def("kept");
  k.define(kept, k.fn(["f", "y"], (f, y) => k.call(PAIR_V, f, k.call(B.add, y, k.int(1)))));
  const [code, names] = [base(k.code), baseNames(k.names)], [f] = (k.code.nodes[(k.code.nodes[kept] as { body: string }).body] as { params: string[] }).params;
  const one = () => 1, two = () => 1, pair = (g: unknown) => ({ tag: PAIR_V, fields: [g, 8] });
  const same = searchBackwards(code, kept, { [f]: one, out: pair(one) }, names);
  assert.deepEqual([same.error, same.answers.map((a) => inputs(a)[1])], [undefined, ["7"]]);
  const differs = searchBackwards(code, kept, { [f]: one, out: pair(two) }, names);
  assert.deepEqual([differs.error, differs.answers], [undefined, []]);
});

// "Give it more known ports" only where one can be given and still leave one
// to solve for (I9102).
test("a search out of steps asks for more known ports only where there are some", () => {
  const p = loadProgram(fileURLToPath(new URL("../examples/spacetime", import.meta.url))), names = p.pres.names;
  const speed = p.code.defs.find((d) => names[d] === "combined speed")!;
  const [, ball] = (p.code.nodes[(p.code.nodes[speed] as { body: string }).body] as { params: string[] }).params;
  const r = searchBackwards(p.code, speed, { [ball]: 0.6, out: 0.8823529411764706 }, names, () => false, infer(p.code, names, undefined, p.options));
  assert.equal(r.error, "Stopped searching: this direction may go on forever.");
  assert.deepEqual([1, 2].map((known) => canGiveMore(p.code, speed, known)), [true, false]);
});
