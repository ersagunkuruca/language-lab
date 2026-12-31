import { test } from "node:test";
import { answerKeys } from "../src/lang/ports.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { FN } from "../../invertible/src/expr.js";
import { root } from "../src/io.ts";
import { get, replace, type Code, type Id, type NodeOf, type Call, type Use, isUse, useTarget, nodeValues } from "../src/model.ts";
import { impl } from "../src/prelude.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, baseNames, loadProgram } from "../src/lang/load.ts";
import { differentiate, NotDifferentiable } from "../src/lang/derive.ts";
import { portLabel } from "../src/lang/equations.ts";
import { NotInvertible, relate, showTerm, type Answer } from "../src/lang/relate.ts";
import { tuplePart } from "../src/lang/std-values.ts";
import { PRELUDE_DEFS } from "../src/lang/prelude-ids.ts";
import { bool, fromList, makeRunner, runMain, showValue, toList, type Data, type Value } from "../src/lang/run.ts";
import { ARITH, ARRAY_OPS, CONS, FRAME_OPS, FRAME_V, HTML_V, INT_OPS, NIL, PAIR_V, S, SHOW_ANY, TEXT_OPS, TRUE, UNIT_V } from "../src/lang/std.ts";
import { NUMBER, showType } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";

const load = (name: string) => loadProgram(join(root, "examples", name));
const params = (code: Code, def: Id) => get(code, get(code, def, "def").body!, "lambda").params;
const take = <T,>(it: Iterable<T>, n: number) => { const out: T[] = []; if (n > 0) for (const x of it) if (out.push(x) >= n) break; return out; };
const shown = (a: Answer, port: string) => showTerm(a.values[port]);
const close = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-6 * (1 + Math.abs(b)), `${what} ${a} ≈ ${b}`);

// A little program built in place, checked, with a runner.
function program(build: (k: Lang) => void, known?: Code) {
  const k = known ? new Lang(known) : new Lang();
  build(k);
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  const named = (n: string) => k.code.defs.find((d) => k.names[d] === n)!;
  return { k, code, names, info, named };
}

test("a printer run backwards is a parser: show numbers, unfolded", () => {
  const p = load("backwards");
  const show = p.named("show numbers");
  const [numbers] = params(p.code, show);
  const answers = [...relate(p.code, show, { out: "1 22 333" })];
  assert.deepEqual(answers.map((a) => shown(a, numbers)), ["[1, 22, 333]"]);
  // Only the spelling show itself produces reads back.
  assert.equal([...relate(p.code, show, { out: "1  2" })].length, 0);
  assert.equal([...relate(p.code, show, { out: "01" })].length, 0);
  assert.deepEqual([...relate(p.code, show, { out: "" })].map((a) => shown(a, numbers)), ["[]"]);
});

test("a long list read back doesn't run out of stack: show numbers on 4,000 numbers (L18)", () => {
  // Past about 2,000 numbers the interpreter's own recursion overflowed:
  // copying a term out, forcing a bind on a bind on … a suspension, and
  // a waiting equation waking the next one.
  const p = load("backwards");
  const show = p.named("show numbers");
  const [numbers] = params(p.code, show);
  const xs = Array.from({ length: 4000 }, (_, i) => i % 97);
  const [a] = take(relate(p.code, show, { out: xs.join(" ") }), 1);
  assert.equal(shown(a, numbers), `[${xs.join(", ")}]`);
});

test("map run backwards with its function known enumerates every preimage", () => {
  const p = load("backwards");
  const r = makeRunner(p.code, infer(p.code, p.pres.names), { print: () => {} });
  const map = p.named("map");
  const [list, change] = params(p.code, map);
  const answers = [...relate(p.code, map, { [change]: r.value(p.named("square")), out: toList([4, 9]) })];
  // The schedule (MODES.md) runs the recursive call, which only takes the
  // known result apart, before square's two roots: so the first item's
  // root changes fastest.
  assert.deepEqual(answers.map((a) => shown(a, list)), ["[2, 3]", "[-2, 3]", "[2, -3]", "[-2, -3]"]);
});

test("an if run backwards is a choice over its arms, each checked against the condition", () => {
  const p = load("backwards");
  const m = p.named("magnitude");
  const [x] = params(p.code, m);
  assert.deepEqual([...relate(p.code, m, { out: 5 })].map((a) => shown(a, x)), ["-5", "5"]);
  assert.deepEqual([...relate(p.code, m, { out: 0 })].map((a) => shown(a, x)), ["0"]);
  assert.equal([...relate(p.code, m, { out: -1 })].length, 0);
});

test("arithmetic inside a function is solved simultaneously, through data", () => {
  // f(a, b) = pair(a + b, a − b): each equation has two unknowns, so this
  // needs elimination, not undoing one operation at a time.
  const p = program((k) => {
    const f = k.def("f");
    k.define(f, k.fn(["a", "b"], (a, b) => k.call(PAIR_V, k.call(B.add, a, b), k.call(B.sub, a, b))));
  });
  const f = p.named("f");
  const [a, b] = params(p.code, f);
  const [ans] = [...relate(p.code, f, { out: { tag: PAIR_V, fields: [10, 4] } })];
  assert.equal(shown(ans, a), "7");
  assert.equal(shown(ans, b), "3");
});

test("an answer the equations don't pin down says so, with what's left over", () => {
  const p = program((k) => {
    const total = k.def("total");
    k.define(total, k.fn(["xs"], (xs) => k.fold(xs, [
      { variant: NIL, names: [], body: () => k.lit(0) },
      { variant: CONS, names: ["x", "rest"], results: [null, "t"], body: ([x], [, t]) => k.call(B.add, x, t!) },
    ])));
  });
  const total = p.named("total");
  const [xs] = params(p.code, total);
  const [one, two] = take(relate(p.code, total, { out: 10 }), 2);
  assert.equal(shown(one, xs), "[10]");
  assert.deepEqual(one.free, []);
  // Two numbers that add up to 10: a line of answers, not a list of them.
  assert.deepEqual(two.free, [xs]);
  assert.equal(two.residual.length, 1);
  assert.equal(two.residual[0], "a + b = 10");
});

test("queens runs forward through the relational interpreter, and backwards finds the size of a board", () => {
  const p = load("queens");
  const q = p.named("queens");
  const [size] = params(p.code, q);
  const r = makeRunner(p.code, infer(p.code, p.pres.names), { print: () => {} });
  const forward = [...r.call(r.value(q), 5)].map((b) => JSON.stringify(fromList(b))).sort();
  const relational = [...relate(p.code, q, { [size]: 5 })].map((a) => JSON.stringify(fromList(a.values.out as Value))).sort();
  assert.deepEqual(relational, forward);
  assert.equal(forward.length, 10);
  let steps = 0;
  const [found] = take(relate(p.code, q, { out: toList([2, 0, 3, 1]) }, { spend: () => ++steps < 5000 }), 1);
  assert.equal(shown(found, size), "4");
});

test("what can't run backwards says why", () => {
  const p = program((k) => {
    const say = k.def("say");
    k.define(say, k.fn(["x"], (x) => k.seq(k.call(S.print, k.call(S.show, x)), x)));
    const slope = k.def("slope");
    k.define(slope, k.fn(["x"], (x) => k.call(k.call(S.derivative, k.fn(["y"], (y) => k.call(B.mul, y, y))), x)));
    const apply = k.def("apply");
    k.define(apply, k.fn(["f", "x"], (f, x) => k.call(f, x)));
  });
  assert.throws(() => [...relate(p.code, p.named("say"), { out: 1 })], (e) => e instanceof NotInvertible && /printing/.test(e.message));
  // derivative and calling a function only run forward: they wait until
  // their function is known. Here it is, so slope(x) = 2x is solved...
  const [x] = (p.code.nodes[(p.code.nodes[p.named("slope")] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  assert.deepEqual([...relate(p.code, p.named("slope"), { out: 1 })].map((a) => a.values[x]), [0.5]);
  // ...but a function that isn't known can't be guessed: the call is left
  // waiting, so nothing is pinned down.
  const [f, given] = params(p.code, p.named("apply"));
  const [answer] = relate(p.code, p.named("apply"), { out: 1 }, { names: { [f]: "f", [given]: "x" } });
  assert.deepEqual(answer.free.length, 2);
  assert.deepEqual(answer.residual, ["f(x) = 1"]);
});

test("backwards: types say Choice, Diverge when the search may not end, and printing is refused", () => {
  const p = load("backwards");
  const info = infer(p.code, p.pres.names);
  assert.deepEqual(info.errors, []);
  const typeOf = (n: string) => showType(info.typeOf.get(p.named(n))!, p.pres.names);
  assert.equal(typeOf("magnitudes to"), "(Float64) -> List Float64");
  assert.equal(typeOf("who was greeted"), "(Text) -> Text");
  assert.equal(typeOf("cuts"), "(Text) -> List Text");
  assert.equal(typeOf("read numbers"), "(Text) -[Choice]-> List Float64");
  assert.equal(typeOf("height on the ray"), "(Float64, Float64) -[Choice]-> Float64");
  // Without fuel it's still only Choice: reading text back unfolds a fold,
  // but each step reads a shorter text, so it ends (modes.ts). It was
  // typed Diverge before the mode analysis.
  const read = get(p.code, get(p.code, p.named("read numbers"), "def").body!, "lambda");
  const fuel = get(p.code, read.body, "call") as Call;
  const thunk = get(p.code, fuel.args[1], "lambda");
  const bare = replace(p.code, read.body, (c) => ({ ...c.nodes[thunk.body] } as never));
  assert.equal(showType(infer(bare, p.pres.names).typeOf.get(p.named("read numbers"))!, p.pres.names), "(Text) -[Choice]-> List Float64");
  // A search that may not end is Diverge, and says why: a list from how
  // many items it has counts down whole numbers, which don't get smaller.
  const c = program((k) => {
    const count = k.def("count");
    k.define(count, k.fn(["xs"], (xs) => k.fold(xs, [
      { variant: NIL, names: [], body: () => k.int(0) },
      { variant: CONS, names: ["x", "rest"], results: [null, "n"], body: (_, [, n]) => k.call(INT_OPS.add, n!, k.int(1)) },
    ])));
    const [xs] = (k.code.nodes[(k.code.nodes[count] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
    const back = k.def("lists of");
    k.define(back, k.fn(["n"], (n) => k.solve(count, { out: n }, { [xs]: "xs" }, ({ [xs]: v }) => v)));
  });
  assert.equal(showType(c.info.typeOf.get(c.named("lists of"))!, c.names), "(Int) -[Choice, Diverge]-> List a");

  const q = program((k) => {
    const say = k.def("say");
    k.define(say, k.fn(["x"], (x) => k.seq(k.call(S.print, k.call(S.show, x)), x)));
    const back = k.def("back");
    const [x] = (k.code.nodes[(k.code.nodes[say] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
    k.define(back, k.fn(["y"], (y) => k.call(S.all, k.thunk(() => k.solve(say, { out: y }, { [x]: "x" }, ({ [x]: v }) => v)))));
  });
  assert.ok(q.info.errors.some((e) => /performs Console, and a function that acts can't be run backwards/.test(e.message)), JSON.stringify(q.info.errors));
});

test("a direction with exactly one answer has no Choice, and gives its answer", () => {
  // A tuple taken apart: a tuple is always a tuple, so each value given has
  // exactly one pair of fields (modes.ts: det, and it ends).
  const c = program((k) => {
    const make = k.def("make");
    k.define(make, k.fn(["a", "b"], (a, b) => k.call(PAIR_V, a, b)));
    const [a, b] = (k.code.nodes[(k.code.nodes[make] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
    const sum = k.def("sum of");
    k.define(sum, k.fn(["p"], (p) => k.solve(make, { out: p }, { [a]: "a", [b]: "b" }, ({ [a]: x, [b]: y }) => k.call(INT_OPS.add, x, y))));
    // Text with a prefix taken off may not have it: at most one answer.
    const greet = k.def("greet");
    k.define(greet, k.fn(["who"], (who) => k.text(k.lit("hello, "), who)));
    const [who] = (k.code.nodes[(k.code.nodes[greet] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
    const name = k.def("name in");
    k.define(name, k.fn(["t"], (t) => k.call(S.first, k.thunk(() => k.solve(greet, { out: t }, { [who]: "who" }, ({ [who]: w }) => w)), k.thunk(() => k.lit("nobody")))));
  });
  assert.deepEqual(c.info.errors, []);
  assert.equal(showType(c.info.typeOf.get(c.named("sum of"))!, c.names), "((Int, Int)) -> Int");
  const r = makeRunner(c.code, c.info, { print: () => {} });
  assert.deepEqual([...r.call(r.value(c.named("sum of")), [...r.call(r.value(PAIR_V), 1, 2)][0])], [3]);
  assert.equal(showType(c.info.typeOf.get(c.named("name in"))!, c.names), "(Text) -> Text");
  assert.deepEqual([...r.call(r.value(c.named("name in")), "goodbye")], ["nobody"]);
});

test("inverse runs any function value backwards: a definition, a lambda, a builtin", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const fahrenheit = k.def("as °F");
    k.define(fahrenheit, k.fn(["c"], (c) => k.call(S.show, k.call(B.add, k.call(B.mul, c, k.lit(1.8)), k.lit(32)))));
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    k.define(k.def("from °F"), all(k.x(fahrenheit), k.lit("212")));
    k.define(k.def("halved"), all(k.fn(["x"], (x) => k.call(B.mul, x, k.lit(2))), k.lit(7)));
    k.define(k.def("parsed"), all(k.x(S.show), k.lit("2.5")));
    // A function that acts can't be searched: refused, as when solve names it.
    const loud = k.def("loud");
    k.define(loud, k.fn(["n"], (n) => k.seq(k.call(S.print, k.lit("hi")), n)));
    k.define(k.def("printed"), all(k.x(loud), k.lit(1)));
  }, LIBRARY.code);
  assert.equal(showType(c.info.typeOf.get(inverse)!, c.names), "((a) -[e]-> b, b) -[Choice, Diverge, e]-> a");
  assert.equal(c.info.errors.length, 1);
  assert.match(c.info.errors[0].message, /Console while a Choice is open/);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("from °F"), [100]);
  assert.deepEqual(run("halved"), [3.5]);
  assert.deepEqual(run("parsed"), [2.5]);
});

// Before, x · (x − 1) · (x + 1) = 0 gave 1 and 0 only: the last product was
// read as "the first factor is 0", and the other factor's root was lost.
test("a product of factors run backwards to 0 has each factor's root", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const less = (x: Id, n: number) => k.call(B.sub, x, k.lit(n));
    k.define(k.def("three"), all(k.fn(["x"], (x) => k.call(B.mul, k.call(B.mul, x, less(x, 1)), less(x, -1))), k.lit(0)));
    k.define(k.def("four"), all(k.fn(["x"], (x) => k.call(B.mul, k.call(B.mul, k.call(B.mul, less(x, 1), less(x, -2)), less(x, 3)), less(x, -4))), k.lit(0)));
    // Eleven equations: past six they sleep, and were never seen together (L301).
    k.define(k.def("five"), all(k.fn(["x"], (x) => k.call(B.mul, k.call(B.mul, k.call(B.mul, k.call(B.mul, less(x, 1), less(x, -2)), less(x, 3)), less(x, -4)), less(x, 5))), k.lit(0)));
    // Each factor is solved alone (L303): the scan of the whole product
    // reaches a thousand either way, and can't tell two roots between its
    // points from none.
    k.define(k.def("far"), all(k.fn(["x"], (x) => k.call(B.mul, less(x, 1000), less(x, -2000))), k.lit(0)));
    k.define(k.def("near"), all(k.fn(["x"], (x) => k.call(B.mul, less(x, 0.001), less(x, 0.002))), k.lit(0)));
    k.define(k.def("rooted"), all(k.fn(["x"], (x) => k.call(B.mul, k.call(B.sqrt, x), less(x, 4))), k.lit(0)));
    k.define(k.def("sum"), all(k.fn(["x"], (x) => k.call(B.add, k.call(B.mul, x, x), x)), k.lit(12)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).sort((a, b) => a - b);
  assert.deepEqual(run("three"), [-1, 0, 1]);
  assert.deepEqual(run("four"), [-4, -2, 1, 3]);
  assert.deepEqual(run("five"), [-4, -2, 1, 3, 5]);
  assert.deepEqual(run("far"), [-2000, 1000]);
  assert.deepEqual(run("near"), [0.001, 0.002]);
  assert.deepEqual(run("rooted"), [0, 4]);
  assert.deepEqual(run("sum"), [-4, 3]);
  // The answers come the closest to 0 first, and of r and −r, r first
  // (L307): the canonical answer leads, as √ gives it.
  const inOrder = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(inOrder("three"), [0, 1, -1]);
  assert.deepEqual(inOrder("four"), [1, -2, 3, -4]);
  assert.deepEqual(inOrder("sum"), [3, -4]);
});

// Typed text's show is show of anything since L299i, which only ran
// forwards: `all(inverse((x) => show(x + 0.5), "0.75"))` was empty.
test("show of anything reads a number back, as the number's own show does (L306)", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    k.define(k.def("float"), all(k.fn(["x"], (x) => k.call(SHOW_ANY, k.call(B.add, x, k.lit(0.5)))), k.lit("0.75")));
    k.define(k.def("int"), all(k.fn(["x"], (x) => k.call(S.concat, k.lit("n="), k.call(SHOW_ANY, k.call(INT_OPS.add, x, k.int(1))))), k.lit("n=5")));
    k.define(k.def("not a number"), all(k.fn(["x"], (x) => k.call(SHOW_ANY, k.call(B.add, x, k.lit(0.5)))), k.lit("0.750")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("float"), [0.25]);
  assert.deepEqual(run("int"), [4]);
  assert.deepEqual(run("not a number"), []);
});

test("a function in a variable, closed where it was first used, can be used where more happens", () => {
  // view is shown in a page's text (whose thunk's row is closed: a view
  // may read cells, not write them), then handed to inverse in a function
  // that also prints. Each use opens the row; else the two would clash.
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const shown = k.def("shown");
    k.define(shown, k.fn(["view"], (view) => k.call(HTML_V.text, k.thunk(() => k.call(view, k.lit(1))))));
    const both = k.def("both");
    // (A seq's later steps are checked first: shown comes first here.)
    k.define(both, k.fn(["view", "t"], (view, t) => k.seq(
      k.call(S.print, k.call(S.show, k.call(S.first, k.thunk(() => k.call(inverse, view, t)), k.thunk(() => k.lit(0))))),
      k.call(shown, view))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors, []);
  assert.equal(showType(c.info.typeOf.get(c.named("both"))!, c.names), "((Float64) -[View]-> Text, Text) -[Cells, Console, Diverge, Network, Log, Settings, Time]-> Html");
});

test("backwards: main prints what each function run backwards gives", () => {
  const p = load("backwards");
  const out: string[] = [];
  runMain(p.code, infer(p.code, p.pres.names), p.named("main"), { print: (s) => out.push(s) });
  assert.deepEqual(out, [
    "magnitudes to(5) = -5 5",
    "who was greeted(\"hello, Ada\") = Ada",
    "who was greeted(\"goodbye\") = nobody",
    "cuts(\"abc\") = |abc a|bc ab|c abc|",
    "read numbers(\"10 20 30\") = [10 20 30]",
    "read numbers(\"10  20\") = unreadable",
    "square roots of each([4, 9]) = [2 3] [-2 3] [2 -3] [-2 -3]",
    "missing addend(3, 10) = 7",
    "split(10, 4) = 7, 3",
    "height on the ray(3π/4, −2) = 2",
    "height on the ray(3π/4, 2) = none",
  ]);
});

// ---------------------------------------------------------------- derivatives

test("arithmetic is defined once: the evaluator uses the solver's table", () => {
  const prims = FN as unknown as Record<string, { eval: unknown }>;
  for (const op of Object.keys(impl)) assert.equal(impl[op as keyof typeof impl], prims[op].eval, op);
});

test("calculus: derivatives are generated as ordinary definitions and agree with finite differences", () => {
  const p = load("calculus");
  const info = infer(p.code, p.pres.names);
  assert.deepEqual(info.errors, []);
  const r = makeRunner(p.code, info, { print: () => {} });
  const at = (name: string, x: number) => [...r.call(r.value(p.named(name)), x)][0] as number | undefined;
  for (const f of ["cubic", "wave", "kink", "bump", "parabola", "sinc"]) {
    for (const x of [-1.5, -0.3, 0.7, 2]) {
      const h = 1e-6;
      const numeric = ((at(f, x + h) as number) - (at(f, x - h) as number)) / (2 * h);
      close(at(`${f}′`, x)!, numeric, `${f}′(${x})`);
      // and derivative(f) at run time reads the same graph
      const df = [...r.call(r.value(S.derivative), r.value(p.named(f)))][0];
      close([...r.call(df, x)][0] as number, at(`${f}′`, x)!, `derivative(${f})(${x})`);
    }
  }
  // Where sinc has no value, neither has its derivative.
  assert.equal(at("sinc′", 0), undefined);
  const typeOf = (n: string) => showType(info.typeOf.get(p.named(n))!, p.pres.names);
  assert.equal(typeOf("cubic′"), "(Float64) -> Float64");
  assert.equal(typeOf("sinc′"), "(Float64) -[Choice]-> Float64");
  assert.equal(typeOf("∂polynomial/∂x"), "(List Float64, Float64) -> Float64");
});

test("calculus: derivative(f) at run time, Newton on real functions, zeros by running backwards", () => {
  const p = load("calculus");
  const out: string[] = [];
  runMain(p.code, infer(p.code, p.pres.names), p.named("main"), { print: (s) => out.push(s) });
  assert.deepEqual(out, [
    "cubic: f(2) = 5, f′(2) = 11, root near 1: 1.324717957",
    "wave: f(2) = -2.416146837, f′(2) = -1.909297427, root near 1: 0.739085133",
    "kink: f(2) = 4, f′(2) = 4, root near 1: 9.094947017729282e-13",
    "bump: f(2) = 0.82682181, f′(2) = -0.756802495, root near 1: 7.874978974638411e-13",
    "parabola: f(2) = 2, f′(2) = 4, root near 1: 1.414213562",
    "sinc: f(2) = 0.454648713, f′(2) = -0.435397775, root near 1: 3.141592654",
    "zeros of cubic: 1.324717957",
    "zeros of x² − 2: 1.414213562 -1.414213562",
  ]);
});

test("differentiate: recursion, functions passed in, and what isn't differentiable", () => {
  const p = program((k) => {
    // x^n by recursion on a count: power′ calls power′.
    const power = k.def("power");
    k.define(power, k.fn(["x", "n"], (x, n) => k.if(k.call(S.less, n, k.lit(1)), k.lit(1), k.call(B.mul, x, k.call(power, x, k.call(B.sub, n, k.lit(1)))))));
    const cube = k.def("cube");
    k.define(cube, k.fn(["x"], (x) => k.call(power, x, k.lit(3))));
    const twice = k.def("twice");
    k.define(twice, k.fn(["f", "x"], (f, x) => k.call(f, k.call(f, x))));
    const sinsin = k.def("sin sin");
    k.define(sinsin, k.fn(["x"], (x) => k.call(twice, k.fn(["y"], (y) => k.call(B.sin, y)), x)));
    const first = k.def("first item");
    k.define(first, k.fn(["x"], (x) => k.match(k.list(x), [{ variant: CONS, names: ["h", "t"], body: ([h]) => h }], k.lit(0))));
  });
  let { code, names } = p;
  for (const f of ["cube", "sin sin"]) {
    const d = differentiate(code, names, p.named(f));
    code = d.code;
    names = { ...names, ...d.names };
  }
  const info = infer(code, names);
  assert.deepEqual(info.errors, []);
  const r = makeRunner(code, info, { print: () => {} });
  const at = (name: string, ...xs: number[]) => [...r.call(r.value(code.defs.find((d) => names[d] === name)!), ...xs)][0] as number;
  close(at("cube′", 2), 12);
  assert.ok(code.defs.some((d) => names[d] === "∂power/∂x"), "power's own derivative was generated, and calls itself");
  close(at("sin sin′", 0.5), Math.cos(Math.sin(0.5)) * Math.cos(0.5));
  assert.throws(() => differentiate(p.code, p.names, p.named("first item")), NotDifferentiable);
});

// A function's ports are its parameters' ids, and an id can be all digits
// (the backwards example's greet has one, 19718686). The solve node's label
// read it as port number 19718686 and the editor stopped drawing.
test("a parameter whose id is all digits is labelled by its name", () => {
  const { code, pres: { names } } = load("backwards");
  for (const n of nodeValues(code.nodes)) {
    if (!isUse(n)) continue;
    for (const k of [...Object.keys(n.given), ...answerKeys(code, n)]) {
      assert.equal(typeof portLabel(code, names, useTarget(code.nodes, n), k), "string", `${n.id} ${k}`);
    }
  }
  const greet = nodeValues(code.nodes).find((n): n is Use => isUse(n) && answerKeys(code, n).includes("19718686"))!;
  assert.equal(portLabel(code, names, useTarget(code.nodes, greet), "19718686"), names["19718686"]);
  assert.equal(portLabel(code, names, "builtin.concat", "1"), "b");
});

test("whole-number sums and split run backwards, so counting words backwards doesn't guess", () => {
  const p = program((k) => {
    const count = k.def("count");
    k.define(count, k.fn(["xs"], (xs) => k.fold(xs, [
      { variant: NIL, names: [], body: () => k.int(0) },
      { variant: CONS, names: ["x", "rest"], results: [null, "n"], body: (_, [, n]) => k.call(INT_OPS.add, n!, k.int(1)) },
    ])));
    const pieces = k.def("pieces");
    k.define(pieces, k.fn(["line"], (line) => k.call(TEXT_OPS.split, line, k.lit(" "))));
  });
  const count = p.named("count"), [xs] = params(p.code, count);
  let steps = 0;
  const spend = () => ++steps < 2000;
  // n + 1 = 3 gives n = 2 before the rest of the list is unfolded: the
  // three-item list is the first answer, not one found by trying lengths.
  const [three] = take(relate(p.code, count, { out: 3 }, { spend }), 1);
  assert.equal(shown(three, xs).split(",").length, 3);
  assert.ok(steps < 20, `${steps} steps`);
  // No list has −1 items: the search goes −2, −3, … until its budget ends.
  steps = 0;
  assert.deepEqual([...relate(p.code, count, { out: -1 }, { spend })], []);
  const pieces = p.named("pieces"), [line] = params(p.code, pieces);
  assert.deepEqual([...relate(p.code, pieces, { out: toList(["a", "", "b"]) })].map((a) => shown(a, line)), ['"a  b"']);
  // A piece can't hold the separator: splitting "a b" wouldn't give it back.
  assert.deepEqual([...relate(p.code, pieces, { out: toList(["a b"]) })], []);
});

test("join all and the html library's joined run backwards as split, so a printer's reader is its inverse (L172)", () => {
  const joined = LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "joined" && LIBRARY.modules.some((m) => m.title === "html" && m.exports.includes(d)))!;
  const p = program((k) => {
    const Row = k.type("Row", [], [["row", [["n", () => k.tref("type.number")], ["name", () => k.tref("type.string")]]]]);
    const line = k.def("line");
    k.define(line, k.fn(["r"], (r) => k.call(joined, k.list(k.call(S.show, k.call(Row.f["row.n"], r)), k.call(Row.f["row.name"], r)), k.lit("|"))));
    const parts = k.def("parts");
    k.define(parts, k.fn(["xs"], (xs) => k.call(TEXT_OPS.joinAll, xs, k.lit(", "))));
  }, LIBRARY.code);
  const [r] = params(p.code, p.named("line"));
  assert.deepEqual([...relate(p.code, p.named("line"), { out: "12|Ada" })].map((a) => shown(a, r).replace(/^\w+\(/, "row(")), ['row(12, "Ada")']);
  const [xs] = params(p.code, p.named("parts"));
  assert.deepEqual([...relate(p.code, p.named("parts"), { out: "a, b, c" })].map((a) => shown(a, xs)), ['["a", "b", "c"]']);
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
});

test("a search's step budget bounds the equation solver's work too", () => {
  // safe(column, placed) = true, backwards: every list of queens, with
  // equations growing per queen. The solver ran between the interpreter's
  // steps without spending, so after eight answers it never came back.
  const p = load("queens");
  let steps = 0;
  const answers = [...relate(p.code, p.named("safe"), { out: bool(true) }, { spend: () => ++steps <= 2000 })];
  assert.ok(answers.length >= 5, `${answers.length} answers`);
  // Once the budget is gone, each open branch asks once more and stops.
  assert.ok(steps < 3000, `${steps} steps`);
});

test("an arm's checks cut it before its calls run: fib(n) = 4 runs out of budget, not stack (L82)", () => {
  // fib(n) = if n = 1 or n = 2 then n else fib(n − 1) + fib(n − 2). In the
  // else arm, n ≠ 1 and n ≠ 2 wait before the calls, so a guess of n = 2
  // there is dropped before fib(0), which would recurse forever, starts.
  const k = new Lang();
  const fib = k.def("fib");
  let n = "";
  k.define(fib, k.fn(["n"], (x) => ((n = x), k.if(k.call(S.or, k.equal(x, k.lit(1)), k.equal(x, k.lit(2))), x,
    k.call(B.add, k.call(fib, k.call(B.sub, x, k.lit(1))), k.call(fib, k.call(B.sub, x, k.lit(2))))))));
  const code = base(k.code), names = baseNames(k.names);
  assert.deepEqual(infer(code, names).errors, []);
  let steps = 0;
  const spend = () => ++steps <= 5000;
  const [first] = relate(code, fib, { out: 8 }, { names, spend });
  assert.equal(showTerm(first.values[n]), "5");
  assert.ok(steps < 85, `${steps} steps`);
  // No tree adds up to 4: the search goes on until its budget ends.
  steps = 0;
  assert.deepEqual([...relate(code, fib, { out: 4 }, { names, spend })], []);
});

test("waiting equations and checks sleep until what they read is known: a step costs the same at any depth (L83)", () => {
  // Past its first answer the search walks on forever, leaving one waiting
  // equation (n = n₁ + 1) and one waiting check (n₁ ≠ 0) per level.
  // Re-reading them all at every step made 2,000 steps take about a minute.
  // fibFast was the example until L83b stopped its walk; the Fibonacci
  // numbers with signs that take turns (1, 1, 0, 1, −1, 2, −3, …) go both
  // ways, so nothing bounds them.
  const k = new Lang();
  const signed = k.def("signed"), fast = k.def("signedFib");
  let n = "";
  k.define(signed, k.fn(["a", "b", "k"], (a, b, i) => k.if(k.equal(i, k.lit(0)), a, k.call(signed, b, k.call(B.sub, a, b), k.call(B.sub, i, k.lit(1))))));
  k.define(fast, k.fn(["n"], (x) => ((n = x), k.call(signed, k.lit(1), k.lit(1), x))));
  const code = base(k.code), names = baseNames(k.names);
  let steps = 0;
  const started = Date.now();
  const answers = [...relate(code, fast, { out: 13 }, { names, spend: () => ++steps < 20000 })];
  assert.deepEqual(answers.map((a) => showTerm(a.values[n])), ["9"]);
  // The walk now ends where the numbers outgrow a Float64 (about the
  // 1,476th, L125b: relate.ts fails a value that isn't finite), still
  // far past where re-reading every waiting equation got slow.
  assert.ok(steps > 1400 && steps < 20000, `${steps} steps`);
  assert.ok(Date.now() - started < 10000, `${Date.now() - started} ms`);
});

test("Int sums run backwards asleep too: fibFast over Ints past its first answer (L86b)", () => {
  const k = new Lang();
  const fib3 = k.def("fib3"), fast = k.def("fibFast");
  let n = "";
  k.define(fib3, k.fn(["a", "b", "k"], (a, b, i) => k.if(k.equal(i, k.lit(0)), a, k.call(fib3, b, k.call(ARITH.add, a, b), k.call(ARITH.sub, i, k.lit(1))))));
  k.define(fast, k.fn(["n"], (x) => ((n = x), k.call(fib3, k.lit(1), k.lit(1), x))));
  const code = base(k.code), names = baseNames(k.names);
  let steps = 0;
  const started = Date.now();
  const answers = [...relate(code, fast, { out: 8 }, { names, spend: () => ++steps < 20000 })];
  // n is found, not left waiting: a check that passes lets what woke with it run.
  assert.deepEqual(answers.map((a) => [showTerm(a.values[n]), a.residual]), [["5", []]]);
  assert.ok(Date.now() - started < 10000, `${Date.now() - started} ms`);
});

test("a search stops when a recursion can't reach its answer any more: fibFast(n) = 8 ends after n = 5 (L83b)", () => {
  // fib3(13, 21, k) = 8 can't be: every call it makes has a at 13 or more,
  // and it returns some call's a (bounds.ts, intervals with widening).
  const k = new Lang();
  const fib3 = k.def("fib3"), fast = k.def("fibFast"), halves = k.def("halves"), down = k.def("down");
  let n = "", h = "", d = "";
  k.define(fib3, k.fn(["a", "b", "k"], (a, b, i) => k.if(k.equal(i, k.lit(0)), a, k.call(fib3, b, k.call(ARITH.add, a, b), k.call(ARITH.sub, i, k.lit(1))))));
  k.define(fast, k.fn(["n"], (x) => ((n = x), k.call(fib3, k.lit(1), k.lit(1), x))));
  // The same over Float64: 0.5, 0.5, 1, 1.5, 2.5, 4, …
  k.define(halves, k.fn(["n"], (x) => ((h = x), k.call(fib3, k.at(NUMBER, 0.5), k.at(NUMBER, 0.5), x))));
  // And over exact fractions, what decimals nothing settles are (L299):
  // the 4 asked for is 4/1, and the bounds follow a fraction as the
  // doubles around it (L299b).
  const exact = k.def("exact halves"), shifted = k.def("shifted");
  let e = "", sh = "";
  k.define(exact, k.fn(["n"], (x) => ((e = x), k.call(fib3, k.lit(0.5), k.lit(0.5), x))));
  // A fraction written inside the recursion: a + 0.25 each step from 0.1.
  const climb = k.def("climb");
  k.define(climb, k.fn(["a", "k"], (a, i) => k.if(k.equal(i, k.lit(0)), a, k.call(climb, k.call(ARITH.add, a, k.lit(0.25)), k.call(ARITH.sub, i, k.lit(1))))));
  k.define(shifted, k.fn(["n"], (x) => ((sh = x), k.call(climb, k.lit(0.1), x))));
  // Counting down: down(a, k) = if k = 0 then a else down(a − 1, k − 1).
  // a only falls, so once it is below 3, down(a, k) = 3 can't be.
  const count = k.def("count");
  k.define(count, k.fn(["a", "k"], (a, i) => k.if(k.equal(i, k.lit(0)), a, k.call(count, k.call(ARITH.sub, a, k.lit(1)), k.call(ARITH.sub, i, k.lit(1))))));
  k.define(down, k.fn(["k"], (x) => ((d = x), k.call(count, k.lit(10), x))));
  const code = base(k.code), names = baseNames(k.names);
  assert.deepEqual(infer(code, names).errors, []);
  const solve = (f: Id, out: number, p: string) => {
    let steps = 0;
    const answers = [...relate(code, f, { out }, { names, spend: () => ++steps < 20000 })];
    assert.ok(steps < 20000, `the search ended on its own (${steps} steps)`);
    return answers.map((a) => showTerm(a.values[p]));
  };
  assert.deepEqual(solve(fast, 8, n), ["5"]);
  assert.deepEqual(solve(fast, 144, n), ["11"]);
  // Not a Fibonacci number: no answer, and the search says so.
  assert.deepEqual(solve(fast, 9, n), []);
  assert.deepEqual(solve(halves, 4, h), ["5"]);
  assert.deepEqual(solve(exact, 4, e), ["5"]);
  assert.deepEqual(solve(exact, 5, e), []);
  // 0.1 + 3 · 0.25 = 0.85 exactly, which the Float64 sum isn't.
  assert.deepEqual(solve(shifted, 0.85, sh), ["3"]);
  assert.deepEqual(solve(shifted, 0.9, sh), []);
  assert.deepEqual(solve(down, 3, d), ["7"]);
});

// A whole literal is an Int (L86b), so x · 3 + 1 = 13 runs on Int multiply:
// a factor from the other and out when it divides exactly, x · x from its
// whole square roots.
test("Int products run backwards: x · 3 + 1 = 13, x · x = 16, and none when it doesn't divide", () => {
  const k = new Lang();
  const one = (name: string, body: (x: Id) => Id) => { const d = k.def(name); let p = ""; k.define(d, k.fn(["x"], (x) => ((p = x), body(x)))); return () => ({ d, p }); };
  const linear = one("linear", (x) => k.call(ARITH.add, k.call(ARITH.mul, x, k.lit(3)), k.lit(1)));
  // + 0 makes it Int's; x · x alone is a Float64's, as nothing fixes it.
  const square = one("square", (x) => k.call(ARITH.add, k.call(ARITH.mul, x, x), k.lit(0)));
  const zero = one("zero", (x) => k.call(ARITH.mul, k.lit(0), x));
  const code = base(k.code), names = baseNames(k.names);
  const solve = (f: () => { d: Id; p: Id }, out: number) => {
    const { d, p } = f();
    return [...relate(code, d, { out }, { names, spend: () => true })].map((a) => [showTerm(a.values[p]), a.residual.length]);
  };
  assert.deepEqual(solve(linear, 13), [["4", 0]]);
  assert.deepEqual(solve(linear, 12), []);
  assert.deepEqual(solve(square, 16), [["4", 0], ["-4", 0]]);
  // 1 has two roots as every square but 0 (L299j: it gave only 1).
  assert.deepEqual(solve(square, 1), [["1", 0], ["-1", 0]]);
  assert.deepEqual(solve(square, 15), []);
  assert.deepEqual(solve(zero, 5), []);
  // Any x fits 0 · x = 0: tried the nearest 0 first, without end (L415).
  const { d, p } = zero(), firsts: string[] = [];
  for (const a of relate(code, d, { out: 0 }, { names, spend: () => true })) { firsts.push(showTerm(a.values[p])); if (firsts.length === 3) break; }
  assert.deepEqual(firsts, ["0", "1", "-1"]);
});

// L90: with two sides unknown an Int operation is also an equation for the
// solver, its unknowns whole, so Int polynomials run backwards as Float64's
// do; an answer that isn't whole is none.
test("Int polynomials run backwards: x · x + x = 12 gives 3 and −4, and = 11 gives none", () => {
  const k = new Lang();
  const poly = k.def("poly");
  let p = "";
  k.define(poly, k.fn(["x"], (x) => ((p = x), k.call(ARITH.add, k.call(ARITH.add, k.call(ARITH.mul, x, x), x), k.lit(0)))));
  const code = base(k.code), names = baseNames(k.names);
  const solve = (out: number) => [...relate(code, poly, { out }, { names, spend: () => true })].map((a) => [showTerm(a.values[p]), a.residual.length]);
  assert.deepEqual(solve(12).sort(), [["-4", 0], ["3", 0]]);
  assert.deepEqual(solve(11), []);
});

// L38: a whole literal makes the generic ops Int's, and Int's · runs
// backwards in the checker's modes as in relate.ts, so neither is planned
// as Float64's equations: both check, and run in whole numbers.
test("Int run backwards through solve: x · 3 + 1 = 13 with Int's own ops or the generic ones", () => {
  for (const generic of [false, true]) {
    const [add, mul] = generic ? [ARITH.add, ARITH.mul] : [INT_OPS.add, INT_OPS.mul];
    const p = program((k) => {
      const f = k.def("f");
      let x = "";
      k.define(f, k.fn(["x"], (v) => ((x = v), k.call(add, k.call(mul, v, k.int(3)), k.int(1)))));
      const main = k.def("main");
      k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.fn([], () => k.solve(f, { out: k.int(13) }, { [x]: "x" }, ({ [x]: v }) => v)))))));
    });
    assert.deepEqual(p.info.errors.map((e) => e.message), [], `generic: ${generic}`);
    assert.equal(showType(p.info.typeOf.get(p.named("f"))!, p.names), "(Int) -> Int");
    const out: string[] = [];
    runMain(p.code, p.info, p.named("main"), { print: (s) => out.push(s) });
    assert.deepEqual(out, ["1"], `generic: ${generic}`);
  }
});

// L38's open end: no Int literal in the function, only in what the solve
// gives it. A given that is an Int makes the solve a whole-number one, so
// the generic definition runs backwards at Int (arith.ts copies it there, as
// it does for a call): x · n + n = 12 at n = 3 gives 3, and = 13 none.
test("a generic function solved with an Int given runs in whole numbers", () => {
  for (const [out, want] of [[12, "[3]"], [13, "[]"]] as const) {
    const p = program((k) => {
      const f = k.def("f");
      let x = "", n = "";
      k.define(f, k.fn(["x", "n"], (v, w) => ((x = v), (n = w), k.call(ARITH.add, k.call(ARITH.mul, v, w), w))));
      const main = k.def("main");
      k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.all, k.fn([], () => k.solve(f, { [n]: k.int(3), out: k.int(out) }, { [x]: "x" }, ({ [x]: v }) => v)))))));
    });
    assert.deepEqual(p.info.errors.map((e) => e.message), []);
    const printed: string[] = [];
    runMain(p.code, p.info, p.named("main"), { print: (s) => printed.push(s) });
    assert.deepEqual(printed, [want]);
  }
});

// L38's last open end: the given is an input of the enclosing definition,
// whose type is fixed as an Int only after the solve is read (by Int's
// show here). The solve waits for it, then runs in whole numbers.
test("a solve whose given is fixed as an Int later in the definition runs in whole numbers", () => {
  for (const [out, want] of [[12, "[3]3"], [13, "[]3"]] as const) {
  const p = program((k) => {
    const f = k.def("f");
    let x = "", n = "";
    k.define(f, k.fn(["x", "n"], (v, w) => ((x = v), (n = w), k.call(ARITH.add, k.call(ARITH.mul, v, w), w))));
    const g = k.def("g");
    k.define(g, k.fn(["m"], (m) => k.call(S.concat, k.call(SHOW_ANY, k.call(S.all, k.fn([], () => k.solve(f, { [n]: m, out: k.lit(out) }, { [x]: "x" }, ({ [x]: v }) => v)))), k.call(INT_OPS.show, m))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(g, k.int(3)))));
  });
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.equal(showType(p.info.typeOf.get(p.named("g"))!, p.names), "(Int) -> Text");
  const printed: string[] = [];
  runMain(p.code, p.info, p.named("main"), { print: (s) => printed.push(s) });
  assert.deepEqual(printed, [want]);
  }
});

// I227: a function generic over a number type is Int's when a whole
// literal is all that types it (arith.ts), so run backwards from a rate of
// 0.2 its Int multiply divided 300 by 1.2 as a BigInt, and the host's
// error came out. Given a number that isn't whole, it runs as its copy at
// Float64, as a caller at Float64 would; given whole numbers, as Int's.
test("a function generic over a number type runs backwards at Float64 when given a number that isn't whole (I227)", () => {
  const { k, code, info, named } = program((k) => {
    const f = k.def("total price");
    k.define(f, k.fn(["net", "rate"], (net, rate) => k.call(ARITH.mul, net, k.call(ARITH.add, k.lit(1), rate))));
  });
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const f = named("total price");
  assert.match(showType(info.subst.zonk(info.typeOf.get(f)!), k.names), /^\(a, a\) -> a/);
  const [net, rate] = params(code, f);
  const answers = [...relate(code, f, { [rate]: 0.2, out: 300 })];
  assert.deepEqual(answers.map((a) => a.values[net]), [250]);
  // Whole numbers: Int's, and the net that's whole.
  assert.deepEqual([...relate(code, f, { [rate]: 1, out: 300 })].map((a) => a.values[net]), [150]);
  assert.deepEqual([...relate(code, f, { [rate]: 1, out: 301 })].map((a) => a.values[net]), []);
});

// The same where the number is compared too, as tiles' apart: it said
// "subtract is Int's here".
test("a function that compares its number runs backwards from one that isn't whole (I4020)", () => {
  const { code, named } = program((k) => {
    const f = k.def("apart");
    k.define(f, k.fn(["v"], (v) => k.if(k.call(ARITH.less, v, k.lit(0)), k.call(ARITH.sub, k.lit(0), v), v)));
  });
  const f = named("apart"), [v] = params(code, f);
  assert.deepEqual([...relate(code, f, { out: 0.5 })].map((a) => a.values[v]).sort(), [-0.5, 0.5]);
});

// An Int's operation given a number that isn't whole refuses in Ters's
// words, naming the operation, instead of the host's BigInt error.
test("an Int operation run backwards from a number that isn't whole says so (I227)", () => {
  const { code, named } = program((k) => {
    const f = k.def("scaled");
    k.define(f, k.fn(["x"], (x) => k.call(INT_OPS.mul, x, k.int(3))));
  });
  const f = named("scaled");
  assert.throws(() => [...relate(code, f, { out: 7.5 })], (e) => e instanceof NotInvertible && /isn't a whole number/.test(e.message));
});

// An Int's power to a known exponent is the product written out (L299p):
// power(x, 2) = 4 was no answer where x · x = 4 gave 2 and −2.
test("an Int's known power run backwards finds its whole roots", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const to = (n: number) => k.fn(["x"], (x) => k.call(INT_OPS.power, x, k.int(n)));
    k.define(k.def("square"), all(to(2), k.int(4)));
    k.define(k.def("cube"), all(to(3), k.int(-8)));
    k.define(k.def("none"), all(to(2), k.int(5)));
    k.define(k.def("tenth"), all(to(10), k.int(1024)));
    k.define(k.def("with itself"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(INT_OPS.power, x, k.int(2)), x)), k.int(12)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("square"), [2, -2]);
  assert.deepEqual(run("cube"), [-2]);
  assert.deepEqual(run("none"), []);
  assert.deepEqual(run("tenth"), [2, -2]);
  assert.deepEqual(run("with itself"), [3, -4]);
});

// L308: abs run backwards gave nothing at Int (int.abs only ran forward),
// and −r before r at a fraction (its arms' order).
test("abs run backwards: both sizes' numbers, the positive first", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const size = (abs: Id) => k.fn(["x"], (x) => k.call(abs, x));
    k.define(k.def("int"), all(size(INT_OPS.abs), k.int(2)));
    k.define(k.def("zero"), all(size(INT_OPS.abs), k.int(0)));
    k.define(k.def("none"), all(size(INT_OPS.abs), k.int(-2)));
    k.define(k.def("shifted"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(INT_OPS.abs, x), k.int(1))), k.int(3)));
    k.define(k.def("fraction"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.show, k.call(ARITH.sub, k.call(inverse, size(ARITH.abs), k.lit(2.5)), k.lit(0.5)))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("int"), [2, -2]);
  assert.deepEqual(run("zero"), [0]);
  assert.deepEqual(run("none"), []);
  assert.deepEqual(run("shifted"), [2, -2]);
  assert.deepEqual(run("fraction"), ["2", "-3"]);
});

// L311: an Int polynomial went to the scan, which reaches a thousand
// either way and can't tell a double root from none.
test("an Int polynomial run backwards finds every whole root, however far", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const i = INT_OPS, quadratic = (b: number, c0: number) => k.fn(["x"], (x) => k.call(i.add, k.call(i.sub, k.call(i.mul, x, x), k.call(i.mul, k.int(b), x)), k.int(c0)));
    k.define(k.def("double"), all(quadratic(2000, 1000000), k.int(0)));
    k.define(k.def("far"), all(quadratic(3000, 2000000), k.int(0)));
    k.define(k.def("near"), all(quadratic(1, 0), k.int(12)));
    k.define(k.def("cube"), all(k.fn(["x"], (x) => k.call(i.mul, k.call(i.mul, x, x), x)), k.int(8000000000)));
    k.define(k.def("not whole"), all(k.fn(["x"], (x) => k.call(i.mul, k.int(2), x)), k.int(7)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("double"), [1000]);
  assert.deepEqual(run("far"), [1000, 2000]);
  assert.deepEqual(run("near"), [-3, 4]);
  assert.deepEqual(run("cube"), [2000]);
  assert.deepEqual(run("not whole"), []);
});

// L310 (Ersagun's card, 2026-12-01): remainder run backwards listed
// nothing, though answers exist; endlessly many, so the nearest, as a
// periodic family's are.
// Endless, nearest first (R14 §2): with fuel, as many as it gives.
test("an Int's remainder run backwards lists the nearest answers", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.fuel, k.int(200), k.thunk(() => k.call(inverse, f, y))))));
    const by = (n: number) => k.fn(["x"], (x) => k.call(INT_OPS.remainder, x, k.int(n)));
    k.define(k.def("thirds"), all(by(3), k.int(1)));
    k.define(k.def("negative"), all(by(-3), k.int(-1)));
    k.define(k.def("too big"), all(by(3), k.int(5)));
    k.define(k.def("wrong sign"), all(by(3), k.int(-1)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as number[];
  assert.deepEqual(run("thirds").slice(0, 6), [1, -2, 4, -5, 7, -8]);
  // Past the 64 rounds it once stopped at.
  assert.equal(run("thirds").length, 200);
  assert.ok(run("thirds").map(Number).includes(250));
  assert.deepEqual(run("negative").slice(0, 4), [-1, 2, -4, 5]);
  assert.deepEqual(run("too big"), []);
  assert.deepEqual(run("wrong sign"), []);
});

// I413: remainder(x, 4) + x = 14 listed nothing: with neither the
// number nor its remainder known, the remainder is between 0 and the
// divisor, on its side, and each is tried.
test("an Int's remainder with neither side known is tried between 0 and the divisor", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const plus = (n: number) => k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(INT_OPS.remainder, x, k.int(n)), x));
    k.define(k.def("plus"), all(plus(4), k.int(14)));
    k.define(k.def("negative"), all(plus(-4), k.int(14)));
    k.define(k.def("tens"), all(k.fn(["x"], (x) => k.call(INT_OPS.sub, x, k.call(INT_OPS.remainder, x, k.int(10)))), k.int(20)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(run("plus"), [11, 13]);
  assert.deepEqual(run("negative"), [15, 17]);
  assert.deepEqual(run("tens"), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
});

// I417: an Int's quotient with neither side known is x = b·q + r, r its
// remainder: quotient(x, 4) + x = 25 is 20 (the I413 patch had also gone
// into quotient's rule, holding the quotient to 0..3), and with the
// remainder beside it each of its tries finds its x.
test("an Int's quotient with neither side known is found through x = b·q + r", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, k.int(y)))));
    const q = (x: Id, n: number) => k.call(INT_OPS.quotient, x, k.int(n)), rem = (x: Id) => k.call(INT_OPS.remainder, x, k.int(4));
    k.define(k.def("plus"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, q(x, 4), x)), 25));
    k.define(k.def("below"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, q(x, 4), x)), -5));
    k.define(k.def("negative"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, q(x, -4), x)), 25));
    k.define(k.def("both"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, rem(x), q(x, 4))), 6));
    k.define(k.def("whole"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, rem(x), k.call(INT_OPS.mul, q(x, 4), k.int(4)))), 13));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(run("plus"), [20]);
  assert.deepEqual(run("below"), [-4]);
  assert.deepEqual(run("negative"), [34]);
  assert.deepEqual(run("both"), [15, 18, 21, 24]);
  assert.deepEqual(run("whole"), [13]);
});

// L313: a Float64 polynomial's roots past the scan (a thousand either
// way) were lost; they come exactly, after what the scan finds.
test("a Float64 polynomial run backwards finds its roots past the scan", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const less = (n: number) => k.fn(["x"], (x) => k.call(B.sub, k.call(B.mul, x, x), k.call(B.mul, k.lit(n), x)));
    k.define(k.def("far"), all(less(3000), k.lit(-2000000)));
    k.define(k.def("one near"), all(less(5000), k.lit(1)));
    k.define(k.def("near"), all(less(1), k.lit(12)));
    k.define(k.def("none"), all(k.fn(["x"], (x) => k.call(B.mul, x, x)), k.lit(-4000000)));
    k.define(k.def("cube"), all(k.fn(["x"], (x) => k.call(B.mul, k.call(B.mul, x, x), x)), k.lit(8000000000)));
    // L314: a coefficient that isn't whole is the fraction it is.
    k.define(k.def("not whole"), all(less(1000.5), k.lit(0)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as number[];
  assert.deepEqual(run("far"), [1000, 2000]);
  assert.deepEqual(run("one near").map((x) => +x.toFixed(4)), [-0.0002, 5000.0002]);
  assert.deepEqual(run("near"), [-3, 4]);
  assert.deepEqual(run("none"), []);
  assert.deepEqual(run("cube"), [2000]);
  assert.deepEqual(run("not whole"), [0, 1000.5]);
});

// L315: an Int's abs beside its own input (neither side known) waited for
// one of them for ever; it is an equation the solver takes with the rest.
test("an Int's abs beside its own input run backwards", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const i = INT_OPS;
    k.define(k.def("sum"), all(k.fn(["x"], (x) => k.call(i.add, k.call(i.abs, x), x)), k.int(4)));
    k.define(k.def("odd"), all(k.fn(["x"], (x) => k.call(i.add, k.call(i.abs, x), x)), k.int(3)));
    k.define(k.def("two"), all(k.fn(["x"], (x) => k.call(i.add, k.call(i.abs, x), k.call(i.abs, k.call(i.sub, x, k.int(4))))), k.int(6)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("sum"), [2]);
  assert.deepEqual(run("odd"), []);
  // Arm by arm since L420 (x and above 0 first), as abs(x − 1) = 2 is 3, −1.
  assert.deepEqual(run("two"), [5, -1]);
});

// L317: an Int's quotient run backwards listed nothing; division rounds
// down, so as many answers as the divisor's size.
test("an Int's quotient run backwards lists what divides to it", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const by = (n: number) => k.fn(["x"], (x) => k.call(INT_OPS.quotient, x, k.int(n)));
    k.define(k.def("thirds"), all(by(3), k.int(2)));
    k.define(k.def("below"), all(by(3), k.int(-1)));
    k.define(k.def("around"), all(by(5), k.int(0)));
    k.define(k.def("negative"), all(by(-3), k.int(2)));
    k.define(k.def("by nothing"), all(by(0), k.int(2)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("thirds"), [6, 7, 8]);
  assert.deepEqual(run("below"), [-1, -2, -3]);
  assert.deepEqual(run("around"), [0, 1, 2, 3, 4]);
  assert.deepEqual(run("negative"), [-6, -7, -8]);
  assert.deepEqual(run("by nothing"), []);
});

// L314: an equation that isn't a polynomial has no exact roots to look
// past the scan with; where the scan finds nothing it looks once more,
// much further.
test("a Float64 equation that isn't a polynomial is looked for past the scan when it finds nothing", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const rooted = k.fn(["x"], (x) => k.call(B.add, k.call(B.sqrt, x), x));
    k.define(k.def("far"), all(rooted, k.lit(1002000)));
    k.define(k.def("near"), all(rooted, k.lit(6)));
    k.define(k.def("none"), all(rooted, k.lit(-5)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as number[];
  assert.deepEqual(run("far").map((x) => +x.toFixed(3)), [1000999.5]);
  assert.deepEqual(run("near"), [4]);
  assert.deepEqual(run("none"), []);
});

// L333: reverse run backwards is reverse. As its own code the search
// found the list and then tried every longer one, with no end.
test("reverse run backwards ends: the list is the answer turned round", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), reverse = find("reverse"), append = find("append");
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.lit(x), tail), NIL);
    k.define(k.def("three"), all(k.fn(["xs"], (xs) => k.call(reverse, xs)), items(1, 2, 3)));
    k.define(k.def("none"), all(k.fn(["xs"], (xs) => k.call(reverse, xs)), items()));
    k.define(k.def("inside"), all(k.fn(["xs"], (xs) => k.call(append, k.call(reverse, xs), items(4))), items(3, 2, 1, 4)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((v) => fromList(v));
  assert.deepEqual(run("three"), [[3, 2, 1]]);
  assert.deepEqual(run("none"), [[]]);
  assert.deepEqual(run("inside"), [[1, 2, 3]]);
});

// L334: sort run backwards lists the answer's orders, each once, and
// ends. As its own code the search tried longer lists with no end.
test("sort run backwards lists the orders of the answer", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sort = find("sort");
  const c = program((k) => {
    const sorted = k.fn(["xs"], (xs) => k.call(sort, xs));
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.lit(x), tail), NIL);
    const all = (y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, sorted, y))));
    k.define(k.def("two"), all(items(1, 2)));
    k.define(k.def("a pair in it"), all(items(1, 1, 2)));
    k.define(k.def("out of order"), all(items(2, 1)));
    k.define(k.def("none"), all(items()));
    k.define(k.def("six"), k.thunk(() => k.call(S.count, k.thunk(() => k.call(inverse, sorted, items(1, 2, 3, 4, 5, 6))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((v) => fromList(v));
  assert.deepEqual(run("two"), [[1, 2], [2, 1]]);
  assert.deepEqual(run("a pair in it"), [[1, 1, 2], [1, 2, 1], [2, 1, 1]]);
  assert.deepEqual(run("out of order"), []);
  assert.deepEqual(run("none"), [[]]);
  assert.equal(Number([...r.call(r.value(c.named("six")))][0]), 720);
});

// L335: repeated run backwards, for the text and for how many times.
test("repeated run backwards finds the text, or how many times", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), repeated = find("repeated");
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const text = (n: number) => k.fn(["x"], (x) => k.call(repeated, x, k.int(n)));
    const times = k.fn(["n"], (n) => k.call(repeated, k.lit("ab"), n));
    k.define(k.def("twice"), all(text(2), k.lit("abab")));
    k.define(k.def("three times"), all(text(3), k.lit("ababab")));
    k.define(k.def("not twice"), all(text(2), k.lit("abc")));
    k.define(k.def("no times"), all(text(0), k.lit("")));
    k.define(k.def("inside"), all(k.fn(["x"], (x) => k.call(S.concat, k.call(repeated, x, k.int(2)), k.lit("!"))), k.lit("haha!")));
    k.define(k.def("how many"), all(times, k.lit("ababab")));
    k.define(k.def("none of it"), all(times, k.lit("")));
    k.define(k.def("not of it"), all(times, k.lit("aba")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((v) => (typeof v === "bigint" ? Number(v) : v));
  assert.deepEqual(run("twice"), ["ab"]);
  assert.deepEqual(run("three times"), ["ab"]);
  assert.deepEqual(run("not twice"), []);
  assert.deepEqual(run("no times"), []);
  assert.deepEqual(run("inside"), ["ha"]);
  assert.deepEqual(run("how many"), [3]);
  assert.deepEqual(run("none of it"), [0]);
  assert.deepEqual(run("not of it"), []);
});

// L336: an Int's range run backwards listed nothing (only the Float64
// range's rule read its answer). It is the answer's length, checked by
// running it; an empty answer has 0 and the negatives, the nearest.
test("an Int's range run backwards is the answer's length", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.range, x)), y))));
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    k.define(k.def("three"), all(items(0, 1, 2)));
    k.define(k.def("not a range"), all(items(0, 2)));
    k.define(k.def("none"), all(items()));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("three"), [3]);
  assert.deepEqual(run("not a range"), []);
  assert.deepEqual(run("none").slice(0, 3), [0, -1, -2]);
  assert.equal(run("none").length, 65);
});

// L338: characters run backwards listed nothing. It is the items joined,
// when each is one character.
test("characters run backwards joins them, when each is one character", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), reverse = find("reverse");
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const items = (...xs: string[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.lit(x), tail), NIL);
    const chars = k.fn(["t"], (t) => k.call(TEXT_OPS.characters, t));
    k.define(k.def("two"), all(chars, items("a", "é")));
    k.define(k.def("not one each"), all(chars, items("ab", "c")));
    k.define(k.def("none"), all(chars, items()));
    k.define(k.def("turned"), all(k.fn(["t"], (t) => k.call(reverse, k.call(TEXT_OPS.characters, t))), items("c", "b", "a")));
    // graphemes the same (L353): a letter and its accent are one, so not two.
    const seen = k.fn(["t"], (t) => k.call(TEXT_OPS.graphemes, t));
    k.define(k.def("seen"), all(seen, items("a", "e\u0301")));
    k.define(k.def("accent apart"), all(seen, items("e", "\u0301")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("two"), ["aé"]);
  assert.deepEqual(run("not one each"), []);
  assert.deepEqual(run("none"), [""]);
  assert.deepEqual(run("turned"), ["abc"]);
  assert.deepEqual(run("seen"), ["ae\u0301"]);
  assert.deepEqual(run("accent apart"), []);
});

// L339: character code and character run backwards listed nothing. Each
// is the other.
test("character code and character run backwards are each other", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const code = k.fn(["t"], (t) => k.call(TEXT_OPS.code, t)), char = k.fn(["n"], (n) => k.call(TEXT_OPS.fromCode, n));
    k.define(k.def("of 97"), all(code, k.int(97)));
    k.define(k.def("of none"), all(code, k.int(-1)));
    k.define(k.def("a"), all(char, k.lit("a")));
    k.define(k.def("two characters"), all(char, k.lit("ab")));
    k.define(k.def("the one before"), all(k.fn(["t"], (t) => k.call(TEXT_OPS.fromCode, k.call(INT_OPS.add, k.call(TEXT_OPS.code, t), k.int(1)))), k.lit("b")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("of 97"), ["a"]);
  assert.deepEqual(run("of none"), []);
  assert.deepEqual((run("a") as Value[]).map(Number), [97]);
  assert.deepEqual(run("two characters"), []);
  assert.deepEqual(run("the one before"), ["a"]);
});

// L340: copies run backwards for how many never ended (the search
// counted down from an unknown). It is the answer's length, checked by
// running it; no items has 0 and the negatives, the nearest.
test("copies run backwards for how many is the answer's length", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), copies = find("copies");
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    const items = (...xs: string[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.lit(x), tail), NIL);
    const many = k.fn(["n"], (n) => k.call(copies, n, k.lit("a")));
    k.define(k.def("two"), all(many, items("a", "a")));
    k.define(k.def("another item"), all(many, items("a", "b")));
    k.define(k.def("none"), all(many, items()));
    k.define(k.def("which"), all(k.fn(["x"], (x) => k.call(copies, k.int(2), x)), items("a", "a")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  assert.deepEqual(run("two").map(Number), [2]);
  assert.deepEqual(run("another item"), []);
  assert.deepEqual(run("none").slice(0, 3).map(Number), [0, -1, -2]);
  assert.equal(run("none").length, 65);
  assert.deepEqual(run("which"), ["a"]);
});

// L341: after prefix run backwards listed nothing (starts with waited for
// the text). The text is the prefix and then the answer; the prefix is
// what stands before the answer at the text's end.
test("after prefix run backwards finds the text, or the prefix", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), after = find("after prefix");
  const c = program((k) => {
    const all = (f: Id, y: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, k.lit(y)))));
    k.define(k.def("the text"), all(k.fn(["t"], (t) => k.call(after, t, k.lit("ab"))), "c"));
    k.define(k.def("the prefix"), all(k.fn(["p"], (p) => k.call(after, k.lit("abc"), p)), "c"));
    k.define(k.def("not its end"), all(k.fn(["p"], (p) => k.call(after, k.lit("abc"), p)), "b"));
    k.define(k.def("all of it"), all(k.fn(["p"], (p) => k.call(after, k.lit("abc"), p)), "abc"));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("the text"), ["abc"]);
  assert.deepEqual(run("the prefix"), ["ab"]);
  assert.deepEqual(run("not its end"), []);
  assert.deepEqual(run("all of it"), [""]);
});

// L342: item at run backwards for the position listed nothing (its
// comparisons waited for the position). The places holding the answer,
// then those outside the list when the answer is the otherwise.
test("item at run backwards finds the positions", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), itemAt = find("item at");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (xs: Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["i"], (i) => k.call(itemAt, xs, i, k.int(0))), k.int(y)))));
    k.define(k.def("one place"), all(items(5, 6, 7), 6));
    k.define(k.def("two places"), all(items(5, 6, 5), 5));
    k.define(k.def("not there"), all(items(5, 6, 7), 9));
    k.define(k.def("the otherwise"), all(items(5, 0, 7), 0));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("one place"), [1]);
  assert.deepEqual(run("two places"), [0, 2]);
  assert.deepEqual(run("not there"), []);
  assert.deepEqual(run("the otherwise").slice(0, 5), [1, -1, 3, -2, 4]);
  assert.equal(run("the otherwise").length, 129);
});

// L343: take and drop run backwards for how many listed nothing (the
// comparison waited for the count). The one count that leaves so many,
// or, past an end, the nearest of those that do.
test("take and drop run backwards find how many", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), take = find("take"), drop = find("drop");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["n"], (n) => k.call(f, items(1, 2, 3), n)), y))));
    k.define(k.def("take two"), all(take, items(1, 2)));
    k.define(k.def("drop two"), all(drop, items(3)));
    k.define(k.def("not its start"), all(take, items(2, 3)));
    k.define(k.def("take all"), all(take, items(1, 2, 3)));
    k.define(k.def("take none"), all(take, items()));
    k.define(k.def("drop all"), all(drop, items()));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("take two"), [2]);
  assert.deepEqual(run("drop two"), [2]);
  assert.deepEqual(run("not its start"), []);
  assert.deepEqual(run("take all").slice(0, 3), [3, 4, 5]);
  assert.equal(run("take all").length, 65);
  assert.deepEqual(run("take none").slice(0, 3), [0, -1, -2]);
  assert.deepEqual(run("drop all").slice(0, 3), [3, 4, 5]);
});

// L344: zipped run backwards for its second list listed nothing where
// the first known list ends with the answer (the unknown stayed open past
// it); the first list unknown had its answer. The shortest is listed.
test("zipped run backwards for either list is the pairs' sides", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), zipped = find("zipped");
  const c = program((k) => {
    const items = (...xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const ints = (...xs: number[]) => items(...xs.map((x) => k.int(x)));
    const pairs = (...ps: [number, string][]) => items(...ps.map(([n, t]) => k.call(PAIR_V, k.int(n), k.lit(t))));
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, y))));
    k.define(k.def("second"), all(k.fn(["ys"], (ys) => k.call(zipped, ints(1, 2), ys)), pairs([1, "a"], [2, "b"])));
    k.define(k.def("second, first longer"), all(k.fn(["ys"], (ys) => k.call(zipped, ints(1, 2, 3), ys)), pairs([1, "a"], [2, "b"])));
    k.define(k.def("first too short"), all(k.fn(["ys"], (ys) => k.call(zipped, ints(1), ys)), pairs([1, "a"], [2, "b"])));
    k.define(k.def("first"), all(k.fn(["xs"], (xs) => k.call(zipped, xs, items(k.lit("a"), k.lit("b")))), pairs([1, "a"], [2, "b"])));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((v) => fromList(v));
  assert.deepEqual(run("second"), [["a", "b"]]);
  assert.deepEqual(run("second, first longer"), [["a", "b"]]);
  assert.deepEqual(run("first too short"), []);
  assert.deepEqual(run("first").map((xs) => (xs as Value[]).map(Number)), [[1, 2]]);
});

// L345: value at run backwards for the key listed nothing (its
// comparisons waited for the key). The keys whose value is the answer.
test("value at run backwards finds the keys that hold the value", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), valueAt = find("value at"), asMap = find("as map");
  const c = program((k) => {
    const entries = (...ps: [number, string][]) => k.call(asMap, ps.reduceRight<Id>((tail, [n, t]) => k.call(CONS, k.call(PAIR_V, k.int(n), k.lit(t)), tail), NIL));
    const all = (m: Id, y: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["key"], (key) => k.call(valueAt, m, key)), k.lit(y)))));
    k.define(k.def("one key"), all(entries([1, "a"], [2, "b"]), "b"));
    k.define(k.def("two keys"), all(entries([1, "a"], [2, "b"], [3, "a"]), "a"));
    k.define(k.def("no key"), all(entries([1, "a"]), "z"));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("one key"), [2]);
  assert.deepEqual(run("two keys"), [1, 3]);
  assert.deepEqual(run("no key"), []);
});

// L346: has item run backwards for the item listed nothing (its
// comparisons waited for the item). Where the answer is true, the set's
// items.
test("has item run backwards lists the set's items", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), hasItem = find("has item"), asSet = find("as set");
  const c = program((k) => {
    const set = (...xs: number[]) => k.call(asSet, xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL));
    const all = (st: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(hasItem, st, x)), y))));
    k.define(k.def("in it"), all(set(2, 1), k.true));
    k.define(k.def("in none"), all(set(), k.true));
    k.define(k.def("not in it"), all(set(1, 2), k.false));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("in it"), [1, 2]);
  assert.deepEqual(run("in none"), []);
  assert.deepEqual(run("not in it"), []);
});

// L347: starts with and ends with run backwards for the part listed
// nothing (the part's length waited for it). Where the answer is true,
// the text's starts and ends, the shortest first.
test("starts with and ends with run backwards list the text's starts and ends", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), startsWith = find("starts with"), endsWith = find("ends with");
  const c = program((k) => {
    const all = (f: Id, t: string, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], (p) => k.call(f, k.lit(t), p)), y))));
    k.define(k.def("starts"), all(startsWith, "abé", k.true));
    k.define(k.def("ends"), all(endsWith, "abc", k.true));
    k.define(k.def("not a start"), all(startsWith, "abc", k.false));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("starts"), ["", "a", "ab", "abé"]);
  assert.deepEqual(run("ends"), ["", "c", "bc", "abc"]);
  assert.deepEqual(run("not a start"), []);
});

// L366: contains text run backwards for the part listed nothing (find
// waited for the part). Where the answer is true, the text's parts, each
// once, the shortest first.
test("contains text run backwards lists the text's parts", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), containsText = find("contains text");
  const c = program((k) => {
    const all = (t: string, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], (p) => k.call(containsText, k.lit(t), p)), y))));
    k.define(k.def("parts"), all("abé", k.true));
    k.define(k.def("once each"), all("aba", k.true));
    k.define(k.def("of none"), all("", k.true));
    k.define(k.def("not a part"), all("abc", k.false));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("parts"), ["", "a", "b", "é", "ab", "bé", "abé"]);
  assert.deepEqual(run("once each"), ["", "a", "b", "ab", "ba", "aba"]);
  assert.deepEqual(run("of none"), [""]);
  assert.deepEqual(run("not a part"), []);
});

// L348: has key run backwards for the key listed nothing (its
// comparisons waited for the key). Where the answer is true, the map's
// keys.
test("has key run backwards lists the map's keys", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), hasKey = find("has key"), asMap = find("as map");
  const c = program((k) => {
    const entries = (...ps: [number, string][]) => k.call(asMap, ps.reduceRight<Id>((tail, [n, t]) => k.call(CONS, k.call(PAIR_V, k.int(n), k.lit(t)), tail), NIL));
    const all = (m: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["key"], (key) => k.call(hasKey, m, key)), y))));
    k.define(k.def("keys"), all(entries([2, "b"], [1, "a"]), k.true));
    k.define(k.def("of none"), all(entries(), k.true));
    k.define(k.def("not keys"), all(entries([1, "a"]), k.false));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("keys"), [1, 2]);
  assert.deepEqual(run("of none"), []);
  assert.deepEqual(run("not keys"), []);
});

// L354: ascii uppercase and ascii lowercase run backwards listed the
// answer alone. Each letter was itself or the other case's, so every such
// text is listed, the answer first; none where a letter would have moved.
test("ascii uppercase and ascii lowercase run backwards list each case of the letters", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), upper = find("ascii uppercase"), lower = find("ascii lowercase");
  const c = program((k) => {
    const all = (f: Id, y: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["t"], (t) => k.call(f, t)), k.lit(y)))));
    k.define(k.def("up"), all(upper, "AB"));
    k.define(k.def("down"), all(lower, "a-1ç"));
    k.define(k.def("moved"), all(lower, "Ab"));
    k.define(k.def("empty"), all(upper, ""));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("up"), ["AB", "Ab", "aB", "ab"]);
  assert.deepEqual(run("down"), ["a-1ç", "A-1ç"]);
  assert.deepEqual(run("moved"), []);
  assert.deepEqual(run("empty"), [""]);
});

// L355: is digit and is letter run backwards listed nothing. Where the
// answer is true they list the characters that are one, each in turn.
test("is digit and is letter run backwards list the digits and the letters", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), digit = find("is digit"), letter = find("is letter");
  const c = program((k) => {
    const all = (f: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["t"], (t) => k.call(f, t)), y))));
    k.define(k.def("digits"), all(digit, k.true));
    k.define(k.def("letters"), all(letter, k.true));
    k.define(k.def("others"), all(digit, k.false));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("digits"), [..."0123456789"]);
  assert.deepEqual(run("letters"), [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"]);
  assert.deepEqual(run("others"), []);
});

// L356: replace at run backwards for the position listed nothing, as item
// at did. The places where putting the item gives the answer, then those
// outside the list when the answer is the list as it was.
test("replace at run backwards finds the positions", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), replaceAt = find("replace at");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (xs: Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["i"], (i) => k.call(replaceAt, xs, i, k.int(9))), y))));
    k.define(k.def("one place"), all(items(1, 2, 3), items(1, 9, 3)));
    k.define(k.def("not so"), all(items(1, 2, 3), items(1, 2, 4)));
    k.define(k.def("as it was"), all(items(9, 9, 3), items(9, 9, 3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("one place"), [1]);
  assert.deepEqual(run("not so"), []);
  assert.deepEqual(run("as it was").slice(0, 6), [0, 1, -1, 3, -2, 4]);
  assert.equal(run("as it was").length, 130);
});

// L357: all pass([1, x], test) = true run backwards never ended. The plan
// knows a value only whole, so it ran all pass before the list [1, x] was
// made, and searched for a list. A value built from its parts (or taken
// apart) now goes first, known or not.
test("a function over a list with an unknown item in it run backwards ends", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), allPass = find("all pass"), anyPass = find("any pass");
  const c = program((k) => {
    const is1 = () => k.fn(["y"], (y) => k.equal(y, k.int(1)));
    const all = (f: (x: Id) => Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.true))));
    k.define(k.def("every"), all((x) => k.call(allPass, k.call(S.listOf, k.int(1), x), is1())));
    k.define(k.def("some"), all((x) => k.call(anyPass, k.call(S.listOf, k.int(5), x), is1())));
    k.define(k.def("never"), all((x) => k.call(allPass, k.call(S.listOf, k.int(2), x), is1())));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("every"), [1]);
  assert.deepEqual(run("some"), [1]);
  assert.deepEqual(run("never"), []);
});

// L358: sort of a list with an item not yet known, run backwards, never
// ended once the list was made before the call (L357): the rule took any
// list for a known one. Each order is tried against what is known of it.
test("sort of a list with an unknown item in it run backwards finds the item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sort = find("sort");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(sort, k.call(S.listOf, k.int(3), x, k.int(1)))), y))));
    k.define(k.def("between"), all(items(1, 2, 3)));
    k.define(k.def("a pair"), all(items(1, 3, 3)));
    k.define(k.def("not these"), all(items(1, 2, 4)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("between"), [2]);
  assert.deepEqual(run("a pair"), [3]);
  assert.deepEqual(run("not these"), []);
});

// L359a: length of a list with an item not yet known waited for the item,
// so sum([x, 2]) + length([x, 2]) = 7 listed nothing. How many items there
// are is known once the list's shape is.
test("length of a list with an unknown item in it is worked out from its shape", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), length = find("length"), sum = find("sum");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))));
    k.define(k.def("both"), all((x) => k.call(INT_OPS.add, k.call(sum, k.call(S.listOf, x, k.int(2))), k.call(length, k.call(S.listOf, x, k.int(2)))), 7));
    k.define(k.def("times"), all((x) => k.call(INT_OPS.mul, x, k.call(length, k.call(S.listOf, x, k.int(2), k.int(5)))), 12));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("both"), [3]);
  assert.deepEqual(run("times"), [4]);
});

// L359b: flat map over a list with an item not yet known, run backwards,
// never ended. The answer is cut into a run for each item.
test("flat map over a list with an unknown item in it run backwards finds the item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), flatMap = find("flat map");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const twice = () => k.fn(["y"], (y) => k.call(S.listOf, y, y));
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("one"), all((x) => k.call(flatMap, k.call(S.listOf, x), twice()), items(4, 4)));
    k.define(k.def("second"), all((x) => k.call(flatMap, k.call(S.listOf, k.int(1), x), twice()), items(1, 1, 5, 5)));
    k.define(k.def("not so"), all((x) => k.call(flatMap, k.call(S.listOf, x, k.int(2)), twice()), items(4, 4, 3, 3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("one"), [4]);
  assert.deepEqual(run("second"), [5]);
  assert.deepEqual(run("not so"), []);
});

// L359c: sort by run backwards never ended. With its key known it lists
// the answer's orders as sort does, each checked by sorting it by the key
// (a stable sort: equal keys stay in their order).
test("sort by run backwards lists the orders that sort to the answer", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sortBy = find("sort by");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const down = () => k.fn(["y"], (y) => k.call(INT_OPS.neg, y)), square = () => k.fn(["y"], (y) => k.call(INT_OPS.mul, y, y));
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("orders"), all((xs) => k.call(sortBy, xs, down()), items(2, 1)));
    k.define(k.def("equal keys"), all((xs) => k.call(sortBy, xs, square()), items(1, -1, 2)));
    k.define(k.def("out of order"), all((xs) => k.call(sortBy, xs, down()), items(1, 2)));
    k.define(k.def("an item"), all((x) => k.call(sortBy, k.call(S.listOf, k.int(3), x), down()), items(5, 3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const lists = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((l) => (fromList(l) as Value[]).map(Number));
  assert.deepEqual(lists("orders"), [[2, 1], [1, 2]]);
  assert.deepEqual(lists("equal keys"), [[1, -1, 2], [1, 2, -1], [2, 1, -1]]);
  assert.deepEqual(lists("out of order"), []);
  assert.deepEqual((fromList([...r.call(r.value(c.named("an item")))][0]) as Value[]).map(Number), [5]);
});

// L360: as map of a list with a tuple not all known, run backwards, never
// ended. Each tuple is one of the map's entries, or is written over by a
// later tuple with its key.
test("as map of a list with an unknown in a tuple run backwards finds it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asMap = find("as map");
  const c = program((k) => {
    const pair = (a: Id, b: Id) => k.call(PAIR_V, a, b), n = (x: number) => k.int(x);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("a value"), all((x) => k.call(asMap, k.call(S.listOf, pair(n(1), x))), k.call(asMap, k.call(S.listOf, pair(n(1), n(5))))));
    k.define(k.def("a key"), all((x) => k.call(asMap, k.call(S.listOf, pair(n(1), n(2)), pair(x, n(4)))), k.call(asMap, k.call(S.listOf, pair(n(1), n(2)), pair(n(3), n(4))))));
    k.define(k.def("written over"), all((x) => k.call(asMap, k.call(S.listOf, pair(x, n(9)), pair(n(2), n(2)), pair(n(3), n(3)))), k.call(asMap, k.call(S.listOf, pair(n(2), n(2)), pair(n(3), n(3))))));
    k.define(k.def("not there"), all((x) => k.call(asMap, k.call(S.listOf, pair(n(1), x), pair(n(2), n(3)))), k.call(asMap, k.call(S.listOf, pair(n(1), n(3))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("a value"), [5]);
  assert.deepEqual(run("a key"), [3]);
  assert.deepEqual(run("written over"), [2, 3]);
  assert.deepEqual(run("not there"), []);
});

// L361: remove key and remove item run backwards for what was removed
// listed nothing. The map's keys (the set's items), kept where the map
// without it is the answer.
test("remove key and remove item run backwards find what was removed", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asMap = find("as map"), asSet = find("as set"), removeKey = find("remove key"), removeItem = find("remove item");
  const c = program((k) => {
    const n = (x: number) => k.int(x), pair = (a: number, b: number) => k.call(PAIR_V, n(a), n(b));
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const map = () => k.call(asMap, k.call(S.listOf, pair(1, 2), pair(3, 4))), set = () => k.call(asSet, k.call(S.listOf, n(1), n(2)));
    k.define(k.def("key"), all((x) => k.call(removeKey, map(), x), k.call(asMap, k.call(S.listOf, pair(3, 4)))));
    k.define(k.def("no key"), all((x) => k.call(removeKey, map(), x), k.call(asMap, k.call(S.listOf, pair(5, 6)))));
    k.define(k.def("item"), all((x) => k.call(removeItem, set(), x), k.call(asSet, k.call(S.listOf, n(2)))));
    k.define(k.def("as it was"), all((x) => k.call(removeItem, set(), x), set()));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("key"), [1]);
  assert.deepEqual(run("no key"), []);
  assert.deepEqual(run("item"), [1]);
  assert.deepEqual(run("as it was"), []);
});

// I9093: a rule of its own for remove key tried only the keys the map has,
// so an empty map less any key read as having no answer. Every key fits,
// and x is left free.
test("a map without the key is itself less that key, run backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    k.define(k.def("no entries"), k.fn([], () => k.call(find("as map"), k.call(S.listOf))));
    k.define(k.def("less"), k.fn(["m", "x"], (m, x) => k.call(find("remove key"), m, x)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const [none] = [...r.call(r.value(c.named("no entries")))];
  const less = c.named("less"), [m, x] = params(c.code, less);
  assert.deepEqual([...relate(c.code, less, { [m]: none, out: none })].map((a) => a.free), [[x]]);
});

// L362: a map with a value not yet known in it. map size and set size run
// backwards never ended (the search made maps of unknowns); as map waited
// for every value, so value at searched for a map without end. The map is
// made around the values once its keys are known, its size is known from
// its keys, and what reads a map waits for one.
test("a map with an unknown value in it is made, sized and read", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asMap = find("as map"), mapSize = find("map size"), setSize = find("set size"), valueAt = find("value at"), entriesOf = find("entries of"), itemsOf = find("items of");
  const c = program((k) => {
    const n = (x: number) => k.int(x), pair = (a: Id, b: Id) => k.call(PAIR_V, a, b);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("read"), all((x) => k.call(INT_OPS.add, k.call(valueAt, k.call(asMap, k.call(S.listOf, pair(n(1), x))), n(1)), n(1)), n(5)));
    k.define(k.def("sized"), all((x) => k.call(INT_OPS.add, k.call(mapSize, k.call(asMap, k.call(S.listOf, pair(n(1), x), pair(n(2), n(3)), pair(n(1), n(0))))), x), n(6)));
    k.define(k.def("empty map"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(entriesOf, k.call(inverse, k.fn(["m"], (m) => k.call(mapSize, m)), n(0)))))));
    k.define(k.def("empty set"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(itemsOf, k.call(inverse, k.fn(["s"], (s) => k.call(setSize, s)), n(0)))))));
    k.define(k.def("one entry"), k.thunk(() => k.call(S.count, k.thunk(() => k.call(inverse, k.fn(["m"], (m) => k.call(mapSize, m)), n(1))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]);
  assert.deepEqual(run("read").map(Number), [4]);
  assert.deepEqual(run("sized").map(Number), [4]);
  assert.deepEqual(run("empty map").map((l) => fromList(l)), [[]]);
  assert.deepEqual(run("empty set").map((l) => fromList(l)), [[]]);
  assert.equal(Number([...r.call(r.value(c.named("one entry")))][0]), 0);
});

// L363: set difference, set intersection and smallest item over a set
// with an item not yet known never ended run backwards: a set was
// searched for, and of those there is no end. They wait for their sets
// now, so the search ends (the item itself is found since L364).
test("a set read whole with an unknown item in it run backwards ends", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asSet = find("as set"), difference = find("set difference"), intersection = find("set intersection"), smallest = find("smallest item"), largest = find("largest item");
  const c = program((k) => {
    const n = (x: number) => k.int(x), set = (...xs: Id[]) => k.call(asSet, k.call(S.listOf, ...xs));
    const count = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.count, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("difference"), count((x) => k.call(difference, set(n(1), n(2)), set(x)), set(n(2))));
    k.define(k.def("intersection"), count((x) => k.call(intersection, set(n(1), n(2)), set(x, n(3))), set(n(2))));
    k.define(k.def("smallest"), count((x) => k.call(smallest, set(n(3), x)), n(2)));
    k.define(k.def("a set of it"), count((s) => k.call(largest, s), n(2)));
    // Known sets are read as before.
    k.define(k.def("known"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(smallest, k.call(difference, set(n(1), n(2), n(3)), set(n(1))))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  for (const name of ["difference", "intersection", "smallest", "a set of it"]) assert.ok(Number([...r.call(r.value(c.named(name)))][0]) <= 1, name);
  assert.deepEqual((fromList([...r.call(r.value(c.named("known")))][0]) as Value[]).map(Number), [2]);
});

// L365: slice run backwards for where it starts or ends listed nothing.
// The text known, each place in turn, kept where the slice is the answer.
test("slice run backwards finds where it starts and where it ends", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: (n: Id) => Id, y: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["n"], f), k.lit(y)))));
    k.define(k.def("end"), all((n) => k.call(TEXT_OPS.slice, k.lit("abcdef"), k.int(1), n), "bc"));
    k.define(k.def("start"), all((n) => k.call(TEXT_OPS.slice, k.lit("abcdef"), n, k.int(4)), "cd"));
    k.define(k.def("both"), all((n) => k.call(TEXT_OPS.slice, k.lit("abab"), n, k.call(INT_OPS.add, n, k.int(2))), "ab"));
    k.define(k.def("not there"), all((n) => k.call(TEXT_OPS.slice, k.lit("abc"), k.int(0), n), "z"));
    k.define(k.def("empty"), all((n) => k.call(TEXT_OPS.slice, k.lit("abc"), n, k.int(2)), ""));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("end"), [3]);
  assert.deepEqual(run("start"), [2]);
  assert.deepEqual(run("both"), [0, 2]);
  assert.deepEqual(run("not there"), []);
  assert.deepEqual(run("empty"), [2, 3]);
});

// L367: find run backwards for the part listed nothing. The text known,
// its parts, each once, the shortest first, kept where one is found at
// the place asked for (find gives every position since 2026-12-09, so
// "l" is at 3 of "hello" as well as at 2).
test("find run backwards lists the parts found at a place", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (t: string, at: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], (p) => k.call(TEXT_OPS.find, k.lit(t), p)), k.int(at)))));
    k.define(k.def("at 1"), all("hello", 1));
    k.define(k.def("at 3"), all("hello", 3));
    k.define(k.def("at 0"), all("ab", 0));
    k.define(k.def("past it"), all("hello", 9));
    k.define(k.def("forward"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(TEXT_OPS.find, k.lit("hello"), k.lit("l"))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("at 1"), ["", "e", "el", "ell", "ello"]);
  assert.deepEqual(run("at 3"), ["", "l", "lo"]);
  assert.deepEqual(run("at 0"), ["", "a", "ab"]);
  assert.deepEqual(run("past it"), []);
  assert.deepEqual((run("forward") as Value[]).map(Number), [2, 3]);
});

// L368: split and join all run backwards for the separator listed
// nothing. The text and its pieces known, it is what stands between the
// first two, where splitting (joining) with it gives them all.
test("split and join all run backwards find the separator", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const texts = (...ts: string[]) => ts.reduceRight<Id>((tail, t) => k.call(CONS, k.lit(t), tail), NIL);
    const all = (f: (p: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], f), y))));
    k.define(k.def("split"), all((p) => k.call(TEXT_OPS.split, k.lit("a, b, c"), p), texts("a", "b", "c")));
    k.define(k.def("split wrong"), all((p) => k.call(TEXT_OPS.split, k.lit("a, b; c"), p), texts("a", "b", "c")));
    k.define(k.def("split one"), all((p) => k.call(TEXT_OPS.split, k.lit("abc"), p), texts("abc")));
    k.define(k.def("join"), all((p) => k.call(TEXT_OPS.joinAll, texts("a", "b", "c"), p), k.lit("a--b--c")));
    k.define(k.def("join none between"), all((p) => k.call(TEXT_OPS.joinAll, texts("a", "b"), p), k.lit("ab")));
    k.define(k.def("join wrong"), all((p) => k.call(TEXT_OPS.joinAll, texts("a", "b"), p), k.lit("a-c")));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]);
  assert.deepEqual(run("split"), [", "]);
  assert.deepEqual(run("split wrong"), []);
  assert.deepEqual(run("split one"), []);
  assert.deepEqual(run("join"), ["--"]);
  assert.deepEqual(run("join none between"), [""]);
  assert.deepEqual(run("join wrong"), []);
});

// L369: padded start and padded end run backwards for the width listed
// nothing (the padding waited for it). A longer answer's length, where
// padding to it gives the answer; the text itself, each width up to its
// length.
test("padded start and padded end run backwards find the width", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), start = find("padded start"), end = find("padded end");
  const c = program((k) => {
    const all = (f: Id, t: string, fill: string, y: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["n"], (n) => k.call(f, k.lit(t), n, k.lit(fill))), k.lit(y)))));
    k.define(k.def("start"), all(start, "7", "0", "007"));
    k.define(k.def("end"), all(end, "ab", ".", "ab.."));
    k.define(k.def("as it was"), all(start, "ab", "0", "ab"));
    k.define(k.def("other fill"), all(start, "7", "0", "x07"));
    k.define(k.def("shorter"), all(start, "abc", "0", "ab"));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("start"), [3]);
  assert.deepEqual(run("end"), [4]);
  assert.deepEqual(run("as it was"), [0, 1, 2]);
  assert.deepEqual(run("other fill"), []);
  assert.deepEqual(run("shorter"), []);
});

// L379: a queue run backwards listed nothing: front of(queue of([x, 2]))
// = 1 waited for all of the list before making its queue. A function
// that doesn't call itself runs once something of its inputs or its
// value is known.
test("queues and priority queues run backwards for an item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const ints = (...xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("front"), all((x) => k.call(find("front of"), k.call(find("queue of"), ints(x, k.int(2)))), k.int(1)));
    k.define(k.def("queued"), all((x) => k.call(find("queue items"), k.call(find("queued"), k.call(find("queue of"), ints(k.int(1))), x)), ints(k.int(1), k.int(2))));
    k.define(k.def("sized"), all((x) => k.call(INT_OPS.add, k.call(find("queue size"), k.call(find("queue of"), ints(x, k.int(2)))), x), k.int(3)));
    k.define(k.def("soonest"), all((x) => k.call(find("soonest"), k.call(find("priority queue of"), ints(k.call(PAIR_V, x, k.lit("a")), k.call(PAIR_V, k.int(2), k.lit("b"))))), k.call(PAIR_V, k.int(1), k.lit("a"))));
    k.define(k.def("not there"), all((x) => k.call(find("queue items"), k.call(find("queued"), k.call(find("queue of"), ints(k.int(1))), x)), ints(k.int(5), k.int(2))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("front"), [1]);
  assert.deepEqual(run("queued"), [2]);
  assert.deepEqual(run("sized"), [1]);
  assert.deepEqual(run("soonest"), [1]);
  assert.deepEqual(run("not there"), []);
});

// L359d: keep over a list with an item not yet known listed nothing (it
// waited for the list). Each item is kept where the test gives true for
// it, or dropped where it gives false.
test("keep runs backwards over a list with an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), keep = find("keep");
  const c = program((k) => {
    const ints = (...xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const over = (xs: (x: Id) => Id, least: number) => (x: Id) => k.call(keep, xs(x), k.fn(["y"], (y) => k.call(S.less, k.int(least), y)));
    k.define(k.def("kept"), all(over((x) => ints(k.int(1), x, k.int(3)), 1), ints(k.int(2), k.int(3))));
    k.define(k.def("twice"), all((x) => k.call(keep, ints(x, k.int(5)), k.fn(["y"], (y) => k.call(S.equal, y, k.int(5)))), ints(k.int(5), k.int(5))));
    k.define(k.def("counted"), all((x) => k.call(INT_OPS.add, k.call(find("length"), over((y) => ints(y, k.int(4)), 3)(x)), x), k.int(7)));
    k.define(k.def("not kept"), all(over((x) => ints(k.int(1), x, k.int(3)), 1), ints(k.int(2), k.int(9))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("kept"), [2]);
  assert.deepEqual(run("twice"), [5]);
  assert.deepEqual(run("counted"), [5]);
  assert.deepEqual(run("not kept"), []);
});

// L383: divided or run backwards listed nothing: its body is a first
// over the division, which waits for b. Either number is found from the
// other and the answer, and b is 0 too where the answer is the otherwise.
test("divided or runs backwards for either number", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), dividedOr = find("divided or");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("bottom"), all((x) => k.call(dividedOr, k.lit(6), x, k.lit(0)), k.lit(2)));
    k.define(k.def("top"), all((x) => k.call(dividedOr, x, k.lit(3), k.lit(0)), k.lit(2)));
    k.define(k.def("otherwise"), all((x) => k.call(dividedOr, k.lit(6), x, k.lit(4)), k.lit(4)));
    k.define(k.def("by zero"), all((x) => k.call(dividedOr, x, k.lit(0), k.lit(0)), k.lit(2)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("bottom"), [3]);
  assert.deepEqual(run("top"), [6]);
  assert.deepEqual(run("otherwise"), [1.5, 0]);
  assert.deepEqual(run("by zero"), []);
});

// L384: padded start and padded end run backwards for the fill listed
// nothing. The fills no longer than the padding are listed, the
// shortest first.
test("padded start and padded end run backwards for the fill", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const fills = (name: string, text: string, width: number, answer: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["f"], (f) => k.call(find(name), k.lit(text), k.int(width), f)), k.lit(answer)))));
    k.define(k.def("zeros"), fills("padded start", "7", 3, "007"));
    k.define(k.def("cycle"), fills("padded start", "7", 5, "abab7"));
    k.define(k.def("end"), fills("padded end", "7", 4, "7aba"));
    k.define(k.def("other text"), fills("padded start", "7", 3, "008"));
    k.define(k.def("unpadded"), fills("padded start", "007", 3, "007"));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  assert.deepEqual(run("zeros"), ["0", "00"]);
  assert.deepEqual(run("cycle"), ["ab", "abab"]);
  assert.deepEqual(run("end"), ["ab", "aba"]);
  assert.deepEqual(run("other text"), []);
  assert.deepEqual(run("unpadded"), []);
});

// L385: tensor of run backwards for its items listed nothing: the
// items go through an array, and array of had no way backwards. An
// array of a list and an array's items each run the other way once one
// side is known.
test("tensor of runs backwards for its items", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), tensorOf = find("tensor of");
  const c = program((k) => {
    const ints = (...xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const made = (shape: number[], items: number[]) => k.call(tensorOf, ints(...shape.map((n) => k.int(n))), ints(...items.map((n) => k.int(n))));
    k.define(k.def("items"), all((t) => k.call(tensorOf, ints(k.int(2), k.int(2)), t), made([2, 2], [1, 2, 3, 4])));
    k.define(k.def("one item"), all((x) => k.call(tensorOf, ints(k.int(2)), ints(x, k.int(2))), made([2], [1, 2])));
    k.define(k.def("other item"), all((x) => k.call(tensorOf, ints(k.int(2)), ints(x, k.int(2))), made([2], [1, 3])));
    k.define(k.def("other shape"), all((t) => k.call(tensorOf, ints(k.int(3)), t), made([2], [1, 2])));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  assert.deepEqual(run("items").map((l) => (fromList(l) as Value[]).map(Number)), [[1, 2, 3, 4]]);
  assert.deepEqual(run("one item").map(Number), [1]);
  assert.deepEqual(run("other item"), []);
  assert.deepEqual(run("other shape"), []);
});

// L386: instant at run backwards listed nothing: the product with the
// second waited for the day number and the seconds of day. An instant of
// whole seconds is one date and one time of day.
test("instant at runs backwards for the date and the time", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), instantAt = find("instant at");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const date = (y: number, m: number, d: number) => k.call(find("date of"), k.int(y), k.int(m), k.int(d));
    const time = (h: number, m: number, s: number) => k.call(find("time of"), k.int(h), k.int(m), k.int(s));
    k.define(k.def("time"), all((t) => k.call(instantAt, date(2026, 3, 4), t), k.call(instantAt, date(2026, 3, 4), time(1, 2, 3))));
    k.define(k.def("date"), all((d) => k.call(instantAt, d, time(1, 2, 3)), k.call(instantAt, date(1969, 12, 31), time(1, 2, 3))));
    k.define(k.def("other day"), all((t) => k.call(instantAt, date(2026, 3, 5), t), k.call(instantAt, date(2026, 3, 4), time(1, 2, 3))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Data[]).map((v) => v.fields.map(Number));
  assert.deepEqual(run("time"), [[3723]]);
  assert.deepEqual(run("date"), [[1969, 12, 31]]);
  assert.deepEqual(run("other day"), []);
});

// L387: merge maps run backwards with its second map not known never
// ended (its fold was searched for a list of every length). It waits for
// the second map, or lists it from the first and the answer.
test("merge maps runs backwards for its second map", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asMap = find("as map"), merge = find("merge maps"), entriesOf = find("entries of");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const made = (...ps: [number, Id][]) => k.call(asMap, ps.reduceRight<Id>((tail, [n, t]) => k.call(CONS, k.call(PAIR_V, k.int(n), t), tail), NIL));
    const map = (...ps: [number, string][]) => made(...ps.map(([n, t]): [number, Id] => [n, k.lit(t)]));
    k.define(k.def("value"), all((x) => k.call(merge, map([1, "a"]), made([2, x])), map([1, "a"], [2, "b"])));
    k.define(k.def("inside"), all((x) => k.call(entriesOf, k.call(merge, map([1, "a"]), made([2, x]))), k.call(entriesOf, map([1, "a"], [2, "b"]))));
    k.define(k.def("second"), all((m) => k.call(merge, map([1, "a"]), m), map([1, "a"], [2, "b"])));
    k.define(k.def("none"), all((m) => k.call(merge, map([3, "c"]), m), map([1, "a"], [2, "b"])));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  const shown = (m: Value) => (fromList((m as Data).fields[0] as Value) as Data[]).map((e) => [Number(e.fields[0]), e.fields[1]]);
  assert.deepEqual(run("value"), ["b"]);
  assert.deepEqual(run("inside"), ["b"]);
  assert.deepEqual(run("second").map(shown), [[[2, "b"]], [[1, "a"], [2, "b"]]]);
  assert.deepEqual(run("none"), []);
});

// L388: add item run backwards for the item, where the answer is the
// set as it was, listed nothing. Every item of the set is listed.
test("add item runs backwards for an item the set already holds", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asSet = find("as set"), addItem = find("add item");
  const c = program((k) => {
    const set = (...xs: number[]) => k.call(asSet, xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL));
    const all = (from: Id, to: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(addItem, from, x)), to))));
    k.define(k.def("held"), all(set(1, 2), set(1, 2)));
    k.define(k.def("new"), all(set(1, 2), set(1, 2, 3)));
    k.define(k.def("two new"), all(set(1), set(1, 2, 3)));
    k.define(k.def("fewer"), all(set(1, 2), set(1)));
    // The item and the answer both unknown: each item of the set, and
    // each gap between them (L364), where it had no end.
    k.define(k.def("sized"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(find("set size"), k.call(addItem, set(1, 2), x))), k.int(2))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("held"), [1, 2]);
  assert.deepEqual(run("new"), [3]);
  assert.deepEqual(run("two new"), []);
  assert.deepEqual(run("fewer"), []);
  assert.deepEqual(run("sized"), [1, 2]);
});

// L390: transposed run backwards never ended (its items were taken and
// dropped from a list of every length). The matrix is the answer
// transposed.
test("transposed runs backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), transposed = find("transposed"), ofRows = find("matrix of rows"), rowsOf = find("matrix rows");
  const c = program((k) => {
    const items = (xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const rows = (...rs: (number | Id)[][]) => k.call(ofRows, items(rs.map((r) => items(r.map((x) => (typeof x === "number" ? k.int(x) : x))))));
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("entry"), all((x) => k.call(transposed, rows([1, x], [3, 4])), rows([1, 3], [2, 4])));
    k.define(k.def("other entry"), all((x) => k.call(transposed, rows([1, x], [3, 4])), rows([1, 3], [2, 5])));
    k.define(k.def("inside"), all((x) => k.call(rowsOf, k.call(transposed, rows([1, x, 3]))), k.call(rowsOf, rows([1], [2], [3]))));
    k.define(k.def("whole"), k.thunk(() => k.call(find("map"), k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["m"], (m) => k.call(transposed, m)), rows([1, 3, 5], [2, 4, 6])))), k.x(rowsOf))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  assert.deepEqual(run("entry").map(Number), [2]);
  assert.deepEqual(run("other entry"), []);
  assert.deepEqual(run("inside").map(Number), [2]);
  assert.deepEqual(run("whole").map((m) => (fromList(m) as Value[]).map((row) => (fromList(row) as Value[]).map(Number))), [[[1, 2], [3, 4], [5, 6]]]);
});

// L389: length run backwards for a list not known never ended (longer
// and longer lists were tried). The list is that many unknown items, so
// the search ends, and what else is said of the list finds them.
test("length run backwards for an unknown list ends", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), length = find("length");
  const c = program((k) => {
    const ints = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("open"), all((x) => k.call(length, x), k.int(1)));
    k.define(k.def("below"), all((x) => k.call(length, x), k.int(-1)));
    k.define(k.def("after"), all((x) => k.call(length, k.call(CONS, k.int(1), x)), k.int(3)));
    k.define(k.def("found"), all((x) => k.call(PAIR_V, k.call(length, x), k.call(find("map"), x, k.fn(["y"], (y) => k.call(INT_OPS.add, y, k.int(1))))), k.call(PAIR_V, k.int(2), ints(2, 3))));
    k.define(k.def("other length"), all((x) => k.call(PAIR_V, k.call(length, x), k.call(find("map"), x, k.fn(["y"], (y) => k.call(INT_OPS.add, y, k.int(1))))), k.call(PAIR_V, k.int(3), ints(2, 3))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((l) => (fromList(l) as Value[]).map(Number));
  // A list of unknown items isn't an answer to list.
  assert.deepEqual(run("open"), []);
  assert.deepEqual(run("below"), []);
  assert.deepEqual(run("after"), []);
  assert.deepEqual(run("found"), [[1, 2]]);
  assert.deepEqual(run("other length"), []);
});

// L391: flatten of lists with an item not known waited for every item,
// and the plan ran what reads its answer first: sum(flatten([[1, x], [3,
// 4]])) = 10 searched for the list to sum without end. flatten's answer
// is made once its lists' shape is known, before what reads it.
test("flatten of lists with an unknown item is made from their shape", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), flatten = PRELUDE_DEFS.flatten, sum = find("sum");
  const c = program((k) => {
    const items = (xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const lists = (x: Id) => items([items([k.int(1), x]), items([k.int(3), k.int(4)])]);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("summed"), all((x) => k.call(sum, k.call(flatten, lists(x))), k.int(10)));
    k.define(k.def("flat"), all((x) => k.call(flatten, lists(x)), items([1, 2, 3, 4].map((n) => k.int(n)))));
    k.define(k.def("other"), all((x) => k.call(flatten, lists(x)), items([1, 2, 3, 5].map((n) => k.int(n)))));
    k.define(k.def("counted"), all((x) => k.call(INT_OPS.add, k.call(find("length"), k.call(flatten, lists(x))), x), k.int(9)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("summed"), [2]);
  assert.deepEqual(run("flat"), [2]);
  assert.deepEqual(run("other"), []);
  assert.deepEqual(run("counted"), [5]);
});

// L392a: a call that reads a list another call makes was put first by
// the plan (it runs backwards from the answer), and searched for its
// list without end where the maker had an item not known:
// sum(take([1, x, 3], 2)) = 3. The reader waits for the list where the
// maker has something of its inputs, and the maker runs forwards on them.
test("a call waits for the list another call makes from an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum"), take = find("take"), drop = find("drop"), append = find("append"), reverse = find("reverse");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("taken"), all((x) => k.call(sum, k.call(take, items(1, x, 3), k.int(2))), k.int(3)));
    k.define(k.def("dropped"), all((x) => k.call(sum, k.call(drop, items(1, x, 3), k.int(1))), k.int(5)));
    k.define(k.def("appended"), all((x) => k.call(sum, k.call(append, items(1, x), items(3))), k.int(6)));
    k.define(k.def("reversed"), all((x) => k.call(sum, k.call(reverse, items(1, x, 3))), k.int(6)));
    k.define(k.def("chain"), all((x) => k.call(sum, k.call(take, k.call(drop, k.call(PRELUDE_DEFS.flatten, items(items(1, x), items(3, 4))), k.int(1)), k.int(1))), k.int(2)));
    k.define(k.def("two"), all((x) => k.call(INT_OPS.add, k.call(sum, k.call(take, items(1, x, 3), k.int(2))), k.call(sum, k.call(drop, items(x, 5), k.int(1)))), k.int(8)));
    // The list not known at all: backwards from the answer, as before.
    k.define(k.def("whole"), all((x) => k.call(reverse, k.call(take, x, k.int(2))), items(2, 1)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  for (const n of ["taken", "dropped", "appended", "reversed", "chain", "two"]) assert.deepEqual(run(n).map(Number), [2], n);
  assert.deepEqual(run("whole").map((l) => (fromList(l) as Value[]).map(Number)), [[1, 2]]);
});

// L392b: a matrix with an entry not known is made from its rows' shape,
// and what reads it (the plan gave those calls no mode) takes a matrix
// that is there in shape as known, not as one to search for.
test("a matrix with an unknown entry is read backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum"), of = find("matrix of rows"), entry = find("matrix entry");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const m = (x: Id) => k.call(of, items(items(1, x), items(3, 4)));
    k.define(k.def("entry"), all((x) => k.call(entry, m(x), k.int(0), k.int(1)), k.int(2)));
    k.define(k.def("count"), all((x) => k.call(INT_OPS.add, k.call(find("row count"), m(x)), x), k.int(4)));
    k.define(k.def("rows"), all((x) => k.call(sum, k.call(PRELUDE_DEFS.flatten, k.call(find("matrix rows"), m(x)))), k.int(10)));
    k.define(k.def("turned"), all((x) => k.call(entry, k.call(find("transposed"), m(x)), k.int(1), k.int(0)), k.int(2)));
    k.define(k.def("determinant"), all((x) => k.call(find("determinant"), k.call(of, items(items(k.lit(1), x), items(k.lit(3), k.lit(4))))), k.lit(-2)));
    k.define(k.def("product"), all((x) => k.call(entry, k.call(find("matrix product"), m(x), m(k.int(0))), k.int(0), k.int(0)), k.int(7)));
    k.define(k.def("vector"), all((x) => k.call(sum, k.call(find("matrix times vector"), m(x), items(1, 1))), k.int(10)));
    k.define(k.def("scaled"), all((x) => k.call(entry, k.call(find("matrix scaled"), m(x), k.int(2)), k.int(0), k.int(1)), k.int(4)));
    k.define(k.def("summed"), all((x) => k.call(entry, k.call(find("matrix sum"), m(x), m(x)), k.int(0), k.int(1)), k.int(4)));
    k.define(k.def("whole product"), all((x) => k.call(find("matrix product"), k.call(of, items(items(1, x))), k.call(of, items(items(1), items(1)))), k.call(of, items(items(3)))));
    k.define(k.def("whole vector"), all((x) => k.call(find("matrix times vector"), m(x), items(1, 1)), items(3, 7)));
    // Rows not all one length make no matrix.
    k.define(k.def("ragged"), all((x) => k.call(find("row count"), k.call(of, items(items(1, x), items(3)))), k.int(2)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => fromList([...r.call(r.value(c.named(n)))][0]) as Value[];
  for (const n of ["entry", "count", "rows", "turned", "determinant", "product", "vector", "scaled", "summed", "whole product", "whole vector"]) assert.deepEqual(run(n).map(Number), [2], n);
  assert.deepEqual(run("ragged"), []);
});

// L364: a set with an item not known is made once for each place the
// item can fall among the others, and compare run backwards from "same"
// makes the two one value, so what reads the set finds the item.
test("a set with an unknown item is read backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asSet = find("as set"), add = find("add item"), size = find("set size");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const set = (...xs: (number | Id)[]) => k.call(asSet, items(...xs));
    const yes = k.x(TRUE);
    k.define(k.def("difference"), all((x) => k.call(find("set difference"), set(1, 2), set(x)), set(2)));
    k.define(k.def("intersection"), all((x) => k.call(find("set intersection"), set(1, 2, 3), set(x, 3)), set(2, 3)));
    k.define(k.def("smallest"), all((x) => k.call(find("smallest item"), set(3, x)), k.int(2)));
    k.define(k.def("largest"), all((x) => k.call(find("largest item"), set(3, x)), k.int(5)));
    k.define(k.def("has"), all((x) => k.call(find("has item"), set(1, x), k.int(5)), yes));
    k.define(k.def("same"), all((x) => set(1, x), set(1, 4)));
    k.define(k.def("twice"), all((x) => k.call(find("smallest item"), set(x, 7, x)), k.int(4)));
    k.define(k.def("removed"), all((x) => k.call(find("remove item"), set(1, x), k.int(1)), set(4)));
    // Its size depends on where the item falls: 1 with x = 1, 2 otherwise.
    k.define(k.def("sized"), all((x) => k.call(INT_OPS.add, k.call(size, set(1, x)), x), k.int(2)));
    k.define(k.def("sized more"), all((x) => k.call(INT_OPS.add, k.call(size, set(1, x)), x), k.int(5)));
    // The same with the item added.
    k.define(k.def("added has"), all((x) => k.call(find("has item"), k.call(add, set(1, 2), x), k.int(5)), yes));
    k.define(k.def("added smallest"), all((x) => k.call(find("smallest item"), k.call(add, set(1, 2), x)), k.int(0)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { difference: [1], intersection: [2], smallest: [2], largest: [5], has: [5], same: [4], twice: [4], removed: [4], sized: [1, 0], "sized more": [3], "added has": [5], "added smallest": [0] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// Two finds that later rows cured (L391's flatten made from its lists'
// shape, L392b's call on inputs there in shape), kept here so they stay
// cured: for each over a list with an unknown item never ended (L359),
// and a sum made forwards wasn't solved with the sum outside it (L392).
test("for each over an unknown item ends, and a made sum is solved with the one outside", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    // Every x fits, so none is listed; it ends.
    k.define(k.def("each"), all((x) => k.call(find("for each"), items(x), k.fn(["y"], () => k.x(UNIT_V))), k.x(UNIT_V)));
    k.define(k.def("reversed"), all((x) => k.call(INT_OPS.add, k.call(sum, k.call(find("reverse"), items(1, x, 3))), x), k.int(8)));
    k.define(k.def("taken"), all((x) => k.call(INT_OPS.add, k.call(sum, k.call(find("take"), items(1, x, 3), k.int(2))), x), k.int(5)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("each"), []);
  assert.deepEqual(run("reversed"), [2]);
  assert.deepEqual(run("taken"), [2]);
});

// L393: a call the plan gave a mode with its value known, where neither
// the value nor one of the other inputs is there yet, runs in the mode
// without the value. put ran as if its map were known, made a map of
// unknown entries, and what read it searched those without end.
test("a value read after put with an unknown value or key is found", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), put = find("put"), at = find("value at"), asMap = find("as map");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const none = k.call(asMap, NIL), one = k.call(asMap, k.call(CONS, k.call(PAIR_V, k.int(1), k.int(5)), NIL));
    k.define(k.def("value"), all((x) => k.call(at, k.call(put, none, k.int(1), x), k.int(1)), k.int(9)));
    k.define(k.def("value beside"), all((x) => k.call(at, k.call(put, one, k.int(2), x), k.int(2)), k.int(9)));
    k.define(k.def("key"), all((x) => k.call(at, k.call(put, none, x, k.int(7)), k.int(3)), k.int(7)));
    k.define(k.def("has key"), all((x) => k.call(find("has key"), k.call(put, one, x, k.int(2)), k.int(4)), k.x(TRUE)));
    // The whole map known: backwards from it, as before.
    k.define(k.def("whole"), all((x) => k.call(put, one, k.int(2), x), k.call(asMap, k.call(CONS, k.call(PAIR_V, k.int(1), k.int(5)), k.call(CONS, k.call(PAIR_V, k.int(2), k.int(9)), NIL)))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { value: [9], "value beside": [9], key: [3], "has key": [4], whole: [9] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L394: a map with a key not known is made once for each place the key
// can fall among the others, so what reads the map finds the key.
test("a map with an unknown key is read backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), asMap = find("as map"), at = find("value at"), size = find("map size");
  const c = program((k) => {
    const items = (...xs: Id[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const pair = (key: number | Id, v: number) => k.call(PAIR_V, typeof key === "number" ? k.int(key) : key, k.int(v));
    const map = (...ps: Id[]) => k.call(asMap, items(...ps));
    k.define(k.def("has key"), all((x) => k.call(find("has key"), map(pair(x, 1)), k.int(4)), k.x(TRUE)));
    k.define(k.def("keys"), all((x) => k.call(find("keys of"), map(pair(1, 1), pair(x, 2))), items(k.int(1), k.int(5))));
    k.define(k.def("keys before"), all((x) => k.call(find("keys of"), map(pair(3, 1), pair(x, 2))), items(k.int(2), k.int(3))));
    k.define(k.def("value"), all((x) => k.call(at, map(pair(1, 5), pair(x, 9)), k.int(4)), k.int(9)));
    // The later tuple's value is kept where the key is another's: x = 1
    // gives one entry, holding 2.
    k.define(k.def("sized"), all((x) => k.call(INT_OPS.add, k.call(size, map(pair(1, 1), pair(x, 2))), x), k.int(2)));
    k.define(k.def("written over"), all((x) => k.call(INT_OPS.add, k.call(at, map(pair(1, 5), pair(x, 9)), k.int(1)), x), k.int(10)));
    k.define(k.def("written over first"), all((x) => k.call(INT_OPS.add, k.call(at, map(pair(x, 9), pair(1, 5)), k.int(1)), x), k.int(6)));
    k.define(k.def("smallest"), all((x) => k.call(find("smallest key"), map(pair(3, 1), pair(x, 2))), k.int(2)));
    k.define(k.def("same"), all((x) => map(pair(1, 1), pair(x, 2)), map(pair(1, 1), pair(4, 2))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { "has key": [4], keys: [5], "keys before": [2], value: [4], sized: [1, 0], "written over": [1, 5], "written over first": [1], smallest: [2], same: [4] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L395: sum(range(x)) = 6 searched for a list to sum without end. What
// reads a range waits for it, as it does for a list a call makes from
// what it has (L392a): a range is made from its count alone.
test("what reads a range of an unknown count waits for it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    // Its count is tried 0, 1, 2 and on without end (L395, Ersagun's
    // card): the first that fits is 4.
    k.define(k.def("summed"), once((x) => k.call(sum, k.call(INT_OPS.range, x)), k.int(6)));
    k.define(k.def("length"), all((x) => k.call(PRELUDE_DEFS.length, k.call(INT_OPS.range, x)), k.int(4)));
    // copies too (L395b): its count not known, it waits for its list.
    k.define(k.def("copied"), once((x) => k.call(sum, k.call(PRELUDE_DEFS.copies, x, k.int(3))), k.int(12)));
    k.define(k.def("copies' length"), all((x) => k.call(PRELUDE_DEFS.length, k.call(PRELUDE_DEFS.copies, x, k.int(3))), k.int(4)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("summed"), [4]);
  assert.deepEqual(run("length"), [4]);
  assert.deepEqual(run("copied"), [4]);
  assert.deepEqual(run("copies' length"), [4]);
});

// L396: what reads a list waits for the call that makes it where that
// call only carries its unknown input into the list: sum(added at
// end([1, 2], x)) = 8 searched for a list to sum without end.
test("a call waits for the list another call makes around an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("added at end"), all((x) => k.call(sum, k.call(find("added at end"), items(1, 2), x)), k.int(8)));
    k.define(k.def("inserted at"), all((x) => k.call(sum, k.call(find("inserted at"), items(1, 3), k.int(1), x)), k.int(9)));
    k.define(k.def("replace at"), all((x) => k.call(sum, k.call(find("replace at"), items(1, 2, 3), k.int(1), x)), k.int(9)));
    k.define(k.def("copies"), all((x) => k.call(sum, k.call(find("copies"), k.int(4), x)), k.int(12)));
    // The place not known, the list is found from the answer as before.
    k.define(k.def("place"), all((x) => k.call(find("inserted at"), items(1, 3), x, k.int(7)), items(1, 7, 3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { "added at end": [5], "inserted at": [5], "replace at": [5], copies: [3], place: [1] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L397: keep over a list with an item not known, its answer not there
// yet, makes the answer whole. Made an item at a time, what read it was
// woken by the first item and searched for the rest without end.
test("what reads keep over an unknown item finds it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum"), keep = find("keep"), map = find("map");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const big = () => k.fn(["y"], (y) => k.call(INT_OPS.less, k.int(2), y)), more = () => k.fn(["y"], (y) => k.call(INT_OPS.add, y, k.int(1)));
    k.define(k.def("kept"), all((x) => k.call(sum, k.call(keep, items(1, x), big())), k.int(5)));
    k.define(k.def("mapped then kept"), all((x) => k.call(sum, k.call(keep, k.call(map, items(1, x), more()), big())), k.int(6)));
    k.define(k.def("kept then mapped"), all((x) => k.call(sum, k.call(map, k.call(keep, items(1, x), big()), more())), k.int(6)));
    // None kept sums to 0, and every x the test refuses fits, tried from
    // the bound down without end (L414): the first is 2.
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    k.define(k.def("none"), once((x) => k.call(sum, k.call(keep, items(1, x), big())), k.int(0)));
    // The answer known: backwards from it, as before.
    k.define(k.def("whole"), all((x) => k.call(keep, items(1, x, 4), big()), items(7, 4)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { kept: [5], "mapped then kept": [5], "kept then mapped": [5], none: [2], whole: [7] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L382: date year run backwards lists the year's dates in order, 366 of
// them in a leap year. It listed nothing.
test("date year run backwards lists the year's dates", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), year = find("date year"), text = find("date text"), map = find("map");
  const c = program((k) => {
    const dates = (y: number) => k.thunk(() => k.call(map, k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["d"], (d) => k.call(year, d)), k.int(y)))), k.fn(["d"], (d) => k.call(text, d))));
    k.define(k.def("2026"), dates(2026));
    k.define(k.def("2024"), dates(2024));
    k.define(k.def("1900"), dates(1900));
    k.define(k.def("-1"), dates(-1));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(String);
  const y26 = run("2026");
  assert.equal(y26.length, 365);
  assert.deepEqual([y26[0], y26[58], y26[59], y26[364]], ["2026-01-01", "2026-02-28", "2026-03-01", "2026-12-31"]);
  const y24 = run("2024");
  assert.equal(y24.length, 366);
  assert.deepEqual([y24[0], y24[59], y24[365]], ["2024-01-01", "2024-02-29", "2024-12-31"]);
  assert.equal(run("1900").length, 365);
  assert.equal(run("-1").length, 365);
});

// L381: json printed run backwards reads the text with json read, run
// forwards, and lists the Json where printing it gives the text back.
// json read run inside the search, without the names it reads by,
// searched the grammar without end.
test("json printed run backwards reads the text", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), printed = find("json printed");
  const c = program((k) => {
    const back = (text: string) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["j"], (j) => k.call(printed, j)), k.lit(text)))));
    k.define(k.def("list"), back("[1,true]"));
    k.define(k.def("object"), back('{"a":[2,null],"b":"x"}'));
    // Not what json printed writes (a space, a text that isn't JSON).
    k.define(k.def("spaced"), back("[1, true]"));
    k.define(k.def("not json"), back("nope"));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {}, names: c.names });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((v) => showValue(v, c.code, c.names));
  assert.deepEqual(run("list"), ["json list([json number(1), json bool(true)])"]);
  assert.equal(run("object").length, 1);
  assert.deepEqual(run("spaced"), []);
  assert.deepEqual(run("not json"), []);
});

// L398: take and drop of a list with an unknown count, read by another
// call, searched without end: sum(drop(range(5), x)) = 9. A known list
// is cut at each count it has room for, so what reads the cut waits for
// it, and the cut lists its counts.
test("what reads take or drop of an unknown count waits for it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const upTo5 = () => k.call(INT_OPS.range, k.int(5));
    k.define(k.def("dropped"), all((x) => k.call(sum, k.call(find("drop"), upTo5(), x)), k.int(9)));
    k.define(k.def("taken"), all((x) => k.call(sum, k.call(find("take"), upTo5(), x)), k.int(3)));
    k.define(k.def("none left"), all((x) => k.call(PRELUDE_DEFS.length, k.call(find("drop"), upTo5(), x)), k.int(0)));
    k.define(k.def("none taken"), all((x) => k.call(PRELUDE_DEFS.length, k.call(find("take"), upTo5(), x)), k.int(0)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("dropped"), [2]);
  assert.deepEqual(run("taken"), [3]);
  // Past an end a cut is all or none of the list, nearer first.
  assert.deepEqual(run("none left").slice(0, 3), [5, 6, 7]);
  assert.deepEqual(run("none taken").slice(0, 3), [0, -1, -2]);
});

// L400: a function written in place that reads the unknown went last in
// the plan, which found it from map's answer: map ran with no function,
// and sum(map([1, 2], (y) => y + x)) = 9 searched for its list without end.
test("a function written in place is made before what calls it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse"), sum = find("sum"), map = find("map");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("added"), all((x) => k.call(sum, k.call(map, items(1, 2), k.fn(["y"], (y) => k.call(INT_OPS.add, y, x)))), k.int(9)));
    k.define(k.def("scaled"), all((x) => k.call(sum, k.call(map, k.call(INT_OPS.range, k.int(3)), k.fn(["y"], (y) => k.call(INT_OPS.mul, y, x)))), k.int(6)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("added"), [3]);
  assert.deepEqual(run("scaled"), [2]);
});

// L401: length(flatten(copies(x, [1, 2]))) = 6 searched without end:
// flatten, its answer's length known, searched for lists of lists that
// make it. It waits for copies to make its list, and copies for its
// count, so the run ends; the count is then tried from 0 up (L395).
test("flatten waits for a list another call makes", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    k.define(k.def("flattened copies"), once((x) => k.call(PRELUDE_DEFS.length, k.call(find("flatten"), k.call(PRELUDE_DEFS.copies, x, items(1, 2)))), k.int(6)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("flattened copies"), [3]);
});

// L402: a function written in place that the plan had waiting went
// last, so keep had no function and sum searched for its list without
// end: sum(keep([1, 2, 3, 4], (y) => x < y)) = 7. It ends, and lists 2
// since L404 (the tests bound x between 2 and 2).
test("a function written in place goes first even where the plan waits", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("kept"), all((x) => k.call(find("sum"), k.call(find("keep"), items(1, 2, 3, 4), k.fn(["y"], (y) => k.call(INT_OPS.less, x, y)))), k.int(7)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  assert.deepEqual((fromList([...r.call(r.value(c.named("kept")))][0]) as Value[]).map(Number), [2]);
});

// L403: reverse(range(x)) = [2, 1, 0] listed nothing: reverse waited for
// range to make its list, and range for its count. A call whose answer
// gives its input (reverse, sort) runs once its answer is there.
test("reverse or sort of a range runs from its answer", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("reversed"), all((x) => k.call(find("reverse"), k.call(INT_OPS.range, x)), items(2, 1, 0)));
    k.define(k.def("sorted"), all((x) => k.call(find("sort"), k.call(find("reverse"), k.call(INT_OPS.range, x))), items(0, 1)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("reversed"), [3]);
  assert.deepEqual(run("sorted"), [2]);
});

// L405: as reverse and sort (L403), append, map and numbered of a range
// waited for it, and range for its count: map(range(x), (y) => y * 2) =
// [0, 2, 4] listed nothing. Their answer fixes their list's length, so
// they run once it is there.
test("append, map and numbered of a range run from their answer", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const upTo = (x: Id) => k.call(INT_OPS.range, x);
    k.define(k.def("mapped"), all((x) => k.call(find("map"), upTo(x), k.fn(["y"], (y) => k.call(INT_OPS.mul, y, k.int(2)))), items(0, 2, 4)));
    k.define(k.def("appended"), all((x) => k.call(find("reverse"), k.call(find("append"), upTo(x), items(7))), items(7, 1, 0)));
    k.define(k.def("numbered"), all((x) => k.call(PRELUDE_DEFS.length, k.call(find("numbered"), upTo(x))), k.int(3)));
    k.define(k.def("squares"), all((x) => k.call(PRELUDE_DEFS.length, k.call(find("map"), upTo(x), k.fn(["y"], (y) => k.call(INT_OPS.mul, y, y)))), k.int(3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("mapped"), [3]);
  assert.deepEqual(run("appended"), [2]);
  assert.deepEqual(run("numbered"), [3]);
  assert.deepEqual(run("squares"), [3]);
});

// L406: drop with its count there and zipped with its other list there
// waited for a range too: drop(range(x), 1) = [1, 2] listed nothing.
test("drop and zipped of a range run from their answer", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const pairs = (...ps: [number, number][]) => ps.reduceRight<Id>((tail, [a, b]) => k.call(CONS, k.call(PAIR_V, k.int(a), k.int(b)), tail), NIL);
    k.define(k.def("dropped"), all((x) => k.call(find("drop"), k.call(INT_OPS.range, x), k.int(1)), items(1, 2)));
    k.define(k.def("zipped"), all((x) => k.call(find("zipped"), k.call(INT_OPS.range, x), items(5, 6)), pairs([0, 5], [1, 6])));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("dropped"), [3]);
  // The shortest range (L344: zipped lists the nearest).
  assert.deepEqual(run("zipped"), [2]);
});

// L408: as take and drop (L398), replace at and item at of a known list
// are made from the list, their place listed by their rule: sum(replace
// at(range(3), x, 9)) = 11 searched for a list to sum without end.
test("what reads replace at of an unknown place waits for it", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("replaced"), all((x) => k.call(find("sum"), k.call(find("replace at"), k.call(INT_OPS.range, k.int(3)), x, k.int(9))), k.int(11)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  assert.deepEqual((fromList([...r.call(r.value(c.named("replaced")))][0]) as Value[]).map(Number), [1]);
});

// L409: range from(2, x) is a map over a range. sum(range from(2, x)) = 9
// searched for a list without end; it waits as for a range (L395a).
// length(range from(2, x)) = 3 searched too: map, its answer three
// unknown items, ran as if it had none, and now runs from them.
test("range from of an unknown end", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    k.define(k.def("summed"), once((x) => k.call(find("sum"), k.call(PRELUDE_DEFS["range from"], k.int(2), x)), k.int(9)));
    k.define(k.def("length"), all((x) => k.call(PRELUDE_DEFS.length, k.call(PRELUDE_DEFS["range from"], k.int(2), x)), k.int(3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("summed"), [5]);
  assert.deepEqual(run("length"), [5]);
});

// L404: keep's test reading an unknown: its own code's if waited for the
// test, the test for the unknown, and nothing was listed. keep's rule
// takes the test item by item, and each Int comparison with one side
// unknown bounds it; an unknown left between two bounds is tried.
test("keep whose test reads an unknown", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("counted"), all((x) => k.call(PRELUDE_DEFS.length, k.call(find("keep"), k.call(INT_OPS.range, k.int(10)), k.fn(["y"], (y) => k.call(INT_OPS.less, y, x)))), k.int(4)));
    // Only bounded on one side: the answers have no end, tried from the
    // bound on (L414), so the first is 3 and below it -1.
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    k.define(k.def("over"), once((x) => k.call(PRELUDE_DEFS.length, k.call(find("keep"), k.call(INT_OPS.range, k.int(3)), k.fn(["y"], (y) => k.call(INT_OPS.less, y, x)))), k.int(3)));
    k.define(k.def("under"), once((x) => k.call(PRELUDE_DEFS.length, k.call(find("keep"), k.call(INT_OPS.range, k.int(3)), k.fn(["y"], (y) => k.call(INT_OPS.less, x, y)))), k.int(3)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("counted"), [4]);
  assert.deepEqual(run("over"), [3]);
  assert.deepEqual(run("under"), [-1]);
});

// L415: an Int any value fits, x · 0 = 0 or power(x, 0) = 1, listed
// nothing. It is tried the nearest 0 first, 0, 1, −1, 2 and on, as
// remainder's answers are; power(x, 0) = 2 has none.
test("an Int any value fits is tried from 0 out", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const fuelled = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.fuel, k.int(12), k.thunk(() => k.call(inverse, k.fn(["x"], f), y))))));
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    k.define(k.def("times 0"), fuelled((x) => k.call(INT_OPS.mul, x, k.int(0)), k.int(0)));
    k.define(k.def("times 0 plus 1"), once((x) => k.call(INT_OPS.add, k.call(INT_OPS.mul, k.int(0), x), k.int(1)), k.int(1)));
    k.define(k.def("to the 0"), once((x) => k.call(INT_OPS.power, x, k.int(0)), k.int(1)));
    k.define(k.def("to the 0 is 2"), once((x) => k.call(INT_OPS.power, x, k.int(0)), k.int(2)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("times 0").slice(0, 5), [0, 1, -1, 2, -2]);
  assert.deepEqual(run("times 0 plus 1"), [0]);
  assert.deepEqual(run("to the 0"), [0]);
  assert.deepEqual(run("to the 0 is 2"), []);
});

// L416: an Int's bits run backwards listed nothing. xor's other side is
// one; or's are a few, the nearest 0 first; shifted down is a quotient by
// 2ⁿ, or for a negative n the one shifted back.
test("an Int's bits run backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))));
    k.define(k.def("xor"), all((x) => k.call(INT_OPS.bitXor, x, k.int(12)), 5));
    k.define(k.def("or"), all((x) => k.call(INT_OPS.bitOr, k.int(12), x), 13));
    k.define(k.def("or, negative"), all((x) => k.call(INT_OPS.bitOr, x, k.int(3)), -1));
    k.define(k.def("or, a bit missing"), all((x) => k.call(INT_OPS.bitOr, x, k.int(12)), 5));
    k.define(k.def("down"), all((x) => k.call(INT_OPS.shiftDown, x, k.int(2)), 3));
    k.define(k.def("down, negative"), all((x) => k.call(INT_OPS.shiftDown, x, k.int(1)), -2));
    k.define(k.def("up"), all((x) => k.call(INT_OPS.shiftDown, x, k.int(-2)), 12));
    k.define(k.def("up, not there"), all((x) => k.call(INT_OPS.shiftDown, x, k.int(-2)), 13));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { xor: [9], or: [1, 5, 9, 13], "or, negative": [-1, -2, -3, -4], "or, a bit missing": [], down: [12, 13, 14, 15], "down, negative": [-3, -4], up: [3], "up, not there": [] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L417: lowest terms run backwards listed nothing: lowest terms(x, 4) =
// (1, 2) is 2, the top scaled to the bottom; none where it doesn't
// divide or the answer isn't in lowest terms.
test("lowest terms run backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, p: number, q: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.call(PAIR_V, k.int(p), k.int(q))))));
    k.define(k.def("top"), all((x) => k.call(INT_OPS.lowestTerms, x, k.int(4)), 1, 2));
    k.define(k.def("top, negative"), all((x) => k.call(INT_OPS.lowestTerms, x, k.int(-4)), 1, 2));
    k.define(k.def("bottom"), all((x) => k.call(INT_OPS.lowestTerms, k.int(3), x), 1, 2));
    k.define(k.def("not dividing"), all((x) => k.call(INT_OPS.lowestTerms, x, k.int(4)), 1, 3));
    k.define(k.def("not lowest"), all((x) => k.call(INT_OPS.lowestTerms, x, k.int(4)), 2, 4));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  const want: Record<string, number[]> = { top: [2], "top, negative": [-2], bottom: [6], "not dividing": [], "not lowest": [] };
  for (const n of Object.keys(want)) assert.deepEqual(run(n), want[n], n);
});

// L418: and's answers are any bits outside the known side, without end:
// tried the nearest 0 first, each a step; none where the answer has a bit
// the known side lacks.
test("an Int's bits and run backwards", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const fuelled = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.fuel, k.int(60), k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))))));
    k.define(k.def("and"), fuelled((x) => k.call(INT_OPS.bitAnd, x, k.int(12)), 4));
    k.define(k.def("and, a bit missing"), fuelled((x) => k.call(INT_OPS.bitAnd, k.int(12), x), 1));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("and").slice(0, 6), [4, 5, 6, 7, -9, -10]);
  assert.deepEqual(run("and, a bit missing"), []);
});

// L419: an Int's equation that holds whatever it is, x − x = 0 or
// x + 1 − x = 1, was dropped and left x open, so nothing was listed. It
// leaves x any Int, tried the nearest 0 first; x + 1 − x = 2 has none.
test("an Int's equation that always holds tries every Int", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const once = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y))), k.thunk(() => k.call(S.fail))))));
    const fuelled = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.fuel, k.int(60), k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))))));
    const all = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))));
    k.define(k.def("less itself"), once((x) => k.call(INT_OPS.sub, x, x), 0));
    k.define(k.def("one more less itself"), fuelled((x) => k.call(INT_OPS.sub, k.call(INT_OPS.add, x, k.int(1)), x), 1));
    k.define(k.def("never"), all((x) => k.call(INT_OPS.sub, k.call(INT_OPS.add, x, k.int(1)), x), 2));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("less itself"), [0]);
  assert.deepEqual(run("one more less itself").slice(0, 5), [0, 1, -1, 2, -2]);
  assert.deepEqual(run("never"), []);
});

// L420: an Int's abs with neither side known runs as its two arms, so
// abs(x) + x = 0 lists 0 and then every Int below (it listed nothing: one
// equation of abs, the scan's, has no whole answers past 0).
test("an Int's abs with neither side known runs as its two arms", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))));
    const fuelled = (f: (x: Id) => Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.fuel, k.int(60), k.thunk(() => k.call(inverse, k.fn(["x"], f), k.int(y)))))));
    const absPlus = (x: Id) => k.call(INT_OPS.add, k.call(INT_OPS.abs, x), x);
    k.define(k.def("four"), all(absPlus, 4));
    k.define(k.def("none"), all(absPlus, 3));
    k.define(k.def("zero"), fuelled(absPlus, 0));
    k.define(k.def("shifted"), all((x) => k.call(INT_OPS.sub, k.call(INT_OPS.abs, k.call(INT_OPS.add, x, k.int(-1))), k.int(2)), 0));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("four"), [2]);
  assert.deepEqual(run("none"), []);
  assert.deepEqual(run("zero").slice(0, 4), [0, -1, -2, -3]);
  assert.deepEqual(run("shifted"), [3, -1]);
});

// L392: an array around an unknown item is held as its list until the
// item is known, so what reads its items reads that list: sum(tensor
// items(tensor of([2], [x, 2]))) = 5 listed nothing, the array waiting
// for every item.
test("an array around an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const tensor = (x: Id) => k.call(find("tensor of"), items(2), items(x, 2));
    k.define(k.def("summed"), all((x) => k.call(find("sum"), k.call(find("tensor items"), tensor(x))), k.int(5)));
    // Held, it is still the array it stands for.
    k.define(k.def("same"), all((x) => tensor(x), k.call(find("tensor of"), items(2), items(3, 2))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("summed"), [3]);
  assert.deepEqual(run("same"), [3]);
});

// L410: a held array's length is its list's (L392 held it): array
// length(array of([x, 2])) + x = 5 listed nothing, the length waiting
// for x.
test("the length of an array around an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    const arr = (x: Id) => k.call(ARRAY_OPS.of, k.call(CONS, x, k.call(CONS, k.int(2), NIL)));
    k.define(k.def("sized"), all((x) => k.call(INT_OPS.add, k.call(ARRAY_OPS.length, arr(x)), x), k.int(5)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  assert.deepEqual((fromList([...r.call(r.value(c.named("sized")))][0]) as Value[]).map(Number), [3]);
});

// L411: an item of a held array is its list's item at that place:
// tensor entry(tensor of([2, 2], [1, x, 3, 4]), [0, 1]) = 7 listed
// nothing, the entry waiting for the whole array.
test("an item of an array around an unknown item", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: (number | Id)[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, typeof x === "number" ? k.int(x) : x, tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("entry"), all((x) => k.call(find("tensor entry"), k.call(find("tensor of"), items(2, 2), items(1, x, 3, 4)), items(0, 1)), k.int(7)));
    const arr = (x: Id) => k.call(ARRAY_OPS.of, items(x, 2));
    k.define(k.def("first"), all((x) => k.call(ARRAY_OPS.at, arr(x), k.int(0)), k.int(4)));
    // Past its end there is no item.
    k.define(k.def("past"), all((x) => k.call(ARRAY_OPS.at, arr(x), k.int(5)), k.int(4)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("entry"), [7]);
  assert.deepEqual(run("first"), [4]);
  assert.deepEqual(run("past"), []);
});

// L412: copies onto with an unknown count, its answer there, tries each
// count up to the answer's length: copies onto(x, 7, [1]) = [7, 7, 1]
// counted down from x without end.
test("copies onto an unknown count", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("two"), all((x) => k.call(find("copies onto"), x, k.int(7), items(1)), items(7, 7, 1)));
    // Not the list it went onto: none.
    k.define(k.def("none"), all((x) => k.call(find("copies onto"), x, k.int(7), items(1)), items(7, 1, 1)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("two"), [2]);
  assert.deepEqual(run("none"), []);
});

// L413: reverse onto with the list not known and the answer there splits
// the answer: reverse onto(x, [9]) = [5, 1, 9] tried every longer list
// without end.
test("reverse onto an unknown list", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const all = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], f), y))));
    k.define(k.def("split"), all((x) => k.call(find("reverse onto"), x, items(9)), items(5, 1, 9)));
    // Not what it went onto: none.
    k.define(k.def("none"), all((x) => k.call(find("reverse onto"), x, items(8)), items(5, 1, 9)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map((l) => (fromList(l) as Value[]).map(Number));
  assert.deepEqual(run("split"), [[1, 5]]);
  assert.deepEqual(run("none"), []);
});

// L395 and L407: a count of a range or of copies that nothing pinned,
// with the answer open, is tried 0, 1, 2 and on without end (Ersagun's
// card, 12-04: every count, no bound), so the first that fits is listed
// first and asking for every answer keeps searching.
test("an open count is tried from 0 up", () => {
  const find = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && LIBRARY.code.nodes[d]?.kind === "def")!;
  const inverse = find("inverse");
  const c = program((k) => {
    const items = (...xs: number[]) => xs.reduceRight<Id>((tail, x) => k.call(CONS, k.int(x), tail), NIL);
    const once = (f: (x: Id) => Id, y: Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(S.first, k.thunk(() => k.call(inverse, k.fn(["x"], f), y)), k.thunk(() => k.call(S.fail))))));
    const upTo = (x: Id) => k.call(INT_OPS.range, x);
    k.define(k.def("flat"), once((x) => k.call(find("flat map"), upTo(x), k.fn(["y"], (y) => k.call(CONS, y, k.call(CONS, y, NIL)))), items(0, 0, 1, 1)));
    k.define(k.def("taken"), once((x) => k.call(find("take"), upTo(x), k.int(2)), items(0, 1)));
    k.define(k.def("appended"), once((x) => k.call(find("sum"), k.call(find("append"), upTo(x), items(5))), k.int(8)));
    // Past 64 too: there is no bound.
    k.define(k.def("far"), once((x) => k.call(find("sum"), upTo(x)), k.int(4950)));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Value[]).map(Number);
  assert.deepEqual(run("flat"), [2]);
  assert.deepEqual(run("taken"), [2]);
  assert.deepEqual(run("appended"), [3]);
  assert.deepEqual(run("far"), [100]);
});

// I419: an Int as a Float64 run backwards: as float64(n + 1) = 3.0 is 2,
// none for 3.5; past 2⁵³ a Float64 is each Int that rounds to it.
test("an Int as a Float64 runs backwards", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["n"], (n) => k.call(INT_OPS.toNumber, k.call(INT_OPS.add, n, k.int(1)))), k.lit(y)))));
    k.define(k.def("three"), all(3));
    k.define(k.def("half"), all(3.5));
    k.define(k.def("past"), all(2 ** 53 + 2));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as unknown[]).map(String);
  assert.deepEqual(run("three"), ["2"]);
  assert.deepEqual(run("half"), []);
  assert.deepEqual(run("past"), [String(2n ** 53n + 1n)]);
});

// I420: an Int equation given an Int past 2⁵³ found by the search (here
// each Int that rounds to 2⁵⁴) solved in Float64s, which don't hold it,
// and the exact check refused the answer: three of the four were lost.
test("an Int sum past 2⁵³ found by the search is worked out exactly", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    k.define(k.def("past"), k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["n"], (n) => k.call(INT_OPS.toNumber, k.call(INT_OPS.add, n, k.int(1)))), k.lit(2 ** 54))))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const got = (fromList([...r.call(r.value(c.named("past")))][0]) as unknown[]).map((v) => BigInt(v as bigint)).sort((a, b) => (a < b ? -1 : 1));
  const p = 2n ** 54n;
  assert.deepEqual(got, [p - 2n, p - 1n, p, p + 1n]);
});

// I421: an Int's mod with neither side known listed nothing: its rule
// took remainder's way only for a known answer, and the def's own body
// waits for x. It now goes remainder's way with the answer unknown too,
// bounded to the divisor's side.
test("an Int's mod with neither side known is found as its remainder", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: Id, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, f, k.int(y)))));
    const mod = (x: Id, n: number) => k.call(PRELUDE_DEFS["mod of ints"], x, k.int(n));
    k.define(k.def("both"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, mod(x, 5), k.call(INT_OPS.quotient, x, k.int(5)))), 5));
    k.define(k.def("negative"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, mod(x, -4), x)), 14));
    k.define(k.def("by zero"), all(k.fn(["x"], (x) => k.call(INT_OPS.add, mod(x, 0), x)), 3));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(run("both"), [9, 13, 17, 21, 25]);
  assert.deepEqual(run("negative"), [15, 17]);
  assert.deepEqual(run("by zero"), []);
});

// I423: an Int's quotient run backwards for the divisor listed nothing:
// quotient(100, x) = 33 is 3. The divisors with that quotient are a range
// on each side of 0, listed nearest 0 first.
test("an Int's quotient runs backwards for the divisor", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (a: number, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.quotient, k.int(a), x)), k.int(y)))));
    k.define(k.def("one"), all(100, 33));
    k.define(k.def("below"), all(100, -34));
    k.define(k.def("both below"), all(-100, -4));
    k.define(k.def("none"), all(7, 8));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number);
  assert.deepEqual(run("one"), [3]);
  assert.deepEqual(run("below"), [-3]);
  assert.deepEqual(run("both below"), [25, 26, 27, 28, 29, 30, 31, 32, 33]);
  assert.deepEqual(run("none"), []);
});

// I428: an Int's quotient with the divisor and the answer both unknown
// listed nothing: quotient(100, x) + x = 25 is 5, 20 and 21. Divisors
// within a's size are listed nearest 0 first, then those past it, whose
// quotient is 0 or −1.
test("an Int's quotient runs backwards with the divisor and the answer unknown", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (a: number, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(INT_OPS.quotient, k.int(a), x), x)), k.int(y)))));
    k.define(k.def("within"), all(100, 25));
    k.define(k.def("past"), all(7, 200));
    k.define(k.def("zero"), all(0, 3));
    k.define(k.def("negative"), all(-7, -20));
    k.define(k.def("past below"), all(7, -201));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(run("within"), [5, 20, 21]);
  assert.deepEqual(run("past"), [200]);
  assert.deepEqual(run("zero"), [3]);
  assert.deepEqual(run("negative"), [-20]);
  assert.deepEqual(run("past below"), [-200]);
});

// I429: an Int's remainder with the divisor and the answer both unknown
// listed nothing: remainder(100, x) + x = 20 is 16 and 20. Past the
// dividend's size the remainder is the dividend, or the dividend plus the
// divisor on the other side.
test("an Int's remainder runs backwards with the divisor and the answer unknown", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (a: number, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.add, k.call(INT_OPS.remainder, k.int(a), x), x)), k.int(y)))));
    k.define(k.def("within"), all(100, 20));
    k.define(k.def("past"), all(7, 207));
    k.define(k.def("past below"), all(7, -193));
    k.define(k.def("negative"), all(-7, -207));
    k.define(k.def("zero"), all(0, 3));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(run("within"), [16, 20]);
  assert.deepEqual(run("past"), [200]);
  assert.deepEqual(run("past below"), [-100]);
  assert.deepEqual(run("negative"), [-200]);
  assert.deepEqual(run("zero"), [3]);
});

// I433: a recursion guarded by an Int comparison, sumto(n) = if n < 1 then
// 0 else n + sumto(n − 1), listed nothing backwards: the modes had no way
// through Int's <, so the plan of the arm was stuck. Its answer known, a
// comparison bounds the side not known (relate.ts, L404).
test("a recursion guarded by an Int comparison runs backwards", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const sumto = k.def("sumto");
    k.define(sumto, k.fn(["n"], (n) => k.if(k.call(INT_OPS.less, n, k.int(1)), k.int(0), k.call(INT_OPS.add, n, k.call(sumto, k.call(INT_OPS.sub, n, k.int(1)))))));
    for (const y of [1, 6, 55]) k.define(k.def(`at ${y}`), k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(sumto, x)), k.int(y))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const first = (n: string) => Number(r.call(r.value(c.named(n)))[Symbol.iterator]().next().value);
  assert.deepEqual([first("at 1"), first("at 6"), first("at 55")], [1, 3, 10]);
});

// I424: an Int's remainder run backwards for the divisor listed nothing:
// remainder(100, x) = 0 is each divisor of 100, either sign. x divides
// a − r, with r 0 or on x's side and nearer 0.
test("an Int's remainder runs backwards for the divisor", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (a: number, y: number) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["x"], (x) => k.call(INT_OPS.remainder, k.int(a), x)), k.int(y)))));
    k.define(k.def("divides"), all(49, 0));
    k.define(k.def("left"), all(100, 4));
    k.define(k.def("below"), all(100, -2));
    k.define(k.def("negative"), all(-7, 1));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as number[]).map(Number);
  assert.deepEqual(run("divides"), [1, -1, 7, -7, 49, -49]);
  assert.deepEqual(run("left"), [6, 8, 12, 16, 24, 32, 48, 96]);
  assert.deepEqual(run("below"), [-3, -6, -17, -34, -51, -102]);
  assert.deepEqual(run("negative"), [2, 4, 8]);
});

// Outside review 2026-12-20 (I9014): text is code points, but the cuts of a
// join run backwards were made at every UTF-16 code unit, so "🎸" gave a
// third answer, its surrogate pair split into two halves that aren't text.
test("a join run backwards cuts text between characters, never inside one", () => {
  const c = program((k) => {
    const joined = k.def("joined");
    k.define(joined, k.fn(["a", "b"], (a, b) => k.call(S.concat, a, b)));
  });
  assert.deepEqual(c.info.errors, []);
  const joined = c.named("joined");
  const [a, b] = params(c.code, joined);
  const whole = (t: string) => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(t);
  for (const t of ["", "a", "é", "🎸", "a🎸b", "𝄞"]) {
    const answers = [...relate(c.code, joined, { out: t })].map((x) => [x.values[a], x.values[b]] as [string, string]);
    assert.equal(answers.length, [...t].length + 1, t);
    for (const [x, y] of answers) assert.ok(x + y === t && whole(x) && whole(y), `${t}: ${JSON.stringify([x, y])}`);
  }
});

// L424a: a pair nothing is known of is a pair of two unknowns, so what reads
// its parts is an equation on them. It waited for the pair, and inverse of a
// function of two inputs listed nothing.
test("a pair with both parts unknown is taken apart by reading them", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const all = (f: (x: Id, y: Id) => Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], (p) => f(k.call(tuplePart(2, 0), p), k.call(tuplePart(2, 1), p))), k.x(TRUE)))));
    k.define(k.def("point"), all((x, y) => k.call(S.and, k.call(S.equal, k.call(INT_OPS.add, x, y), k.int(10)), k.call(S.equal, k.call(INT_OPS.sub, x, y), k.int(4)))));
    k.define(k.def("circle"), all((x, y) => k.call(S.and, k.call(S.equal, k.call(INT_OPS.add, k.call(INT_OPS.mul, x, x), k.call(INT_OPS.mul, y, y)), k.int(25)), k.call(S.equal, y, k.call(INT_OPS.sub, x, k.int(1))))));
    k.define(k.def("none"), all((x, y) => k.call(S.and, k.call(S.equal, k.call(INT_OPS.add, x, y), k.int(10)), k.call(S.equal, k.call(INT_OPS.add, x, y), k.int(11)))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Data[]).map((p) => p.fields.map(Number));
  assert.deepEqual(run("point"), [[7, 3]]);
  assert.deepEqual(run("circle").sort((p, q) => p[0] - q[0]), [[-3, -4], [4, 3]]);
  assert.deepEqual(run("none"), []);
});

// L424b: fractions' equations were solved only where they came to one
// polynomial of one unknown, so two straight lines that cross gave nothing
// where Float64 gave the point.
test("fractions' equations are eliminated between, exactly", () => {
  const inverse = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "inverse" && LIBRARY.code.nodes[d]?.kind === "def")!;
  const c = program((k) => {
    const q = (v: number) => k.lit(v);
    const [add, sub, mul] = [ARITH.add, ARITH.sub, ARITH.mul].map((op) => (a: Id, b: Id) => k.call(op, a, b));
    const both = (a: Id, b: Id) => k.call(S.and, a, b), same = (a: Id, b: Id) => k.call(S.equal, a, b);
    const all = (n: number, f: (...xs: Id[]) => Id) => k.thunk(() => k.call(S.all, k.thunk(() => k.call(inverse, k.fn(["p"], (p) => f(...Array.from({ length: n }, (_, i) => k.call(tuplePart(n, i), p)))), k.x(TRUE)))));
    k.define(k.def("point"), all(2, (x, y) => both(same(add(x, y), q(10.5)), same(x, mul(q(2), y)))));
    k.define(k.def("sevenths"), all(2, (x, y) => both(same(add(x, mul(q(3), y)), q(4.5)), same(sub(x, mul(q(0.5), y)), q(0.5)))));
    k.define(k.def("three"), all(3, (x, y, z) => both(same(add(add(x, y), z), q(1.5)), both(same(x, y), same(y, mul(q(2), z))))));
    k.define(k.def("circle"), all(2, (x, y) => both(same(add(mul(x, x), mul(y, y)), q(6.25)), same(y, sub(x, q(0.5))))));
    k.define(k.def("none"), all(2, (x, y) => both(same(add(x, y), q(10.5)), same(add(x, y), q(11.5)))));
    k.define(k.def("line"), all(2, (x, y) => same(add(x, y), q(10.5))));
  }, LIBRARY.code);
  assert.deepEqual(c.info.errors.map((e) => e.message), []);
  const r = makeRunner(c.code, c.info, { print: () => {} });
  const run = (n: string) => (fromList([...r.call(r.value(c.named(n)))][0]) as Data[]).map((p) => p.fields.map((f) => (f as Data).fields.map(Number).join("/")));
  assert.deepEqual(run("point"), [["7/1", "7/2"]]);
  assert.deepEqual(run("sevenths"), [["15/14", "8/7"]]);
  assert.deepEqual(run("three"), [["3/5", "3/5", "3/10"]]);
  assert.deepEqual(run("circle").sort(), [["-3/2", "-2/1"], ["2/1", "3/2"]]);
  assert.deepEqual(run("none"), []);
  assert.deepEqual(run("line"), []); // never pinned down, so skipped
});

test("a draw keeps its inputs, so it is read back as they were (I2002)", () => {
  // liquid-page's `frame of` backwards made its two functions in the
  // search and stopped: they couldn't be handed to the evaluator's draw.
  const p = program((k) => {
    const mesh = () => k.call(FRAME_V.mesh, k.list(k.lit(0)), k.list(k.int(0)));
    k.define(k.def("given"), k.fn(["x", "vertex", "fragment"], (x, v, f) => k.call(FRAME_OPS.draw, mesh(), k.list(x), v, f)));
    k.define(k.def("made"), k.fn(["x"], (x) => k.call(FRAME_OPS.draw, mesh(), k.list(x), k.fn(["i", "c"], (i, c) => k.call(FRAME_V.placed, i, c)), k.fn(["v"], (v) => v))));
  });
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const r = makeRunner(p.code, p.info, { print: () => {} });
  const [drawn] = [...r.call(r.value(p.named("made")), 7)];
  const [x, vertex, fragment] = params(p.code, p.named("given"));
  const [a, ...more] = [...relate(p.code, p.named("given"), { out: drawn })];
  assert.equal(more.length, 0);
  assert.equal(shown(a, x), "7");
  const fields = (drawn as Data).fields;
  assert.deepEqual([vertex, fragment].map((i) => (a.values[i] as { orig?: unknown }).orig), [fields[2], fields[3]]);
  // Two functions written apart are not taken to be the same one: no
  // answer, and no error.
  assert.deepEqual([...relate(p.code, p.named("made"), { out: drawn })], []);
});
