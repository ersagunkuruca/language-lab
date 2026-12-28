// Holes found by the reviews (REVIEW.md, REVIEW-2026-10-22b.md,
// REVIEW-2026-10-26.md, REVIEW-2026-11-09.md, REVIEW-2026-12-07.md,
// REVIEW-2026-12-14.md, then REVIEW-2026-12-28.md).
// Each test states what
// *should* happen. One still open is marked todo, so it runs and reports
// without failing the suite; when a fix lands, the todo is dropped and the
// test guards it. The open one is the seventeenth review's ("R17"), at the
// end; every earlier one is fixed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { get, type Code, type Id, type NodeData } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { bodiesTyped, forgetLibraryChecks, infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY, RATIO_V as RATIO, RATIONAL_TYPE } from "../src/lang/library.ts";
import { relate } from "../src/lang/relate.ts";
import { makeRunner, runMain, showValue } from "../src/lang/run.ts";
import { CELL_OPS, COMPARE, CONS, INT_OPS, NIL, S, SET_V, SHOW_ANY } from "../src/lang/std.ts";
import { DIVERGE, showType } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";

function program(build: (k: Lang) => Id) {
  const k = new Lang();
  const main = build(k);
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  const run = () => { const out: string[] = []; runMain(code, info, main, { print: (s) => out.push(s) }); return out; };
  const effects = (d: Id) => { const t = info.typeOf.get(d); return t?.t === "fn" ? t.eff.effs : []; };
  return { k, code, info, main, run, effects };
}
const params = (code: Code, def: Id) => get(code, get(code, def, "def").body!, "lambda").params;
const add = (k: Lang, n: NodeData) => (k as unknown as { add: (n: NodeData) => Id }).add(n);

test("§1.1 a data type that contains a function of itself can loop without Diverge (Landin's knot)", () => {
  let apply = "";
  const p = program((k) => {
    const knot = k.type("knot", [], [["wrap", [["f", (self) => add(k, { kind: "tfun", params: [k.tref(self)], result: k.tref("type.number") })]]]]);
    apply = k.def("apply");
    k.define(apply, k.fn(["x"], (x) => k.match(x, [{ variant: knot.v.wrap, names: ["f"], body: ([f]) => k.call(f, x) }])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(S.show, k.call(apply, k.call(knot.v.wrap, apply))))));
    return main;
  });
  // Either the type is rejected, or something on the path carries Diverge.
  assert.ok(p.info.errors.length > 0 || p.effects(apply).includes(DIVERGE), "apply(wrap(apply)) never ends, and its type says it's total");
});

test("§1.1 every recursive call shrinks some argument, and it still never ends", () => {
  let ping = "";
  const p = program((k) => {
    ping = k.def("ping");
    k.define(ping, k.fn(["a", "b"], (a, b) => k.match(a, [
      { variant: NIL, names: [], body: () => k.match(b, [
        { variant: NIL, names: [], body: () => k.lit(0) },
        // b shrinks, a grows
        { variant: CONS, names: ["h", "u"], body: ([, u]) => k.call(ping, k.list(k.lit(0), k.lit(0)), u) },
      ]) },
      // a shrinks, b grows
      { variant: CONS, names: ["h", "t"], body: ([, t]) => k.call(ping, t, k.call(CONS, k.lit(0), k.call(CONS, k.lit(0), b))) },
    ])));
    return ping;
  });
  assert.ok(p.effects(ping).includes(DIVERGE), "ping([0], [0]) runs forever, and its type says it's total");
});

test("§1.1 naming the smaller piece with a dot shouldn't cost the totality proof", () => {
  let len = "";
  const p = program((k) => {
    len = k.def("length");
    k.define(len, k.fn(["xs"], (xs) => k.match(xs, [
      { variant: NIL, names: [], body: () => k.lit(0) },
      { variant: CONS, names: ["h", "t"], body: ([, t]) => k.let("rest", t, (r) => k.call(B.add, k.lit(1), k.call(len, r))) },
    ])));
    return len;
  });
  assert.ok(!p.effects(len).includes(DIVERGE));
});

test("§2.1 the evaluator can fold a list of ten thousand numbers", () => {
  const p = program((k) => {
    const total = k.def("total");
    k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
      { variant: NIL, names: [], body: () => k.lit(0) },
      { variant: CONS, names: ["h", "t"], results: [null, "r"], body: ([h], [, r]) => k.call(B.add, h, r!) },
    ])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(S.show, k.call(total, k.call(S.range, k.lit(10000)))))));
    return main;
  });
  assert.deepEqual(p.run(), ["49995000"]);
});

test("§1.2 derivative of a builtin passed as a value", () => {
  const p = program((k) => {
    const main = k.def("main");
    // A derivative may not exist (Choice), so it's asked for under `first`.
    k.define(main, k.thunk(() => k.call(S.print, k.call(S.first,
      k.thunk(() => k.call(S.show, k.call(k.call(S.derivative, B.sqrt), k.lit(4)))),
      k.thunk(() => k.lit("none"))))));
    return main;
  });
  assert.deepEqual(p.run(), ["0.25"]);
});

test("§1.2 a well-typed backwards solve must not throw NotInvertible at run time", () => {
  const p = program((k) => {
    const g = k.def("g");
    k.define(g, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(B.mul, x, k.lit(2))), k.thunk(() => k.lit(0)))));
    const [x] = params(k.code, g);
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() =>
      k.solve(g, { out: k.lit(6) }, { [x]: "x" }, (b) => b[x])))))));
    return main;
  });
  // Either the checker refuses it, or it runs. The checker refuses it now
  // (modes.ts): `first` waits until what its action uses is known, and
  // nothing gives x, so the search could only end with x unknown. It used
  // to run and print 0, an answer count that said nothing about why.
  assert.deepEqual(p.info.errors.map((e) => e.message), ["g can't be run this way: nothing gives x"]);
});

test("§1.3 equal on functions should be refused, not compare by identity", () => {
  const p = program((k) => {
    const main = k.def("main");
    const square = () => k.fn(["x"], (x) => k.call(B.mul, x, x));
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() =>
      k.if(k.call(S.equal, square(), square()), k.lit(1), k.call(S.fail))))))));
    return main;
  });
  assert.ok(p.info.errors.length > 0, "two copies of the same function compare unequal today");
});

// ---------------------------------------------------------------- the second review (REVIEW-2026-10-22b.md)

test("R2 §1.1 reading a formula that never ends is typed as if it may not end", () => {
  let spin = "";
  const p = program((k) => {
    spin = k.def("spin");
    k.define(spin, k.fn(["x"], (x) => k.call(spin, k.call(B.add, x, k.lit(1)))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.let("f", k.call(CELL_OPS.formula, k.thunk(() => k.call(spin, k.lit(0)))), (f) =>
      k.call(S.print, k.call(S.show, k.call(CELL_OPS.read, f))))));
    return main;
  });
  assert.ok(p.effects(spin).includes(DIVERGE));
  // main runs forever: read says Diverge, so its type does too.
  assert.ok(p.effects(p.main).includes(DIVERGE), "main reads a formula that never ends, and its type says it's total");
});

test("R2 §1.2 equal gives the same answer whether or not it goes through a generic function", () => {
  const p = program((k) => {
    const same = k.def("same");
    k.define(same, k.fn(["x", "y"], (x, y) => k.equal(x, y)));
    const main = k.def("main");
    const a = () => k.lit(1000000000000), b = () => k.lit(1000000000001);
    k.define(main, k.thunk(() => k.seq(
      k.call(S.print, k.call(SHOW_ANY, k.equal(a(), b()))),
      k.call(S.print, k.call(SHOW_ANY, k.call(same, a(), b()))))));
    return main;
  });
  assert.deepEqual(p.info.errors, []);
  // Today: ["true", "false"]. Inlining `same` changes the answer.
  const [direct, generic] = p.run();
  assert.equal(direct, generic);
});

test("R2 §1.2 run backwards, Ints still compare to within 1e-9", () => {
  const k = new Lang();
  const f = k.def("f");
  k.define(f, k.thunk(() => k.call(S.oneOf, k.list(k.int(1000000000001)))));
  const code = base(k.code);
  let steps = 0;
  const answers = [...relate(code, f, { out: 1000000000000 }, { spend: () => ++steps < 2000 })];
  // Forward, f() = 1000000000000 is false (equal on Int is exact since #78).
  assert.equal(answers.length, 0, "f() = 1000000000000 has an answer backwards");
});

test("R2 §2.1 running a one-item `one of` backwards ends", () => {
  const k = new Lang();
  const f = k.def("f");
  k.define(f, k.thunk(() => k.call(S.oneOf, k.list(k.lit(3)))));
  const code = base(k.code);
  for (const out of [3, 5]) {
    let steps = 0;
    // Without a budget this runs until memory runs out.
    [...relate(code, f, { out }, { spend: () => ++steps < 10000 })];
    assert.ok(steps < 10000, `f() = ${out} backwards was still searching after 10,000 steps`);
  }
});

// ---------------------------------------------------------------- the third review (REVIEW-2026-10-26.md)

// A main over the library (maps, sets, sort, fractions): its type errors and
// what it prints, one line per step.
const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;
function printed(steps: (k: Lang, L: typeof lib) => Id[]) {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(...steps(k, lib).map((x) => k.call(S.print, k.call(SHOW_ANY, x))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const out: string[] = [];
  if (!info.errors.length) runMain(code, info, main, { print: (s) => out.push(s) });
  return { errors: info.errors, out };
}
const nums = (k: Lang, xs: number[]) => k.list(...xs.map((x) => k.lit(x)));

test("R3 §1.1 √x · √x is the same for a big x as for 2: not equal, since equal is exact", () => {
  const sq = (k: Lang, x: number) => k.equal(k.call(B.mul, k.call(B.sqrt, k.lit(x)), k.call(B.sqrt, k.lit(x))), k.lit(x));
  // Before L80: ["true", "false"]. sqrt(1e17)² is 1.0000000000000002e17, a whole
  // float, so it's compared exactly; sqrt(2)² isn't whole, so it's near.
  // Then ["true", "true"], both near; since L197 `equal` is exact, so both
  // are false, and `near` says what was meant.
  assert.deepEqual(printed((k) => [sq(k, 2), sq(k, 1e17)]).out, ["false", "false"]);
});

test("R3 §1.2 a set of Float64s has the same size whatever order its items come in", () => {
  // Each neighbour is within 1e-9 of the next; the two ends are not.
  const a = 1000.5, d = 1.5e-6;
  const size = (k: Lang, L: typeof lib, xs: number[]) => k.call(L("set size"), k.call(L("as set"), nums(k, xs)));
  const { out } = printed((k, L) => [size(k, L, [a, a + d, a + 2 * d]), size(k, L, [a + d, a, a + 2 * d]), size(k, L, [a, a + 2 * d, a + d])]);
  // Before L78 (#443): ["2", "2", "1"].
  assert.equal(new Set(out).size, 1, `sizes by order: ${out.join(", ")}`);
});

// L125a and L125b (FLOAT-VALUES-2026-11-01.md): NaN isn't a Float64 any
// more. 0/0 and sqrt(−1) have no answer (a Choice), so no NaN reaches
// compare or a set: what's asked of them has no answer either.
test("R3 §1.3 NaN, which 0/0 and sqrt(−1) made in typed code, can't reach compare or sets", () => {
  for (const make of [(k: Lang) => k.call(B.div, k.lit(0), k.lit(0)), (k: Lang) => k.call(B.sqrt, k.lit(-1))]) {
    const all = (k: Lang, x: Id) => k.call(S.all, k.thunk(() => x));
    const { errors, out } = printed((k, L) => [
      all(k, k.call(L("has item"), k.call(L("as set"), k.list(make(k), k.lit(1))), make(k))),
      // Before L78 (#443) compare said ["after", "after"] both ways; before L125a it ran.
      all(k, k.call(COMPARE, make(k), k.lit(1))),
    ]);
    assert.deepEqual(errors.map((e) => e.message), []);
    assert.deepEqual(out, ["[]", "[]"]);
  }
});

test("R3 §2.1 a set made with its constructor keeps the set's rule (sorted, no item twice)", () => {
  const { errors, out } = printed((k, L) => [
    k.call(L("set size"), k.call(SET_V, k.list(k.lit(3), k.lit(1), k.lit(3)))),
    k.equal(k.call(SET_V, k.list(k.lit(3), k.lit(1))), k.call(L("as set"), nums(k, [1, 3]))),
  ]);
  // Either the checker refuses the raw constructor, or what it makes is a
  // set. Before L79 the checker took it, and it printed ["3", "false"].
  assert.ok(errors.length > 0 || (out[0] === "2" && out[1] === "true"), `printed ${out.join(", ")}`);
});

test("R3 §2.2 a fraction made with ratio keeps the fraction's rule (lowest terms, bottom not zero)", () => {
  const { errors, out } = printed((k) => [
    k.equal(k.call(RATIO, k.int(2), k.int(4)), k.at(RATIONAL_TYPE, "1/2")),
    k.call(COMPARE, k.call(RATIO, k.int(1), k.int(0)), k.call(RATIO, k.int(-7), k.int(0))),
  ]);
  // Before L79: no error, and ["false", "same"]: compare says 2/4 is 1/2 and
  // equal says it isn't, and 1/0 is the same as −7/0.
  assert.ok(errors.length > 0 || (out[0] === "true" && out[1] !== "same"), `printed ${out.join(", ")}`);
});

// ---------------------------------------------------------------- the tenth review (REVIEW-2026-11-09.md)

// The library is about 43,000 nodes now (the cases module's Unicode tables
// alone are about 10,000), and checking any program types all of it first:
// a main that prints one text types 40,000 nodes, which takes 2.5 s in a
// fresh process. Every `ters run`, `ters check` and test file pays it. The
// library's definitions are pinned (their types are known by hash), so a
// program should only need the types of what it reaches.
test("R10 §2 checking a main that prints one text doesn't type the whole library", () => {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.lit("hi"))));
  const code = base(k.code), names = baseNames(k.names);
  // (A library check of its own: the tests before may have typed the
  // bodies of the one kept.)
  forgetLibraryChecks();
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors, []);
  assert.match(showType(info.subst.zonk(info.typeOf.get(main)!), names), /Console/);
  // The library's definitions' types come from their pins (I193): no body
  // of it is typed, as no node inside one was asked for. (It was about
  // 40,000 nodes of 43,500.)
  assert.ok(info.layer && !bodiesTyped(info.layer));
});

// ---------------------------------------------------------------- the fourteenth review (REVIEW-2026-12-07.md)

// An Int's remainder run backwards (L310) has endlessly many answers:
// remainder(x, 4) = 1 is 1, −3, 5, −7, … relate.ts hands back the first
// PERIODS (64) rounds of them, nearest 0 first, and then stops as if there
// were no more. So a search that wants one past the cut is told there is
// none: here `optional` answers none, though 301 fits. A wrong answer from
// typed code, with no error and no Diverge. The same cut is on an angle's
// family (BACKWARDS.md, "Periodic answers") and on a power of 0, 1 or −1.
// Compiled JavaScript answered none too. Closed (Ersagun's card
// 2026-12-07, "keep going, nearest first"): remainder's and mod's
// families don't end, so the search finds 301.
test("R14 §2 a search past remainder's first 64 rounds of answers finds the next one", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const k = new Lang(LIBRARY.code);
  const big = k.def("big");
  // optional(() => let x = inverse((x) => remainder(x, 4), 1) in if 300 < x then x else fail())
  k.define(big, k.thunk(() => k.call(S.optional, k.thunk(() =>
    k.let("x", k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.remainder, x, k.int(4))), k.int(1)), (x) =>
      k.if(k.call(INT_OPS.less, k.int(300), x), x, k.call(S.fail)))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = makeRunner(code, info, { print: () => {}, names });
  const [v] = [...r.call(r.value(big))];
  assert.equal(showValue(v as never, code, names), "some(301)");
});

// ---------------------------------------------------------------- the fifteenth review (REVIEW-2026-12-14.md)

// The checker typed an expression by recursion, so a long one, as a tool
// writes it, overflowed the stack: a sum written out 1,000 terms deep,
// x + 1 + 1 + …, threw RangeError ("Maximum call stack size exceeded")
// instead of being checked. Fixed (I9011): it keeps a stack of its own;
// deep-expressions.test.ts goes 10,000 deep in each kind of expression.
// Compiling is guarded by the compiler's known-holes, R15 §3.
test("R15 §3 a sum 1,000 terms deep is checked", () => {
  const k = new Lang();
  const deep = k.def("deep");
  k.define(deep, k.fn(["x"], (x) => { let e = x; for (let i = 0; i < 1000; i++) e = k.call(B.add, e, k.lit(1)); return e; }));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
});

// ---------------------------------------------------------------- the seventeenth review (REVIEW-2026-12-28.md)

// Run forward, `for some(f)` says whether some value makes f true. The
// solver ends with what it couldn't settle left over, and `satisfiable`
// (relate.ts) counts that as a yes: a value over 3.5 and under 2.5 "exists".
// Over Ints the same bounds answer false. `is empty space` (L424c) is
// `for some` turned round, so it says such a space isn't empty.
test("R17 §1 no value is both over 3.5 and under 2.5", { todo: "for some answers true for conditions the solver leaves open" }, () => {
  const k = new Lang(LIBRARY.code);
  const some = k.def("some");
  k.define(some, k.thunk(() => k.call(S.exists, k.fn(["x"], (x) => k.call(S.and, k.call(S.less, k.lit(3.5), x), k.call(S.less, x, k.lit(2.5)))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = makeRunner(code, info, { print: () => {}, names });
  const [v] = [...r.call(r.value(some))];
  assert.equal(showValue(v as never, code, names), "false");
});
