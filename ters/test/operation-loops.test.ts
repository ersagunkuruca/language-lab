// Recursion through an interface's operation (I2052): an implementation that
// comes back to itself through `size` may never end, though no definition
// names itself, and one that calls it on a piece of what it took apart ends.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { CONS, INT_OPS, LIST, NIL } from "../src/lang/std.ts";
import { DIVERGE, INT, showType } from "../src/lang/types.ts";
import type { Id } from "../src/model.ts";

// A program with `size: (a) -> Int`, and its errors.
type Kit = { k: Lang; int: () => Id; def: (n: string, b: () => Id) => Id; size: (x: Id) => Id; sized: (n: string, op: () => Id) => Id };
function errorsOf(build: (t: Kit) => void) {
  const k = new Lang(LIBRARY.code), int = () => k.tref(INT);
  const h = k.interface("Sized", "a", [["size", (a) => k.tfun([k.tref(a)], int())]]);
  const def = (n: string, b: () => Id) => { const d = k.def(n); k.define(d, b()); return d; };
  build({ k, int, def, size: (x) => k.call(h.op.size, x), sized: (n, op) => def(`sized ${n}`, () => k.call(h.v, op())) });
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  return { errors: info.errors.map((e) => e.message), type: (d: Id) => showType(info.typeOf.get(d)!, names) };
}
const endless = (e: string[]) => { assert.ok(e.length > 0, "nothing said"); for (const m of e) assert.match(m, /^size here might not finish: it comes back to itself through size/); };
const one = ({ k }: Kit, x: Id, v: Id, f: (n: Id) => Id) => k.match(x, [{ variant: v, names: ["n"], body: ([n]) => f(n) }]);
const boxed = ({ k, int }: Kit, name: string) => k.type(name, [], [[name.toLowerCase(), [["n", int]]]]);
const add = (k: Lang, a: Id, b: Id) => k.call(INT_OPS.add, a, b);

test("an implementation that asks its own operation of what it was given", () => {
  endless(errorsOf((t) => {
    const L = boxed(t, "Loop"), f = t.def("loop size", () => t.k.fn(["x"], (x) => one(t, x, L.v.loop, (n) => t.size(t.k.call(L.v.loop, n)))));
    t.sized("loop", () => t.k.x(f));
  }).errors);
  // The same, written in the record.
  endless(errorsOf((t) => {
    const L = boxed(t, "Loop");
    t.sized("loop", () => t.k.fn(["x"], (x) => one(t, x, L.v.loop, (n) => t.size(t.k.call(L.v.loop, n)))));
  }).errors);
});

test("through a generic function, and through another type's", () => {
  endless(errorsOf((t) => {
    const L = boxed(t, "Loop");
    const twice = t.def("twice size", () => t.k.fn(["x"], (x) => add(t.k, t.size(x), t.size(x))));
    const f = t.def("loop size", () => t.k.fn(["x"], (x) => one(t, x, L.v.loop, (n) => t.k.call(twice, t.k.call(L.v.loop, n)))));
    t.sized("loop", () => t.k.x(f));
  }).errors);
  endless(errorsOf((t) => {
    const P = boxed(t, "Ping"), Q = boxed(t, "Pong");
    const p = t.def("ping size", () => t.k.fn(["x"], (x) => one(t, x, P.v.ping, (n) => t.size(t.k.call(Q.v.pong, n)))));
    const q = t.def("pong size", () => t.k.fn(["x"], (x) => one(t, x, Q.v.pong, (n) => t.size(t.k.call(P.v.ping, n)))));
    t.sized("ping", () => t.k.x(p)); t.sized("pong", () => t.k.x(q));
  }).errors);
});

test("a type that grows at each turn", () => {
  endless(errorsOf((t) => {
    const B = t.k.type("Box", ["a"], [["box", [["n", (_, [a]) => t.k.tref(a)]]]]);
    t.sized("box", () => t.k.fn(["x"], (x) => one(t, x, B.v.box, (n) => t.size(t.k.call(B.v.box, t.k.call(B.v.box, n))))));
    const L = boxed(t, "Leaf");
    t.sized("leaf", () => t.k.fn(["x"], (x) => one(t, x, L.v.leaf, (n) => n)));
    t.def("start", () => t.size(t.k.call(B.v.box, t.k.call(L.v.leaf, t.k.int(1)))));
  }).errors);
});

test("on a piece of what it took apart, or an Int counted down, it ends", () => {
  let bag = "", count = "";
  const p = errorsOf((t) => {
    // Through the list's own implementation, for any type with one, and back.
    const listSize = t.def("list size", () => t.k.fn(["xs"], (xs) => t.k.match(xs, [{ variant: NIL, names: [], body: () => t.k.int(0) }, { variant: CONS, names: ["x", "rest"], body: ([x, rest]) => add(t.k, t.size(x), t.k.call(t.k.code.defs.find((d) => t.k.names[d] === "list size")!, rest)) }])));
    t.sized("list", () => t.k.x(listSize));
    const G = t.k.type("Bag", [], [["bag", [["items", (self) => t.k.tref(LIST, t.k.tref(self))]]]]);
    bag = t.def("bag size", () => t.k.fn(["b"], (b) => t.k.match(b, [{ variant: G.v.bag, names: ["items"], body: ([items]) => add(t.k, t.k.int(1), t.size(items)) }])));
    t.sized("bag", () => t.k.x(bag));
    count = t.def("int size", () => t.k.fn(["n"], (n) => t.k.if(t.k.call(INT_OPS.less, n, t.k.int(1)), t.k.int(0), t.size(t.k.call(INT_OPS.sub, n, t.k.int(1))))));
    t.sized("int", () => t.k.x(count));
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual([bag, count].map(p.type), ["(Bag) -> Int", "(Int) -> Int"]);
});

test("an operation whose type lets it not finish says so of its implementation", () => {
  let use = "";
  const p = errorsOf((t) => {
    const h = t.k.interface("Slow", "a", [["steps", (a) => t.k.tfun([t.k.tref(a)], t.int(), [DIVERGE])]]);
    const L = boxed(t, "Loop"), f = t.def("loop steps", () => t.k.fn(["x"], (x) => one(t, x, L.v.loop, (n) => t.k.call(h.op.steps, t.k.call(L.v.loop, n)))));
    t.def("slow loop", () => t.k.call(h.v, t.k.x(f)));
    use = t.def("use", () => t.k.fn(["n"], (n) => t.k.call(h.op.steps, t.k.call(L.v.loop, n))));
  });
  assert.deepEqual(p.errors, []);
  assert.match(p.type(use), /Diverge/);
});
