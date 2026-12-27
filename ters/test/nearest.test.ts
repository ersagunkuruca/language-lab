// The nearest value of a space to a given one (L424e): the method
// (nearest.ts) against shapes whose nearest point is known, then as a
// program asks it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { call, num, v } from "../../invertible/src/expr.js";
import { merge, type Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { checkOptions } from "../src/lang/load.ts";
import { nearestPoint } from "../src/lang/nearest.ts";
import { fromList, runMain, type Data } from "../src/lang/run.ts";
import { S, TUPLES } from "../src/lang/std.ts";
import { tuplePart } from "../src/lang/std-values.ts";
import { B } from "../src/prelude.ts";
import { lib } from "./library-call.ts";
import { seeded } from "./helpers.ts";

const [x, y, z] = ["x", "y", "z"].map((n) => v(n));
const add = (a: object, b: object) => call("add", a, b), mul = (a: object, b: object) => call("mul", a, b);
const near = (sides: [object, object][], at: Record<string, number>) => nearestPoint(sides, Object.keys(at), Object.fromEntries(Object.entries(at).map(([k, n]) => [k, { at: n, weight: 1 }])));
const close = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

test("the nearest point of a line, a plane, a circle and a sphere is the one geometry gives", () => {
  const { next } = seeded(7), r = () => (next() - 0.5) * 20;
  for (let i = 0; i < 200; i++) {
    const [a, b, c, d] = [r(), r(), r(), r()], p = { x: r(), y: r(), z: r() }, far = i % 4 === 0 ? 50 : 1;
    const plane = near([[add(add(mul(num(a), x), mul(num(b), y)), mul(num(c), z)), num(d)]], p)!;
    const by = (d - a * p.x - b * p.y - c * p.z) / (a * a + b * b + c * c);
    close(plane.x, p.x + by * a, 1e-9, "plane x"); close(plane.y, p.y + by * b, 1e-9, "plane y"); close(plane.z, p.z + by * c, 1e-9, "plane z");
    // A circle, from up to fifty times as far.
    const q = { x: p.x * far, y: p.y * far }, h = Math.hypot(q.x, q.y), size = 1 + Math.abs(d);
    const ring = near([[add(mul(x, x), mul(y, y)), num(size * size)]], q)!;
    close(ring.x, (q.x * size) / h, 1e-7, "circle x"); close(ring.y, (q.y * size) / h, 1e-7, "circle y");
    const h3 = Math.hypot(p.x, p.y, p.z), ball = near([[add(add(mul(x, x), mul(y, y)), mul(z, z)), num(size * size)]], p)!;
    close(ball.z, (p.z * size) / h3, 1e-7, "sphere z");
  }
});

test("on an ellipse no point near by is nearer, and nothing is found where nothing holds", () => {
  const { next } = seeded(11);
  for (let i = 0; i < 40; i++) {
    const p = { x: (next() - 0.5) * 12, y: (next() - 0.5) * 12 };
    const e = near([[add(mul(num(0.25), mul(x, x)), mul(y, y)), num(1)]], p)!;
    close(0.25 * e.x * e.x + e.y * e.y, 1, 1e-10, "on it");
    const at = Math.atan2(e.y, e.x / 2), off = (t: number) => Math.hypot(2 * Math.cos(t) - p.x, Math.sin(t) - p.y);
    for (const by of [-0.05, -0.001, 0.001, 0.05]) assert.ok(off(at + by) >= off(at) - 1e-9, `${JSON.stringify(p)}: ${by} round from ${at}`);
  }
  assert.equal(near([[add(mul(x, x), mul(y, y)), num(-1)]], { x: 3, y: 5 }), null);
  assert.equal(near([[add(x, y), num(1)], [add(x, y), num(2)]], { x: 3, y: 5 }), null);
});

test("a program asks a space for its value nearest to one given", () => {
  const k = new Lang(LIBRARY.code), [where, narrowed, nearest] = ["space where", "narrowed", "nearest in"].map(lib);
  const f = (n: number) => k.lit(n), op = (o: Id) => (a: Id, b: Id) => k.call(o, a, b), plus = op(B.add), times = op(B.mul), same = op(S.equal), both = op(S.and);
  const on = (g: (x: Id, y: Id) => Id) => k.fn(["p"], (p) => g(k.call(tuplePart(2, 0), p), k.call(tuplePart(2, 1), p)));
  const defs: Record<string, Id> = {};
  const ask = (name: string, space: () => Id, x: number, y: number) => { const d = defs[name] = k.def(name); k.define(d, k.thunk(() => k.call(S.all, k.thunk(() => k.call(nearest, space(), k.call(`${TUPLES[0]}.tuple`, f(x), f(y))))))); };
  const circle = () => k.call(where, on((x, y) => same(plus(times(x, x), times(y, y)), f(25))));
  // A two-joint arm of lengths 1 and 1 with its hand at (hx, hy): a the
  // shoulder's angle, b the elbow's.
  const arm = (hx: number, hy: number) => () => k.call(where, on((a, b) => both(same(plus(k.call(B.cos, a), k.call(B.cos, plus(a, b))), f(hx)), same(plus(k.call(B.sin, a), k.call(B.sin, plus(a, b))), f(hy)))));
  ask("line", () => k.call(where, on((x, y) => same(plus(x, y), f(10)))), 1, 2);
  ask("circle", circle, 6, 8);
  ask("two points", () => k.call(narrowed, circle(), on((x, y) => same(y, plus(x, f(-1))))), -10, 0);
  ask("same", () => k.call(where, on(same)), 3, 5);
  ask("anything", () => k.call(where, k.fn(["p"], () => same(f(1), f(1)))), 3, 5);
  ask("half line", () => k.call(where, on((x, y) => both(same(plus(x, y), f(10)), k.call(S.less, y, f(3))))), 9, 2);
  ask("past the half line's end", () => k.call(where, on((x, y) => both(same(plus(x, y), f(10)), k.call(S.less, y, f(3))))), 1, 9);
  // An upper arm of 3 and a forearm of 2, near where it already is (I9089):
  // given the shoulder's angle first, the solver worked out an elbow bent
  // the other way, and said there was no answer.
  const long = (a: Id, b: Id, of: Id) => plus(times(f(3), k.call(of, a)), times(f(2), k.call(of, plus(a, b))));
  ask("round the shoulder", () => k.call(where, on((a, b) => both(same(long(a, b, B.cos), f(-3.773875029232516)), same(long(a, b, B.sin), f(2.4224498))))), 2.0309108944666, 0.9775380274938);
  ask("elbow down", arm(1, 1), 0.3, 1);
  ask("elbow up", arm(1, 1), 1.5, -1);
  ask("from straight", arm(1, 0), 0, 0);
  ask("out of reach", arm(3, 1), 0.3, 1);
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names }, info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const run = (n: string) => (fromList(runMain(code, info, defs[n], { print: () => {}, names })) as Data[]).map((p) => p.fields as number[]);
  const is = (n: string, want: [number, number]) => { const got = run(n); assert.equal(got.length, 1, n); want.forEach((w, i) => close(got[0][i], w, 1e-9, n)); };
  is("line", [4.5, 5.5]);
  is("circle", [3, 4]);
  is("two points", [-3, -4]);
  is("same", [4, 4]);
  is("anything", [3, 5]);
  is("half line", [8.5, 1.5]);
  assert.deepEqual(run("past the half line's end"), []); // its nearest point breaks y < 3
  // To a Float64's last digits, not the twelve the solver works out to.
  is("elbow down", [0, Math.PI / 2]); close(run("elbow down")[0][1], Math.PI / 2, 1e-15, "elbow down");
  const [[turn, bend]] = run("round the shoulder");
  close(3 * Math.cos(turn) + 2 * Math.cos(turn + bend), -3.773875029232516, 1e-12, "round, across"); close(3 * Math.sin(turn) + 2 * Math.sin(turn + bend), 2.4224498, 1e-12, "round, up");
  is("elbow up", [Math.PI / 2, -Math.PI / 2]);
  const [[a, b]] = run("from straight");
  close(Math.cos(a) + Math.cos(a + b), 1, 1e-9, "hand x"); close(Math.sin(a) + Math.sin(a + b), 0, 1e-9, "hand y");
  assert.deepEqual(run("out of reach"), []);
});
