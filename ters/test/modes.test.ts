// Modes (src/lang/modes.ts, MODES.md): what the analysis says about a
// direction before it runs, checked against what relate.ts does when it
// runs. The checker types solves from it (MODES.md, plan step 2), so these
// tests are the evidence it can be trusted.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { get, subtree, type Code, type Id, type NodeOf, isUse, useTarget, nodeValues } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, loadProgram } from "../src/lang/load.ts";
import { askAll } from "./backwards-questions.ts";
import { session } from "./text-session.ts";
import { analyzer, describeVerdict, type Fn, type Verdict } from "../src/lang/modes.ts";
import { relate, showTerm, type Term } from "../src/lang/relate.ts";
import { makeRunner, toList, bool } from "../src/lang/run.ts";
import { planSolve } from "../src/lang/solve.ts";
import { directionFor } from "../src/lang/directions.ts";
import { CELL_OPS, CONS, FIRST, INT_OPS, NIL, PAIR_V, S } from "../src/lang/std.ts";
import { CHOICE, DIVERGE } from "../src/lang/types.ts";
import { parseSaved } from "../src/saved.ts";

const load = (name: string) => loadProgram(join(root, "examples", name));
const params = (code: Code, def: Id) => get(code, get(code, def, "def").body!, "lambda").params;

// Run def in a mode with relate.ts under a step budget, and check the
// verdict against what happened:
//   ends            the search finished within the budget
//   at most one     no more than one answer
//   at least one    one answer or more
//   stuck           no answer is pinned down (each has unknowns or waits)
function agrees(code: Code, def: Id, known: Record<string, unknown>, v: Verdict, budget = 20000) {
  let steps = 0;
  const answers = [...relate(code, def, known, { spend: () => ++steps < budget })];
  const what = `${describeVerdict(v)}, and relate gave ${answers.length} answers in ${steps} steps`;
  if (v.ends) assert.ok(steps < budget, `said it ends: ${what}`);
  const pinned = answers.filter((a) => !a.free.length && !a.residual.length);
  if (v.stuck.length) assert.equal(pinned.length, 0, `said it's stuck: ${what}`);
  else {
    if (!v.answers.many) assert.ok(pinned.length <= 1, `said at most one: ${what}`);
    if (!v.answers.fail && steps < budget) assert.ok(pinned.length >= 1, `said at least one: ${what}`);
  }
  return { answers, steps };
}

// The verdict for def with these ports known (binder ids or "out").
function verdict(code: Code, def: Id, known: string[], spec: Record<string, Fn> = {}, names: Record<Id, string> = {}) {
  const ps = params(code, def);
  const at = (p: string) => (p === "out" ? "out" : String(ps.indexOf(p)));
  return analyzer(code, names).ofMode(def, known.map(at), new Map(Object.entries(spec).map(([p, f]) => [ps.indexOf(p), f])));
}

test("backwards: the functions examples/backwards solves end, and say how many answers", () => {
  const p = load("backwards");
  const show = p.named("show numbers");
  for (const out of ["1 22 333", "1  2", "", "01"]) agrees(p.code, show, { out }, verdict(p.code, show, ["out"]));
  assert.equal(describeVerdict(verdict(p.code, show, ["out"])), "ends, any number of answers");

  const map = p.named("map"), [, change] = params(p.code, map);
  const r = makeRunner(p.code, infer(p.code, p.pres.names), { print: () => {} });
  const v = verdict(p.code, map, [change, "out"], { [change]: { k: "def", id: p.named("square") } });
  const { answers } = agrees(p.code, map, { [change]: r.value(p.named("square")), out: toList([4, 9]) }, v);
  assert.equal(answers.length, 4);
  assert.ok(v.ends && v.answers.many, describeVerdict(v));

  const m = p.named("magnitude");
  for (const out of [5, 0, -1]) agrees(p.code, m, { out }, verdict(p.code, m, ["out"]));
  const greet = p.named("greet");
  for (const out of ["hello, Ada", "goodbye"]) agrees(p.code, greet, { out }, verdict(p.code, greet, ["out"]));
  assert.equal(describeVerdict(verdict(p.code, greet, ["out"])), "ends, at most one answer");
});

test("a fold run backwards whose result doesn't shrink may not end, and doesn't", () => {
  // count(xs) = the number of items. Backwards from −1 the search tries
  // −2, −3, … forever: whole numbers don't get smaller towards a base case.
  const k = new Lang();
  const count = k.def("count");
  k.define(count, k.fn(["xs"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.int(0) },
    { variant: CONS, names: ["x", "rest"], results: [null, "n"], body: (_, [, n]) => k.call(INT_OPS.add, n!, k.int(1)) },
  ])));
  const code = base(k.code);
  const v = verdict(code, count, ["out"]);
  assert.equal(v.ends, false, describeVerdict(v));
  assert.match(v.loops[0], /isn't smaller/);
  const { steps } = agrees(code, count, { out: -1 }, v, 2000);
  assert.equal(steps, 2000);
  // Forward it ends: each part is smaller than the list.
  assert.equal(verdict(code, count, params(code, count)).ends, true);
});

test("a recursive call on something that isn't smaller may not end", () => {
  // queens' safe, backwards from true: every list of queens.
  const p = load("queens");
  const safe = p.named("safe");
  const v = verdict(p.code, safe, ["out"]);
  assert.equal(v.ends, false, describeVerdict(v));
  // It's still searching when the budget runs out (each open branch
  // asks once more after that).
  const { steps } = agrees(p.code, safe, { out: bool(true) }, v, 2000);
  assert.ok(steps >= 2000, `${steps} steps`);
});

// BACKLOG I39a, found building Tumble: a handler running a recursion that
// may not end, called on a value built at the call (`at once(settle(b))`),
// was read as ending while the checker typed it Diverge. It doesn't happen
// today; this keeps the verdict and the type together for that shape.
test("a handler running a recursion that may not end, given a built value, may not end, as typed", () => {
  const k = new Lang();
  const Ask = k.effect("Ask", [["ask", [["n", () => k.tref("type.number")]], () => k.tref("type.number"), "later"]]);
  const Box = k.type("Box", [], [["box", [["v", () => k.tref("type.number")]]]]);
  const play = k.def("play out");
  k.define(play, k.fn(["b"], (b) => k.match(b, [{ variant: Box.v.box, names: ["n"], body: ([n]) =>
    k.if(k.call(S.less, n, k.lit(0)), n, k.call(play, k.call(Box.v.box, k.call(Ask.op.ask, n)))) }])));
  const atOnce = k.def("at once");
  k.define(atOnce, k.fn(["b"], (b) => k.handle(k.call(play, b), [{ variant: Ask.op.ask, names: ["n", "rest"], body: ([n, rest]) => k.call(rest, k.call("builtin.sub", n, k.lit(1))) }])));
  const outer = k.def("outer");
  k.define(outer, k.fn(["n"], (n) => k.call(atOnce, k.call(Box.v.box, n))));
  const code = base(k.code);
  const info = infer(code, k.names);
  assert.deepEqual(info.errors, []);
  for (const d of [atOnce, outer]) {
    const t = info.typeOf.get(d)!;
    assert.ok(t.t === "fn" && t.eff.effs.includes(DIVERGE), k.names[d]);
    const v = analyzer(code, k.names).ofMode(d, ["0"]);
    assert.equal(v.ends, false, `${k.names[d]}: ${describeVerdict(v)}`);
  }
});

// BACKLOG I39b, found building Tumble: run backwards from a board of holes,
// clear's goals each answer at once, and nested one call per goal until
// the stack ran out. They now go on from a fresh stack past a depth.
// 3,000 steps (T14): without the fresh stack it overflows between 2,500
// and 3,000, and each step costs more than the last (5,000 took 54 s).
test("Tumble's clear, run backwards from a board of holes, searches within its budget instead of overflowing", () => {
  const p = load("tumble");
  const info = infer(p.code, p.pres.names);
  const r = makeRunner(p.code, info, { print: () => {} });
  const first = <T>(xs: Iterable<T>) => { for (const x of xs) return x; throw new Error("none"); };
  const board = first(r.call(r.value(p.named("new board"))));
  const holes = (v: unknown): unknown => typeof v === "number" ? -1 : v && typeof v === "object" && "fields" in v ? { ...v, fields: (v as { fields: unknown[] }).fields.map(holes) } : v;
  const out = holes(first(r.call(r.value(p.named("clear")), board)));
  let steps = 0;
  assert.doesNotThrow(() => { for (const _ of relate(p.code, p.named("clear"), { out }, { spend: () => ++steps < 3000 })) break; });
  assert.ok(steps >= 3000, `${steps} steps`);
});

// inverse(f, y) has Choice and Diverge for any f. Called with a function
// known at the call, the modes say what running that one backwards does,
// and the call's type says only that (BACKLOG L29, L47).
test("inverse is typed from the function it's given: no Diverge when it ends, no Choice when it gives one answer", () => {
  const lib = (n: string) => Object.keys(LIBRARY.names).find((x) => LIBRARY.names[x] === n && LIBRARY.code.nodes[x]?.kind === "def")!;
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const double = def("double", () => k.fn(["x"], (x) => k.call("builtin.mul", x, k.lit(2))));
  const half = def("half", () => k.fn(["y"], (y) => k.call(lib("inverse"), double, y)));
  const before = def("before", () => k.fn(["y"], (y) => k.call(lib("inverse"), k.fn(["p"], (p) => k.call("builtin.add", p, k.lit(1))), y)));
  const lengths = def("lists of length", () => k.fn(["n"], (n) => k.call(lib("inverse"), k.fn(["l"], (l) => k.call(lib("length"), l)), n)));
  const code = base(k.code);
  const info = infer(code, k.names);
  assert.deepEqual(info.errors, []);
  const row = (d: Id) => { const t = info.typeOf.get(d)!; return t.t === "fn" ? t.eff.effs.map((e) => k.names[e] ?? e).sort() : []; };
  assert.deepEqual(row(before), []);
  assert.deepEqual(row(half), [CHOICE]);
  assert.deepEqual(row(lengths), [CHOICE, DIVERGE].sort());
  const r = makeRunner(code, info, { print: () => {} });
  assert.deepEqual([...r.call(r.value(half), 10)], [5]);
  assert.deepEqual([...r.call(r.value(before), 10)], [9]);
});

test("conjugate gives back a function typed from the f it's given: plain when f run backwards is one answer", () => {
  const lib = (n: string) => Object.keys(LIBRARY.names).find((x) => LIBRARY.names[x] === n && LIBRARY.code.nodes[x]?.kind === "def")!;
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const step = def("step", () => k.fn(["x"], (x) => k.call("builtin.add", x, k.lit(1))));
  const double = def("double", () => k.fn(["x"], (x) => k.call("builtin.mul", x, k.lit(2))));
  const shifted = def("shifted double", () => k.call(lib("conjugate"), step, double));
  const scaled = def("scaled step", () => k.call(lib("conjugate"), double, step));
  const code = base(k.code);
  const info = infer(code, k.names);
  assert.deepEqual(info.errors, []);
  const row = (d: Id) => { const t = info.typeOf.get(d)!; return t.t === "fn" ? t.eff.effs.map((e) => k.names[e] ?? e).sort() : null; };
  assert.deepEqual(row(shifted), []);
  assert.deepEqual(row(scaled), [CHOICE]);
  const r = makeRunner(code, info, { print: () => {} });
  // step⁻¹(double(step(3))) = 8 − 1
  assert.deepEqual([...r.call(r.value(shifted), 3)], [7]);
});

test("one of a list built in place, asked for what isn't in it, ends", () => {
  const k = new Lang();
  const f = k.def("f");
  k.define(f, k.thunk(() => k.call(S.oneOf, k.list(k.lit(3)))));
  const code = base(k.code);
  const v = verdict(code, f, ["out"]);
  assert.equal(describeVerdict(v), "ends, any number of answers");
  for (const out of [3, 5]) agrees(code, f, { out }, v);
});

test("a direction nothing pins down is stuck, and relate gives no answer without unknowns", () => {
  // The first of a pair, backwards: the second is never known.
  const k = new Lang();
  const f = k.def("f");
  k.define(f, k.fn(["p"], (p) => k.call(FIRST, p)));
  const g = k.def("g");
  k.define(g, k.fn(["a", "b"], (a, b) => k.call(FIRST, k.call(PAIR_V, a, b))));
  const code = base(k.code);
  const v = verdict(code, f, ["out"], {}, k.names);
  assert.ok(v.stuck.includes("nothing gives p"), describeVerdict(v));
  agrees(code, f, { out: 1 }, v);
  const w = verdict(code, g, ["out"]);
  assert.ok(w.stuck.length, describeVerdict(w));
  agrees(code, g, { out: 1 }, w);
  // Forward, both are fine.
  assert.equal(describeVerdict(verdict(code, g, params(code, g))), "ends, exactly one answer");
});

test("every relational solve in the examples has a mode that isn't stuck, and its verdict", () => {
  const seen: string[] = [];
  for (const e of readdirSync(join(root, "examples")).filter((e) => existsSync(join(root, "examples", e, "code.json")))) {
    const p = load(e);
    const own = parseSaved<Code>(readFileSync(join(root, "examples", e, "code.json"), "utf8"));
    const a = analyzer(p.code, p.pres.names);
    for (const n of nodeValues(own.nodes)) {
      // A solve a relation's direction answers is a call of it (POLAR.md,
      // directions.ts): impact's `gap at` solved for s is `first touch`.
      if (!isUse(n) || directionFor(p.code, n) || planSolve(p.code, n).mode !== "relational") continue;
      const v = a.ofSolve(n)!;
      assert.equal(v.stuck.length, 0, `${e}: ${p.pres.names[useTarget(p.code.nodes, n)]}: ${describeVerdict(v)}`);
      seen.push(`${e}: ${p.pres.names[useTarget(p.code.nodes, n)] ?? useTarget(p.code.nodes, n)}: ${describeVerdict(v)}`);
    }
  }
  // Today every one of these is typed Choice, and map and show numbers
  // Diverge too (solve.ts mayLoop); step 2 of MODES.md types them from this.
  assert.deepEqual(seen.filter((s) => s.startsWith("backwards")).sort(), [
    "backwards: greet: ends, at most one answer",
    "backwards: join text: ends, any number of answers",
    "backwards: magnitude: ends, any number of answers",
    "backwards: map: ends, any number of answers",
    "backwards: show numbers: ends, any number of answers",
  ]);
  assert.ok(seen.filter((s) => s.startsWith("converter")).every((s) => s.endsWith("ends, at most one answer")), seen.join("\n"));
});

test("forward, a definition ends exactly when the checker finds no Diverge of its own", () => {
  // Forward is a mode too: every parameter known. Where a definition calls
  // a function it was passed, whether that ends is the function's own
  // effect row, which the checker adds; those are left out here. So is
  // the one place the checker is knowingly coarser: a function handed to
  // inverse is looked inside by the modes, at the call, but typed by
  // inverse's own type, which can't know it (Diverge, never too little).
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const disagree: string[] = [];
  let n = 0;
  for (const e of readdirSync(join(root, "examples")).filter((e) => existsSync(join(root, "examples", e, "code.json")))) {
    const p = load(e);
    const info = infer(p.code, p.pres.names);
    // The modes read Int inputs by the checker's types, as it does (L46).
    const a = analyzer(p.code, p.pres.names, { typeOf: info.typeOf });
    const reaches = new Map<Id, boolean>();
    const viaInverse = (d: Id): boolean => {
      if (!reaches.has(d)) {
        reaches.set(d, false);
        reaches.set(d, subtree(p.code, d).some((x) => { const t = (p.code.nodes[x] as Partial<NodeOf<"ref">>).target; return t === inverse || (!!t && t !== d && p.code.nodes[t]?.kind === "def" && viaInverse(t)); }));
      }
      return reaches.get(d)!;
    };
    const readsCell = (t?: Id) => t === CELL_OPS.read || t === CELL_OPS.readAt;
    const reads = new Map<Id, boolean>();
    const viaCellRead = (d: Id): boolean => {
      if (!reads.has(d)) {
        reads.set(d, false);
        reads.set(d, subtree(p.code, d).some((x) => { const t = (p.code.nodes[x] as Partial<NodeOf<"ref">>).target; return readsCell(t) || (!!t && t !== d && p.code.nodes[t]?.kind === "def" && viaCellRead(t)); }));
      }
      return reads.get(d)!;
    };
    for (const d of p.own.defs) {
      const body = p.code.nodes[(p.code.nodes[d] as NodeOf<"def">).body!];
      const t = info.typeOf.get(d);
      if (body?.kind !== "lambda" || t?.t !== "fn") continue;
      const v = a.ofMode(d, body.params.map((_, i) => String(i)));
      if (v.dynamic.some((x) => /only known when it runs/.test(x))) continue;
      n++;
      const diverges = t.eff.effs.includes(DIVERGE);
      if (v.ends && diverges && viaInverse(d)) continue;
      // Reading a cell, whole or at a place in it, may not end (it may be
      // a formula), which the mode of a function with its cell given
      // doesn't see: here or in a definition it calls (folders' look reads
      // its list through shown, a formula since C300a).
      if (v.ends && diverges && viaCellRead(d)) continue;
      if (v.stuck.length || v.ends === diverges) disagree.push(`${e}: ${p.pres.names[d]}: ${describeVerdict(v)}, typed ${diverges ? "" : "without "}Diverge`);
    }
  }
  assert.deepEqual(disagree, []);
  assert.ok(n > 150, `${n} definitions`);
});

// I2053: an arm the analysis can't follow counted as giving no answer, and
// a call run backwards without end was planned before one that makes what
// it reads.
test("an arm that can't be followed may answer, and a step that ends goes before one that may not", () => {
  const a = analyzer(LIBRARY.code, LIBRARY.names);
  const said = (def: string, known: string[]) => describeVerdict(a.ofMode(Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === def && LIBRARY.code.nodes[d]?.kind === "def")!, known)!);
  assert.equal(said("append", ["out"]), "ends, at least one answer");
  assert.equal(said("append", ["0", "out"]), "ends, at most one answer");
  assert.equal(said("smaller", ["0", "out"]), "ends, any number of answers");
  const sum = { text: "sum(keys of(put(m, x, 2)))", inputs: { m: "as map([(5, 1)])", x: "1" } };
  assert.deepEqual(askAll([sum]).wrong, []);
});

// I2059: the step that may not end was made so dear that sum waited for a
// list that waited for x, and neither ran.
test("a sum over a list another call makes finds what is in the list", () => {
  const asked = [
    ["sum(flat map([2, x, 1], (v) => [v]))", 7, 4], ["sum(flat map([1, x, 4], (v) => range(v)))", 9, 3],
  ] as const;
  for (const [text, out, x] of asked) {
    const { s, fill } = session();
    assert.doesNotMatch(fill("f", ["x"], text) ?? "", /^refused/);
    const names = { ...LIBRARY.names, ...s.names }, q = s.code.defs.find((d) => names[d] === "f")!, [p] = get(s.code, get(s.code, q, "def").body!, "lambda").params;
    let steps = 0, found: unknown;
    for (const a of relate(s.code, q, { out }, { names, info: infer(s.code, names), spend: () => ++steps < 3000 })) { if (!a.residual.length) found = a.values[p]; break; }
    assert.equal(found, x, text);
  }
});

// I9103: I2059's order made sum go before a call that makes its input up
// and ends, and then it never did. One that makes its input up without end
// still goes after it.
test("a sum goes after what makes its list and ends, and before what would make lists without end", () => {
  const asked: { text: string; inputs: Record<string, string>; solved: string[]; ended?: boolean }[] = [
    { text: "sum(values of(remove key(as map([(1, 4), (2, 0)]), y)))", inputs: { y: "2" }, solved: ["2"], ended: true },
    { text: "sum(items of(add item(as set([]), x)))", inputs: { x: "3" }, solved: ["3"], ended: true },
    { text: "sum(values of(put(as map([(0, 1)]), x, x)))", inputs: { x: "0" }, solved: ["0", "-1"], ended: true },
    { text: "sum(items of(set intersection(s, as set([2, 4]))))", inputs: { s: "as set([1])" }, solved: [], ended: true },
    { text: "sum(items of(add item(s, 3)))", inputs: { s: "as set([0])" }, solved: ["set of([0, 3])"] },
    { text: "sum(items of(remove item(s, 1)))", inputs: { s: "as set([1])" }, solved: ["set of([1])"] },
  ];
  for (const { text, inputs, solved, ended } of asked) {
    const r = askAll([{ text, inputs }]);
    assert.deepEqual(r.wrong, [], text);
    for (const x of solved) assert.ok(r.asked[0].solved.includes(x), `${text} finds ${r.asked[0].solved.join("; ")}`);
    if (ended) assert.ok(r.asked[0].ended, `${text} ends`);
  }
});

// I2110: where a call has an arm that waits for an input nothing gives, what
// it gives was taken as known all the same, and a sum over a
// list still waiting for x was said to end.
test("what reads a call that waits for an input may not end", () => {
  const { s, fill } = session();
  fill("stuck in", ["xs", "x"], "match xs\n  [] → [x]\n  [h, ..t] → if x ≤ h then [x, h, ..t] else [h, ..stuck in(t, x)]");
  assert.doesNotMatch(fill("f", ["xs", "x"], "sum(stuck in(xs, x))") ?? "", /^refused/);
  const names = { ...LIBRARY.names, ...s.names }, a = analyzer(s.code, names), def = (n: string) => s.code.defs.find((d) => names[d] === n)!;
  assert.equal(describeVerdict(a.ofMode(def("stuck in"), ["0"])!), "may not end (stuck in waits: nothing gives x), any number of answers");
  assert.equal(describeVerdict(a.ofMode(def("stuck in"), ["0", "out"])!), "ends, any number of answers");
  assert.equal(a.ofMode(def("stuck in"), ["0", "1"])!.ends, true);
  assert.equal(a.ofMode(def("f"), ["0", "out"])!.ends, false);
});

// I2111: a call planned to run from its value, which isn't there yet, and
// not every other input there either. Run as if the value were left out,
// these had no answer.
test("a call waiting for its value and for an input still finds them", () => {
  const { s, fill } = session();
  fill("flip onto", ["xs", "acc"], "match xs\n  [] → acc\n  [h, ..t] → flip onto(t, [h, ..acc])");
  assert.doesNotMatch(fill("f", ["y", "l"], "take(flip onto([0, 0, y], l), 3)") ?? "", /^refused/);
  const names = { ...LIBRARY.names, ...s.names }, def = (n: string) => s.code.defs.find((d) => names[d] === n)!, [y, l] = get(s.code, get(s.code, def("f"), "def").body!, "lambda").params;
  const list = (...xs: number[]): Term => xs.reduceRight<Term>((t, h) => ({ tag: CONS, fields: [h, t] }), { tag: NIL, fields: [] }), out = list(4, 0, 0);
  const found = [...relate(s.code, def("f"), { out }, { names, info: infer(s.code, names) })].map((a) => `${showTerm(a.values[y], names)}, ${showTerm(a.values[l], names)}`);
  assert.ok(found.includes("4, []"), found.join("; "));
});
