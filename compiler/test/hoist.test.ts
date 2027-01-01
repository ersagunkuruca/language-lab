// Work a lambda redoes on every call though nothing in it changes, done once
// (hoist.ts, C81; GAPS.md round 7 S2).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { B } from "../../ters/src/prelude.ts";
import { COMPARE, CONS, HTML_V, INT_OPS, NIL, ORDERED_V, S, SHOW_ANY, UNIT_V } from "../../ters/src/lang/std.ts";
import type { Id } from "../../ters/src/model.ts";
import { compiledDefs } from "../src/core-js.ts";
import { INT } from "../../ters/src/lang/types.ts";
import { toList } from "../../ters/src/lang/run.ts";
import { hoistInvariants } from "../src/hoist.ts";
import { elaborate, verify } from "../../ters/src/lang/verify.ts";

const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;

function program() {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, ps: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(ps, body)); return d; };
  // The total of a list: a walk over it, the same for every item below.
  const total = k.def("total of");
  k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["h", "t"], results: [null, "r"], body: ([h], [, r]) => k.call(B.add, h, r!) },
  ])));
  // Each item times the total: the total doesn't change from item to item.
  const shares = def("shares", ["xs"], (xs) => k.call(lib("map"), xs, k.fn(["x"], (x) => k.call(B.mul, x, k.call(total, xs)))));
  // An item's own work stays where it is.
  const own = def("own", ["xs"], (xs) => k.call(lib("map"), xs, k.fn(["x"], (x) => k.call(total, k.list(x, x)))));
  const code = base(k.code), names = baseNames(k.names);
  return { code, names, info: infer(code, names, undefined, checkOptions), shares, own };
}

test("a call inside a lambda given to map, using nothing of the lambda's, is worked out once; the answers are the same", async () => {
  const p = program();
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const h = hoistInvariants(p.code, p.info, p.names);
  // `total of(xs)` in shares, now a let around map; nothing in own, whose
  // call uses x.
  const bodyOf = (d: Id) => h.code.nodes[(h.code.nodes[(h.code.nodes[d] as { body: Id }).body] as { body: Id }).body] as { kind: string; fn: Id };
  assert.equal(h.code.nodes[bodyOf(p.shares).fn].kind, "lambda");
  assert.equal(h.code.nodes[bodyOf(p.own).fn].kind, "ref");
  const js = compiledDefs(p.code, p.info, p.names, ["shares", "own"]);
  const r = makeRunner(p.code, p.info, { print: () => {}, names: p.names });
  const list = (xs: number[]): unknown => xs.reduceRight<unknown>((t, x) => ({ tag: CONS, fields: [x, t] }), { tag: NIL, fields: [] });
  const items = (l: { tag: string; fields: unknown[] }): unknown[] => (l.tag === NIL ? [] : [l.fields[0], ...items(l.fields[1] as typeof l)]);
  for (const d of ["shares", "own"] as const) {
    const xs = list([1, 3, 4]);
    const [want] = [...(r.call(r.value(p[d]), xs) as Iterable<{ tag: string; fields: unknown[] }>)];
    assert.deepEqual(items(js[d](toList([1, 3, 4])) as never), items(want), d);
  }
});

// C88: a thunk runs once or not at all, so its work stays in it: `first`'s
// fallback, worked out before the search was tried, ran even when the
// search had an answer (board's `take word`, GAPS round 8 B4).
test("a first's fallback keeps its work: nothing is moved out of a lambda of no inputs (C88)", () => {
  const k = new Lang(LIBRARY.code);
  const total = k.def("total of");
  k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["h", "t"], results: [null, "r"], body: ([h], [, r]) => k.call(B.add, h, r!) },
  ])));
  const pick = k.def("pick");
  k.define(pick, k.fn(["xs"], (xs) => k.call(S.first, k.thunk(() => k.call(S.oneOf, xs)), k.thunk(() => k.call(total, xs)))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  // What the library's own definitions have moved out (the signals and
  // tunings modules, #2878, have some) isn't this program's.
  const lib = new Lang(LIBRARY.code), libCode = base(lib.code), libNames = baseNames(lib.names);
  const library = hoistInvariants(libCode, infer(libCode, libNames, undefined, checkOptions), libNames).hoisted;
  assert.equal(hoistInvariants(code, info, names).hoisted, library);
});

test("the hoisted program's types are carried, not checked again, and the verifier vouches for them (I203)", () => {
  const p = program();
  const h = hoistInvariants(p.code, p.info, p.names);
  assert.ok(h.hoisted > 0);
  const v = verify(h.code, elaborate(h.code, h.info), [p.shares, p.own]);
  assert.deepEqual(v.problems, []);
  // The let it made is checked like any function.
  assert.ok(v.checked > 20, `${v.checked} nodes`);
});

// A pure call moved out of a page's handler runs where the let is, so its
// function's row is that place's, not the handler's: bounce's carried
// types gave `items of list tree` every effect a handler may do, inside a
// function that does only Cells, and the verifier refused 11 calls (I207).
test("a call moved out of a handler takes the row of the place it moves to (I207)", () => {
  const k = new Lang(LIBRARY.code);
  const total = k.def("total of");
  k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["h", "t"], results: [null, "r"], body: ([h], [, r]) => k.call(B.add, h, r!) },
  ])));
  const tick = k.def("each frame");
  k.define(tick, k.fn(["xs"], (xs) => k.call(HTML_V.on, k.lit("frame"), k.fn(["e"], () => k.let("t", k.call(total, xs), () => k.x(UNIT_V))))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const h = hoistInvariants(code, info, names);
  assert.ok(h.hoisted > 0);
  assert.deepEqual(verify(h.code, elaborate(h.code, h.info), [tick]).problems, []);
});

// I5006: what a click does is worked out when it happens. Moved out, it was
// done as the page opened and kept while it was up, and a liquid whose Start
// over made a tank kept nothing on the GPU.
test("a handler's work stays in it, given to `on` or to `button`; a frame's is done once", () => {
  const k = new Lang(LIBRARY.code);
  const total = k.def("total of");
  k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["h", "t"], results: [null, "r"], body: ([h], [, r]) => k.call(B.add, h, r!) },
  ])));
  const does = (xs: Id) => k.fn(["e"], () => k.let("t", k.call(total, xs), () => k.x(UNIT_V)));
  const on = (name: string) => { const d = k.def(name); k.define(d, k.fn(["xs"], (xs) => k.call(HTML_V.on, k.lit(name), does(xs)))); return d; };
  on("click"); on("frame");
  const button = k.def("a button");
  k.define(button, k.fn(["xs"], (xs) => k.call(lib("button"), k.lit("Start over"), does(xs))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const once = Object.values(hoistInvariants(code, info, names).names).filter((n) => n === "total of, once");
  assert.equal(once.length, 1);
});

// A stop is no effect, so a type doesn't say a call has one (can-stop.ts,
// I3021). Here it is in the order a type was given, which the call finds by
// the type of what it compares.
test("a call whose comparing stops the program stays in the lambda; with an order that can't stop it is done once", () => {
  for (const stopping of [true, false]) {
    const k = new Lang(LIBRARY.code);
    const P = k.type("Priority", [], [["priority", [["level", () => k.tref(INT)]]]]);
    const level = (x: Id, f: (l: Id) => Id) => k.match(x, [{ variant: P.v.priority, names: ["level"], body: ([l]) => f(l) }]);
    const higher = k.def("higher");
    k.define(higher, k.fn(["a", "b"], (a, b) => level(a, (la) => level(b, (lb) => stopping ? k.call(S.stop, k.lit("not compared")) : k.call(INT_OPS.less, lb, la)))));
    k.define(k.def("ordered at priority"), k.call(ORDERED_V, k.x(higher)));
    const placed = k.def("placed");
    k.define(placed, k.fn(["p"], (p) => k.call(SHOW_ANY, k.call(COMPARE, p, p))));
    // At a type of its own, and at any.
    const all = (name: string, given: (p: Id) => Id) => { const d = k.def(name); k.define(d, k.fn(["xs", "p"], (xs, p) => k.call(lib("map"), xs, k.fn(["x"], (x) => k.call(S.concat, k.call(SHOW_ANY, x), k.call(placed, given(p))))))); };
    all("all placed", (n) => k.call(P.v.priority, n));
    all("any placed", (p) => p);
    // One that asks nothing of values of any type can't (Sheet's `columns
    // used` reads a Map's keys, in `grid`, whatever its values are).
    const counted = k.def("counted"), counts = k.def("all counted");
    k.define(counted, k.fn(["m", "n"], (m, n) => k.call(SHOW_ANY, k.call(lib("has key"), m, k.call(INT_OPS.add, n, n)))));
    k.define(counts, k.fn(["xs", "m", "n"], (xs, m, n) => k.call(lib("map"), xs, k.fn(["x"], (x) => k.call(S.concat, k.call(SHOW_ANY, x), k.call(counted, m, n))))));
    const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
    assert.deepEqual(info.errors.map((e) => e.message), []);
    const once = Object.values(hoistInvariants(code, info, names).names).filter((n) => /^(placed|counted), once$/.test(n)).sort();
    assert.deepEqual(once, stopping ? ["counted, once"] : ["counted, once", "placed, once"]);
  }
});
