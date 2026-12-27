// A relation's other direction given by a definition of its own (POLAR.md
// step 2, BACKLOG L97b): polar(length, angle) → x, y, and unpolar marked as
// its direction for x, y → length, angle. A solve of polar given x and y
// is then unpolar's one answer instead of a search, evaluated and compiled
// the same, and the program still reads as polar.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Code, Id, NodeOf, Use } from "../src/model.ts";
import { copyNodes } from "../src/model.ts";
import type { Presentation, Style } from "../src/presentation.ts";
import blocksStyle from "../styles/blocks.json" with { type: "json" };
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { renderBlocks } from "../src/lang/render.ts";
import { bool, runMain, type Value } from "../src/lang/run.ts";
import { solveMode } from "../src/lang/modes.ts";
import { relate } from "../src/lang/relate.ts";
import { S, SHOW_ANY, TRIG_POLAR, TRIG_UNPOLAR } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { planSolve } from "../src/lang/solve.ts";
import { B } from "../src/prelude.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";


function program(direction = true, ports = 4) {
  const k = new Lang();
  const polar = k.def("polar");
  k.define(polar, k.fn(["length", "angle", "x", "y"], (r, t, x, y) => k.and(k.equal(x, k.call(B.mul, r, k.call(B.cos, t))), k.equal(y, k.call(B.mul, r, k.call(B.sin, t))))));
  k.results(polar, "x", "y");
  const unpolar = k.def("unpolar");
  const names = ["length", "angle", "x", "y"].slice(0, ports);
  k.define(unpolar, k.fn(names, (r, t, x, y) => k.and(k.equal(r, k.call(B.sqrt, k.call(B.add, k.call(B.mul, x ?? r, x ?? r), k.call(B.mul, y ?? t, y ?? t)))), k.equal(t, k.call(B.atan2, y ?? t, x ?? r)))));
  if (ports === 4) k.results(unpolar, "length", "angle"); else k.results(unpolar, "length");
  if (direction) k.direction(unpolar, polar);
  const [, , x, y] = (k.code.nodes[(k.code.nodes[polar] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  const [r, t] = (k.code.nodes[(k.code.nodes[polar] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  const main = k.def("main");
  k.define(main, k.thunk(() => k.solve(polar, { [x]: k.lit(0), [y]: k.lit(2), out: k.true }, { [r]: "length", [t]: "angle" }, ({ [r]: rv, [t]: tv }) => k.text(k.call(SHOW_ANY, rv), k.lit(" "), k.call(SHOW_ANY, tv)))));
  const code: Code = base(k.code), nm = baseNames(k.names);
  const info = infer(code, nm);
  const pres: Presentation = { names: nm, comments: {}, hints: {}, style: blocksStyle as unknown as Style };
  return { code, names: nm, info, polar, unpolar, main, text: (d: string) => renderBlocks(code, pres, info, d) };
}

test("a solve that a direction answers is that direction: one answer, no Choice, and it still reads as polar", () => {
  const p = program();
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.equal(showType(p.info.typeOf.get(p.main)!, p.names), "() -> Text");
  assert.equal(runMain(p.code, p.info, p.main, { print: () => {}, names: p.names }), "2 1.570796327");
  // The use gives its ports as a tuple (L211i), read by the ports' names.
  assert.match(p.text(p.main), /tuple2 = polar\(x = 0, y = 2\)\n.*show\(tuple2\.length\) \+\+ " " \+\+ show\(tuple2\.angle\)/);
});

test("without the direction the same solve is the search, with its Choice", () => {
  const p = program(false);
  assert.match(showType(p.info.typeOf.get(p.main)!, p.names), /Choice/);
});

test("the direction is compiled the same as it's evaluated", async () => {
  const p = program();
  assert.equal(compiledDefs(p.code, p.info, p.names, ["main"]).main(), "2 1.570796327");
});

test("a direction has the relation's ports, in order", () => {
  const p = program(true, 3);
  assert.deepEqual(p.info.errors.filter((e) => e.id === p.unpolar).map((e) => e.message), ["unpolar is a direction of polar, so it has polar's 4 ports, in order"]);
});

// The law a direction promises (SPEC §7.6, S14, L201): each answer it
// gives holds for the relation. It may give fewer answers than the search
// (unpolar gives the principal angle and a length ≥ 0, the search every
// angle 2π apart and the negative lengths too), answer where the search
// finds nothing (x = 0, where the search divides by cos t), and pick a
// different first: at (−2, 0.5) the search's first has length −2.06,
// unpolar's +2.06. The direction's first is the canonical answer in its
// direction.
// One that may give several answers, by the plan its uses are typed from,
// gives every answer the search finds, whatever the order (L426).
function mayGiveSeveral(code: Code, direction: Id, given: Record<Id, number>): boolean {
  const k = new Lang(code);
  const use = k.useOf(direction, { ...Object.fromEntries(Object.entries(given).map(([p, v]) => [p, k.lit(v)])), out: k.true });
  const all: Code = { nodes: Object.assign(copyNodes(code.nodes), k.code.nodes), defs: code.defs }, n = all.nodes[use] as Use, plan = planSolve(all, n);
  return plan.mode === "relational" ? !!solveMode(all, n)?.answers.many : plan.many;
}
function lawBroken(code: Code, relation: string, direction: string, given: Record<string, number>, ports: string[]): string | null {
  const paramsOf = (d: string) => (code.nodes[(code.nodes[d] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  const rel = paramsOf(relation), dir = paramsOf(direction);
  const at = (ps: string[], vs: Record<string, number>) => Object.fromEntries(ports.flatMap((n, i) => (n in vs ? [[ps[i], vs[n]]] : [])));
  const take = <T,>(it: Iterable<T>, n: number) => { const out: T[] = []; for (const x of it) if (out.push(x) >= n) break; return out; };
  const found = ports.filter((n) => !(n in given));
  const read = (ps: string[], a: { values: Record<string, unknown> }) => Object.fromEntries(found.map((n) => [n, a.values[ps[ports.indexOf(n)]] as number]));
  const mine = take(relate(code, direction, { ...at(dir, given), out: bool(true) } as Record<string, Value>), 16).map((a) => read(dir, a));
  if (!mine.length) return "the direction gave no answer";
  // Holding is read within a tolerance, as the solver checks an answer it
  // found: `equal` is exact (L197), and 5 · cos(atan2(−4, 3)) is
  // 3.0000000000000004. So the relation is run from the found ports, and
  // must give back the given ones.
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b));
  const back = (ps: string[], a: { values: Record<string, unknown> }) => Object.keys(given).every((n) => close(a.values[ps[ports.indexOf(n)]] as number, given[n]));
  for (const m of mine)
    if (!take(relate(code, relation, { ...at(rel, m), out: bool(true) } as Record<string, Value>), 4).some((a) => back(rel, a))) return `${JSON.stringify(m)} doesn't hold for the relation`;
  if (!mayGiveSeveral(code, direction, at(dir, given))) return null;
  const missing = take(relate(code, relation, { ...at(rel, given), out: bool(true) } as Record<string, Value>), 16).map((a) => read(rel, a)).find((a) => !mine.some((m) => found.every((n) => close(m[n], a[n]))));
  return missing ? `it may give several answers, and ${JSON.stringify(missing)} is missing` : null;
}

test("a direction keeps the law: each answer it gives holds for the relation (SPEC §7.6, L201)", () => {
  const p = program();
  const ports = ["length", "angle", "x", "y"];
  for (const [x, y] of [[3, -4], [1, 1], [-2, 0.5], [0, 2], [-1, -1e-3]]) assert.equal(lawBroken(p.code, p.polar, p.unpolar, { x, y }, ports), null, `at x = ${x}, y = ${y}`);
  // A direction that gives a different answer is caught: the angle off by π.
  const k = new Lang();
  const polar = k.def("polar");
  k.define(polar, k.fn(ports, (r, t, x, y) => k.and(k.equal(x, k.call(B.mul, r, k.call(B.cos, t))), k.equal(y, k.call(B.mul, r, k.call(B.sin, t))))));
  k.results(polar, "x", "y");
  const wrong = k.def("wrong unpolar");
  k.define(wrong, k.fn(ports, (r, t, x, y) => k.and(k.equal(r, k.call(B.sqrt, k.call(B.add, k.call(B.mul, x, x), k.call(B.mul, y, y)))), k.equal(t, k.call(B.add, k.call(B.atan2, y, x), k.lit(Math.PI))))));
  k.results(wrong, "length", "angle");
  k.direction(wrong, polar);
  assert.match(lawBroken(base(k.code), polar, wrong, { x: 3, y: -4 }, ports) ?? "", /doesn't hold/);
});

// squares(a, b) → x, y is a² and b², so x and y above 0 have four pairs of
// roots. A direction gives one pair, always the same, or all four: two of
// them would make `all` leave answers out with nothing to say so (L426).
test("a direction that may give several answers gives every one (SPEC §7.6, L426)", () => {
  const ports = ["a", "b", "x", "y"];
  const law = (answer: (k: Lang, ps: Id[]) => Id) => {
    const k = new Lang(), squares = k.def("squares"), roots = k.def("roots");
    k.define(squares, k.fn(ports, (a, b, x, y) => k.and(k.equal(x, k.call(B.mul, a, a)), k.equal(y, k.call(B.mul, b, b)))));
    k.results(squares, "x", "y");
    k.define(roots, k.fn(ports, (...ps) => answer(k, ps)));
    k.results(roots, "a", "b");
    k.direction(roots, squares);
    return lawBroken(base(k.code), squares, roots, { x: 4, y: 9 }, ports);
  };
  const root = (k: Lang, x: Id) => k.call(B.sqrt, x), neg = (k: Lang, x: Id) => k.call(B.neg, x);
  const either = (k: Lang, x: Id) => k.call(S.oneOf, k.list(root(k, x), neg(k, root(k, x))));
  assert.equal(law((k, [a, b, x, y]) => k.and(k.equal(a, root(k, x)), k.equal(b, root(k, y)))), null);
  // Every one, in another order than the search's.
  assert.equal(law((k, [a, b, x, y]) => k.and(k.equal(b, either(k, y)), k.equal(a, either(k, x)))), null);
  assert.match(law((k, [a, b, x, y]) => k.and(k.equal(a, either(k, x)), k.equal(b, root(k, y)))) ?? "", /may give several answers, and .* is missing/);
});

// The same with Trig's own fields, given as a value with no binders (L211):
// the field has no `out` port, the definition it stands for has one, and
// the evaluator gave its `true` as a third part, (5, 0.927, true), where
// the type and compiled code have two (I9074).
test("polar run for its length and angle gives those two, evaluated and compiled (I9074)", () => {
  for (const [field, want] of [[TRIG_POLAR, "(5, 0.927295218)"], [TRIG_UNPOLAR, "(3, 4)"]] as const) {
    const k = new Lang(), main = k.def("main");
    const given: Record<string, Id> = field === TRIG_POLAR ? { 2: k.lit(3), 3: k.lit(4) } : { 2: k.lit(5), 3: k.call(B.atan2, k.lit(4), k.lit(3)) };
    k.define(main, k.thunk(() => k.call(SHOW_ANY, k.useOf(field, given))));
    const code = base(k.code), names = baseNames(k.names), info = infer(code, names);
    assert.deepEqual(info.errors.map((e) => e.message), []);
    assert.equal(runMain(code, info, main, { print: () => {}, names }), want);
    assert.equal(compiledDefs(code, info, names, ["main"]).main(), want);
  }
});
