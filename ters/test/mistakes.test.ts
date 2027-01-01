// One ordinary mistake in a program that is otherwise right: what the
// checker says of it. Each was found by making one mistake at a time in
// the example programs: it was accepted, stopped the checker, or was said
// somewhere else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCall, type Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { ARITH, CONS, NIL, S } from "../src/lang/std.ts";

// The errors, each with the name of the definition or the input it is at.
const said = (build: (k: Lang) => void): string[] => {
  const k = new Lang();
  build(k);
  return infer(base(k.code), baseNames(k.names)).errors.map((e) => e.message);
};

test("an input left out is said when the one given is a number reached by name", () => {
  // turn = 2 · 3.14; turn · 220 with the 220 left out.
  const step = said((k) => k.define(k.def("wave"), k.let("turn", k.call(ARITH.mul, k.lit(2), k.lit(3.14)), (turn) => k.call(ARITH.mul, turn))));
  assert.deepEqual(step, ["multiply takes 2 inputs, given 1"]);
  // A definition that is a number.
  const named = said((k) => { const won = k.def("won"); k.define(won, k.lit(600)); k.define(k.def("over"), k.call(S.equal, k.x(won))); });
  assert.deepEqual(named, ["equal takes 2 inputs, given 1"]);
});

test("a pair given for two inputs is still both of them", () => {
  // Twice the pair, through a step: what it is twice of isn't a number.
  assert.deepEqual(said((k) => k.define(k.def("twice as long"), k.fn(["sides"], (sides) => k.let("longer", k.call(ARITH.mul, k.lit(2), sides), (longer) => k.call(ARITH.mul, longer))))), []);
  assert.deepEqual(said((k) => k.define(k.def("area"), k.fn(["sides"], (sides) => k.call(ARITH.mul, sides)))), []);
});

// The checker's later parts (units, what ends, what runs backwards) read a
// program that the first part has already found an error in.
test("a case given too few or too many inputs in a recursive function is said, not a crash", () => {
  for (const wrong of [(k: Lang, rest: Id) => k.call(CONS, rest), (k: Lang, rest: Id) => k.call(CONS, k.lit(1), rest, k.lit(5))]) {
    const got = said((k) => {
      // kept(xs): xs with each 0 left out, where one arm is written wrong,
      // and both, which ends because kept(t) is no longer than t.
      const kept = k.def("kept"), both = k.def("both");
      k.define(kept, k.fn(["xs"], (xs) => k.match(xs, [
        { variant: NIL, names: [], body: () => k.x(NIL) },
        { variant: CONS, names: ["h", "t"], body: ([h, t]) => k.if(k.call(S.equal, h, k.lit(0)), k.call(CONS, h, k.call(kept, t)), wrong(k, k.call(kept, t))) },
      ])));
      k.define(both, k.fn(["xs"], (xs) => k.match(xs, [
        { variant: NIL, names: [], body: () => k.lit(0) },
        { variant: CONS, names: ["h", "t"], body: ([, t]) => k.call(both, k.call(kept, t)) },
      ])));
    });
    assert.equal(got.length, 1, got.join("; "));
    assert.match(got[0], /^cons takes 2 inputs/);
  }
});

test("a name that points at nothing is said once, not a crash", () => {
  const gone = (k: Lang): Id => { const id = k.x(S.not); k.code.nodes[id] = { id, kind: "ref", target: "gone" }; return id; };
  const applied = (k: Lang, x: Id): Id => { const id = k.call(S.not, x), n = k.code.nodes[id]; if (isCall(n)) k.code.nodes[n.fn] = { id: n.fn, kind: "ref", target: "gone" }; return id; };
  const seconds = (k: Lang): Id => { const id = k.lit(2); k.code.nodes[id] = { id, kind: "lit", value: 2, unit: { s: 1 } }; return id; };
  const units = (part: (k: Lang, x: Id) => Id) => said((k) => k.define(k.def("p"), k.fn(["x"], (x) => k.call(ARITH.add, seconds(k), part(k, x)))));
  assert.deepEqual(units((k) => gone(k)), ["points at nothing"]);
  assert.deepEqual(units((k, x) => applied(k, x)), ["points at nothing"]);
  // In a relation, whose direction is worked out.
  for (const part of [gone, applied]) {
    const got = said((k) => { const d = k.def("double"); k.define(d, k.fn(["a", "b"], (a, b) => k.call(S.equal, b, part(k, a)))); k.results(d, "b"); });
    assert.equal(got[0], "points at nothing");
  }
});
