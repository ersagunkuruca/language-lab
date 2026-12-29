// The spaces module (L424c, spaces-source.ts): what is only partly known,
// held as a value, narrowed and solved by the evaluator and as the core
// IR's JavaScript.

import { test } from "node:test";
import assert from "node:assert/strict";
import { merge, type Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { analyzer } from "../src/lang/modes.ts";
import { fromList, type Data } from "../src/lang/run.ts";
import { ARITH, INT_OPS, S, TRUE, VERDICT_V } from "../src/lang/std.ts";
import { tuplePart } from "../src/lang/std-values.ts";
import { bothWays } from "./both-ways.ts";
import { lib } from "./library-call.ts";

const [where, narrowed, valueIn, empty] = ["space where", "narrowed", "value in", "is empty space"].map(lib);

// The spaces the tests are about, over pairs.
function spaces(k: Lang) {
  const on = (f: (x: Id, y: Id) => Id) => k.fn(["p"], (p) => f(k.call(tuplePart(2, 0), p), k.call(tuplePart(2, 1), p)));
  const same = (a: Id, b: Id) => k.call(S.equal, a, b);
  return {
    // x + y = 10, over Ints, and x + y = 10.5, over fractions.
    line: () => k.call(where, on((x, y) => same(k.call(INT_OPS.add, x, y), k.int(10)))),
    exact: () => k.call(where, on((x, y) => same(k.call(ARITH.add, x, y), k.lit(10.5)))),
    circle: () => k.call(where, on((x, y) => same(k.call(INT_OPS.add, k.call(INT_OPS.mul, x, x), k.call(INT_OPS.mul, y, y)), k.int(25)))),
    narrow: (s: Id, f: (x: Id, y: Id) => Id) => k.call(narrowed, s, on(f)),
    same,
  };
}

test("a space is narrowed to what all its conditions let through, and gives its values", () => {
  const k = new Lang(LIBRARY.code), s = spaces(k), defs: Record<string, Id> = {};
  const say = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, k.thunk(body)); defs[name] = d; };
  const values = (space: () => Id) => () => k.call(S.all, k.thunk(() => k.call(valueIn, space())));
  const apart = (n: number) => (x: Id, y: Id) => s.same(k.call(INT_OPS.sub, x, y), k.int(n));
  say("open line", values(s.line));
  say("point", values(() => s.narrow(s.line(), apart(4))));
  say("exact point", values(() => s.narrow(s.exact(), (x, y) => s.same(x, k.call(ARITH.mul, k.lit(2), y)))));
  say("two points", values(() => s.narrow(s.circle(), apart(1))));
  say("nothing", values(() => s.narrow(s.narrow(s.line(), apart(4)), apart(2))));
  say("line is empty", () => k.call(empty, s.line()));
  say("nothing is empty", () => k.call(empty, s.narrow(s.narrow(s.line(), apart(4)), apart(2))));
  // Between fractions 0 has a square under 3/2 (L444). None is under x − 1,
  // but trying values doesn't show that.
  const under = (limit: (x: Id) => Id) => () => k.call(empty, k.call(where, k.fn(["x"], (x) => k.call(ARITH.less, k.call(ARITH.mul, x, x), limit(x)))));
  say("square is empty", under(() => k.lit(1.5)));
  say("maybe empty", under((x) => k.call(ARITH.sub, x, k.lit(1))));
  for (const [way, call] of bothWays(k, defs)) {
    const points = (n: string) => (fromList(call(n)) as Data[]).map((p) => p.fields.map((v) => (typeof v === "object" ? (v as Data).fields.map(Number).join("/") : Number(v))));
    const verdict = (n: string) => (call(n) as Data).tag;
    assert.deepEqual(points("open line"), [], way);
    assert.deepEqual(points("point"), [[7, 3]], way);
    assert.deepEqual(points("exact point"), [["7/1", "7/2"]], way);
    assert.deepEqual(points("two points").sort((a, b) => Number(a[0]) - Number(b[0])), [[-3, -4], [4, 3]], way);
    assert.deepEqual(points("nothing"), [], way);
    assert.equal(verdict("line is empty"), VERDICT_V.no, way);
    assert.equal(verdict("nothing is empty"), VERDICT_V.yes, way);
    assert.equal(verdict("square is empty"), VERDICT_V.no, way);
    assert.equal(verdict("maybe empty"), VERDICT_V.unknown, way);
  }
});

// L424d: what is left of a space, lettered so that it doesn't depend on what
// the program calls its inputs, and in how many directions it is open.
test("a space says what is left of it and how free it is", () => {
  const k = new Lang(LIBRARY.code), s = spaces(k), defs: Record<string, Id> = {};
  const [text, free] = ["space text", "free directions"].map(lib);
  const ask = (name: string, space: () => Id) => {
    for (const [f, d] of [[text, k.def(name)], [free, k.def(`${name}, free`)]]) k.define(d, k.thunk(() => k.call(S.all, k.thunk(() => k.call(f, space())))));
    Object.assign(defs, Object.fromEntries(Object.entries(k.names).filter(([, n]) => n === name || n === `${name}, free`).map(([d, n]) => [n, d])));
  };
  ask("line", s.line);
  ask("exact line", s.exact);
  ask("slanted", () => s.narrow(s.exact(), (x, y) => s.same(x, k.call(ARITH.mul, k.lit(2), y))));
  ask("circle", s.circle);
  ask("two points", () => s.narrow(s.circle(), (x, y) => s.same(k.call(INT_OPS.sub, x, y), k.int(1))));
  ask("half line", () => s.narrow(s.exact(), (x, y) => k.call(ARITH.less, y, k.lit(3))));
  ask("same", () => k.call(where, k.fn(["p"], (p) => s.same(k.call(tuplePart(2, 0), p), k.call(tuplePart(2, 1), p)))));
  ask("three", () => k.call(where, k.fn(["p"], (p) => s.same(k.call(INT_OPS.add, k.call(INT_OPS.add, k.call(tuplePart(3, 0), p), k.call(tuplePart(3, 1), p)), k.call(tuplePart(3, 2), p)), k.int(6)))));
  ask("text like an unknown", () => k.call(where, k.fn(["p"], (p) => s.same(k.call(tuplePart(2, 0), p), k.lit("_7")))));
  ask("nothing", () => s.narrow(s.line(), (x, y) => s.same(k.call(INT_OPS.add, x, y), k.int(11))));
  for (const [way, call] of bothWays(k, defs)) {
    const run = (n: string) => fromList(call(n));
    const says = (n: string, texts: string[], frees: number[]) => { assert.deepEqual(run(n), texts, `${way}: ${n}`); assert.deepEqual(run(`${n}, free`).map(Number), frees, `${way}: ${n}`); };
    says("line", ["(a, b) where a + b = 10"], [1]);
    says("exact line", ["(a, b) where a + b = 10.5"], [1]);
    says("slanted", ["(7, 3.5)"], [0]);
    says("circle", ["(a, b) where a² + b² = 25"], []); // not linear: not known
    assert.deepEqual([...run("two points")].sort(), ["(-3, -4)", "(4, 3)"]);
    assert.deepEqual(run("two points, free").map(Number), [0, 0]);
    says("half line", ["(a, b) where a + b = 10.5 and more that isn't an equation"], []);
    says("same", ["(a, a)"], [1]);
    says("three", ["(a, b, c) where a + b + c = 6"], [2]);
    says("text like an unknown", ['("_7", a)'], [1]);
    says("nothing", [], []);
  }
});

// Asking goes through the ways the condition can be true, which may have no
// end: the modes said it always ended (I9090).
test("what is left of a space, or nearest in it, isn't promised to end", () => {
  const k = new Lang(LIBRARY.code), d = k.def("asked"), e = k.def("nearest one"), condition = k.fn(["x"], (x) => k.call(S.equal, x, k.lit(1.5)));
  k.define(d, k.fn(["holds"], (f) => k.call(S.all, k.thunk(() => k.call(S.leftOpen, f)))));
  k.define(e, k.fn(["holds", "to"], (f, to) => k.call(S.all, k.thunk(() => k.call(S.nearest, f, to)))));
  k.define(k.def("used"), k.thunk(() => k.call(d, condition)));
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names }, info = infer(code, names, undefined, checkOptions), modes = analyzer(code, names, { typeOf: info.typeOf });
  assert.deepEqual(info.errors.map((x) => x.message), []);
  assert.equal(modes.ofMode(d, ["0"]).ends, false);
  assert.equal(modes.ofMode(e, ["0", "1"]).ends, false);
});

// Decided by Ersagun 2026-12-27: whether two conditions let the same values
// through can't be decided, and arithmetic waits for a value taken out.
test("= and arithmetic on a space are type errors, and so is making one by its case", () => {
  const messages = (f: (k: Lang, line: () => Id) => Id) => {
    const k = new Lang(LIBRARY.code), s = spaces(k);
    k.define(k.def("wrong"), k.thunk(() => f(k, s.line)));
    return infer(merge(LIBRARY.code, k.code), { ...LIBRARY.names, ...k.names }, undefined, checkOptions).errors.map((e) => e.message).join("\n");
  };
  assert.match(messages((k, line) => k.call(S.equal, line(), line())), /plain data/);
  assert.match(messages((k, line) => k.call(ARITH.add, line(), line())), /plain data/);
  const kase = Object.values(LIBRARY.code.nodes).find((n) => n.kind === "variant" && LIBRARY.names[n.id] === "space")!.id;
  assert.match(messages((k) => k.call(kase, k.fn(["x"], () => k.x(TRUE)))), /space where/);
});
