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
import { fromList, runMain, type Data, type Value } from "../src/lang/run.ts";
import { ARITH, INT_OPS, S, TRUE } from "../src/lang/std.ts";
import { tuplePart } from "../src/lang/std-values.ts";
import { loadCoreJs, lowerCore } from "../../compiler/src/core-js.ts";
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
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names }, info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ir = lowerCore(code, info, names, Object.values(defs));
  const js = loadCoreJs(ir, { print: () => {} });
  const ways: Record<string, (name: string) => Value> = {
    evaluator: (n) => runMain(code, info, defs[n], { print: () => {}, names }),
    JavaScript: (n) => {
      assert.equal(ir.refused.get(defs[n]), undefined, n);
      return js[ir.funcs.findIndex((g) => g.name === n && !g.inner && !g.budgeted)]() as Value;
    },
  };
  for (const [way, call] of Object.entries(ways)) {
    const points = (n: string) => (fromList(call(n)) as Data[]).map((p) => p.fields.map((v) => (typeof v === "object" ? (v as Data).fields.map(Number).join("/") : Number(v))));
    const truth = (n: string) => { const v = call(n) as unknown; return v === true || (v as Data).tag === TRUE; };
    assert.deepEqual(points("open line"), [], way);
    assert.deepEqual(points("point"), [[7, 3]], way);
    assert.deepEqual(points("exact point"), [["7/1", "7/2"]], way);
    assert.deepEqual(points("two points").sort((a, b) => Number(a[0]) - Number(b[0])), [[-3, -4], [4, 3]], way);
    assert.deepEqual(points("nothing"), [], way);
    assert.equal(truth("line is empty"), false, way);
    assert.equal(truth("nothing is empty"), true, way);
  }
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
