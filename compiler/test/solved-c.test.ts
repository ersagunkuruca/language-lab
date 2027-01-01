// A relation used one way on C (C195a): the solver's plan written as the
// scalar profile's code, its answer rounded as the solver rounds it
// (+x.toPrecision(12), and 0 for what rounding left of 0), so native code gives the
// evaluator's bits, halfway cases included.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { CONS, INT_OPS, NIL, NONE, PAIR_V, SHOW_ANY, S, SOME } from "../../ters/src/lang/std.ts";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WASI } from "node:wasi";
import { B } from "../../ters/src/prelude.ts";
import { lowerScalar } from "../src/scalar.ts";
import { build, skip } from "./c-harness.ts";
import { parseSaved } from "../../ters/src/saved.ts";
import { wasiImports } from "../src/wasi-imports.ts";
import { seeded } from "../../ters/test/helpers.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

function program() {
  const k = new Lang();
  // plus nothing(x) = x + 0, and lin(x) = 2x + 3, each solved for x.
  const plus = k.def("plus nothing"), lin = k.def("lin");
  k.define(plus, k.fn(["x"], (x) => k.call(B.add, x, k.lit(0))));
  k.define(lin, k.fn(["x"], (x) => k.call(B.add, k.call(B.mul, k.lit(2), x), k.lit(3))));
  const param = (d: string) => (k.code.nodes[(k.code.nodes[d] as { body: string }).body] as { params: string[] }).params[0];
  const px = param(plus), lx = param(lin);
  const back = k.def("back"), solveLin = k.def("solve lin");
  k.define(back, k.fn(["v"], (v) => k.solve(plus, { out: v }, { [px]: "x" }, ({ [px]: y }) => y)));
  k.define(solveLin, k.fn(["v"], (v) => k.solve(lin, { out: v }, { [lx]: "x" }, ({ [lx]: y }) => k.call(B.mul, y, k.lit(3)))));
  const main = k.def("main");
  k.define(main, k.call(solveLin, k.lit(7.3)));
  const code = base(k.code), names = { ...baseNames(), ...k.names };
  return { code, names, info: infer(code, names), back, solveLin, main };
}

function values(): number[] {
  const rnd = seeded(7).next;
  const vs: number[] = [];
  for (let i = 0; i < 400; i++) {
    const e = Math.floor(rnd() * 44) - 11;
    vs.push((rnd() < 0.5 ? -1 : 1) * (1 + rnd() * 9) * 10 ** e);
    const n = Math.floor(1e11 + rnd() * 9e11);
    vs.push((n + 0.5) * 10 ** (e - 11));
    vs.push(Number(((n + 0.5) / 1e11).toPrecision(17)) * 10 ** e);
  }
  return [...vs, 0, -0.5, 0.1 + 0.2, 1 / 3, 2 / 3, 1e-12, 5e-13, 1e-11, 123456789012.5, 1e21, 9.999999999995, 0.30000000000000004, 1e40, -7.3];
}

test("a relation solved one way on C gives the evaluator's answer, rounded as the solver rounds", { skip }, () => {
  const p = program();
  const lowered = lowerScalar(p.code, p.info, p.names, [p.back, p.solveLin], { data: true });
  const run = build(lowered);
  const at = (d: string) => lowered.funcs.findIndex((f) => f.def === d);
  const vs = values();
  const got = run(vs.map((v) => [at(p.back), [v]] as [number, number[]])).map((r) => r.value);
  // The solver's rounding (invertible/src/relation.js clean): x + 0 = v is
  // v itself, so a tiny one isn't rounding's (I2057).
  const clean = (x: number) => (Math.abs(x) < 1e-12 ? x : +x.toPrecision(12));
  const bad = vs.map((v, i) => [v, got[i], clean(v)]).filter(([, g, e]) => !Object.is(g, e));
  assert.deepEqual(bad, []);
  // lin solved for 7.3 is 2.15, then times 3; and the same as main on the evaluator.
  assert.deepEqual(run([[at(p.solveLin), [7.3]], [at(p.solveLin), [-1e5]]]).map((r) => r.value), [2.15 * 3, clean((-1e5 - 3) / 2) * 3]);
  assert.equal(runMain(p.code, p.info, p.main, { print: () => {}, names: p.names }), 2.15 * 3);
});

// A program printed by ters run, then by ters wasi (Node's WASI) and, with a
// C compiler, ters native.
async function throughLab(k: Lang): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "solved-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify(k.code));
  writeFileSync(join(dir, "names.default.json"), JSON.stringify(k.names));
  return throughDir(dir, dir);
}
async function throughDir(program: string, dir = mkdtempSync(join(tmpdir(), "solved-"))): Promise<string> {
  const want = spawnSync(process.execPath, [lab, "run", program], { encoding: "utf8" });
  assert.equal(want.status, 0, want.stderr);
  const made = spawnSync(process.execPath, [lab, "wasi", program, "-o", join(dir, "p.wasm")], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const of = join(dir, "out.txt"), fd = openSync(of, "w");
  const w = new WASI({ version: "preview1", args: ["p"], preopens: { ".": dir }, stdout: fd, stderr: fd, returnOnExit: true });
  w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(join(dir, "p.wasm"))), wasiImports(w)));
  closeSync(fd);
  assert.equal(readFileSync(of, "utf8"), want.stdout, "ters wasi");
  if (!skip) {
    const built = spawnSync(process.execPath, [lab, "native", program, "-o", join(dir, "p")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    assert.equal(spawnSync(join(dir, "p"), [], { encoding: "utf8" }).stdout, want.stdout, "ters native");
  }
  return want.stdout;
}
const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;
const firstParam = (k: Lang, d: string) => (k.code.nodes[(k.code.nodes[d] as { body: string }).body] as { params: string[] }).params[0];

// An answer under 1e-12 is 0 only where it may be what rounding left of 0
// (I2057). y / 60 is exact however small, and exp(−x) = y / 60 has an answer;
// x + 1 = 1 + 1e-13 is a sum, and its x is 0 as it was.
test("a tiny answer that isn't rounding's is kept on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const ways: [string, (x: string) => string, number[]][] = [
    ["sixty", (x) => k.call(B.mul, k.lit(60), x), [5.6e-12, 5.6e-16, -5.6e-13, 0, 1]],
    ["fall", (x) => k.call(B.mul, k.lit(60), k.call(B.exp, k.call(B.mul, k.lit(-1), x))), [5.614573781304105e-12, 1]],
    ["up", (x) => k.call(B.add, x, k.lit(1)), [1, 1 + 1e-13, 3]],
  ];
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...ways.flatMap(([name, body, ys]) => {
    const f = k.def(name);
    k.define(f, k.fn(["x"], (x) => body(x)));
    const x = firstParam(k, f);
    return ys.map((y) => k.call(S.first, k.thunk(() => k.solve(f, { out: k.lit(y) }, { [x]: "x" }, ({ [x]: v }) => v)), k.thunk(() => k.lit(-77))));
  }))));
  assert.equal(await throughLab(k), "[9.333333333333334e-14, 9.333333333333335e-18, -9.333333333333334e-15, 0, 0.016666667, 30, 4.094344562, 0, 0, 2]\n");
});

// Each value solved for through plus nothing, against the solver's rounding.
test("ters wasi and ters native solve a relation one way as ters run does", async () => {
  const k = new Lang(LIBRARY.code);
  const plus = k.def("plus nothing");
  k.define(plus, k.fn(["x"], (x) => k.call(B.add, x, k.lit(0))));
  const x = firstParam(k, plus);
  const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : +v.toPrecision(12));
  const pairs = values().slice(0, 300).map((v) => k.listOf(k.lit(v), k.lit(clean(v))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.call(lib("map"), k.listOf(...pairs), k.fn(["p"], (p) =>
    k.solve(plus, { out: k.call(lib("item at"), p, k.int(0), k.lit(0)) }, { [x]: "x" }, ({ [x]: y }) => k.call(S.equal, y, k.call(lib("item at"), p, k.int(1), k.lit(0))))))));
  assert.equal(await throughLab(k), `[${Array(300).fill("true").join(", ")}]\n`);
});

// A solve with two ways (C195b): every answer in a search, one where two
// ways give the same (0, and 1e-20's ±1e-10, which the solver's key takes
// for one), and the first where first asks.
test("a relation with several ways gives the solver's answers on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const sq = k.def("square");
  k.define(sq, k.fn(["x"], (x) => k.call(B.mul, x, x)));
  const x = firstParam(k, sq);
  const roots = k.def("roots"), one = k.def("a root");
  k.define(roots, k.fn(["v"], (v) => k.call(S.all, k.thunk(() => k.solve(sq, { out: v }, { [x]: "x" }, ({ [x]: y }) => y)))));
  k.define(one, k.fn(["v"], (v) => k.solve(sq, { out: v }, { [x]: "x" }, ({ [x]: y }) => k.call(B.mul, y, k.lit(10)))));
  const first = (v: number) => k.call(S.first, k.thunk(() => k.call(one, k.lit(v))), k.thunk(() => k.lit(-1)));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...[9, 0, -1, 2, 1e-20].map((v) => k.call(roots, k.lit(v))), k.listOf(first(16), first(-16)))));
  assert.equal(await throughLab(k), "[[3, -3], [0], [], [1.414213562, -1.414213562], [1e-10], [40, -1]]\n");
});

// A solve the relational interpreter runs, in a mode with one answer or
// none: its plan as functions. Text joined run backwards (a greeting's
// name), Int + and − (det), and a case built backwards (some(t + "!")).
test("a relational solve with one answer or none runs on WebAssembly and C as ters run does", async () => {
  const k = new Lang(LIBRARY.code);
  const param = (d: string) => firstParam(k, d);
  const greet = k.def("greet"), shifted = k.def("shifted"), said = k.def("said");
  k.define(greet, k.fn(["name"], (x) => k.call(S.concat, k.lit("hello, "), x)));
  k.define(shifted, k.fn(["n"], (x) => k.call(INT_OPS.sub, k.call(INT_OPS.add, x, k.int(3)), k.int(1))));
  k.define(said, k.fn(["o"], (o) => k.call(SOME, k.call(S.concat, o, k.lit("!")))));
  const who = k.def("who was greeted"), unshift = k.def("unshift"), heard = k.def("heard");
  const [g, n, o] = [param(greet), param(shifted), param(said)];
  k.define(who, k.fn(["t"], (t) => k.call(S.first, k.thunk(() => k.solve(greet, { out: t }, { [g]: "name" }, ({ [g]: y }) => y)), k.thunk(() => k.lit("nobody")))));
  k.define(unshift, k.fn(["t"], (t) => k.solve(shifted, { out: t }, { [n]: "n" }, ({ [n]: y }) => y)));
  k.define(heard, k.fn(["t"], (t) => k.call(S.first, k.thunk(() => k.solve(said, { out: t }, { [o]: "o" }, ({ [o]: y }) => y)), k.thunk(() => k.lit("?")))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...["hello, Ada", "goodbye", "hello, ", "hello, Çağrı ✨"].map((t) => k.call(who, k.lit(t))),
    k.call(S.show, k.call(unshift, k.int(10))), k.call(heard, k.call(SOME, k.lit("hi!"))), k.call(heard, k.call(SOME, k.lit("hi"))), k.call(heard, k.x(NONE)))));
  assert.equal(await throughLab(k), '["Ada", "nobody", "", "Çağrı ✨", "8", "hi", "?", "?"]\n');
});

// A torn plan (C195, torn.ts): a quadratic in time, which the solver
// searches for numerically, gives its roots on WebAssembly and C as the
// solver's search does: two, one where they touch (a dip, not a sign
// change), none.
test("a relation solved by searching for a number gives the solver's roots on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const fall = k.def("fall");
  k.define(fall, k.fn(["speed", "time"], (v, t) => k.call(B.add, k.call(B.mul, v, t), k.call(B.mul, k.lit(4.905), k.call(B.mul, t, t)))));
  const body = k.code.nodes[(k.code.nodes[fall] as { body: string }).body] as { params: string[] };
  const [sp, tm] = body.params;
  const times = k.def("times");
  k.define(times, k.fn(["h", "v"], (h, v) => k.call(S.all, k.thunk(() => k.solve(fall, { out: h, [sp]: v }, { [tm]: "t" }, ({ [tm]: y }) => y)))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...[[29.62, 5], [0, 0], [-100, 0], [1, -3], [1e4, 1]].map(([h, v]) => k.call(times, k.lit(h), k.lit(v))))));
  assert.equal(await throughLab(k), "[[2, -3.019367992], [0], [], [-0.239527661, 0.851148456], [45.050542366, -45.254415965]]\n");
});

// A family of answers (C195): angle = ±acos(x / 2) + 2πk, where only a
// first takes it: the solver's first answer (level 0, every k 0), and
// none where acos has none; and for some over a predicate, whether it
// has an answer.
test("a solve with a periodic family gives the solver's first answer on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const c = k.def("twice cos");
  k.define(c, k.fn(["a"], (a) => k.call(B.mul, k.lit(2), k.call(B.cos, a))));
  const a = firstParam(k, c);
  const angle = k.def("angle");
  k.define(angle, k.fn(["v"], (v) => k.call(S.first, k.thunk(() => k.solve(c, { out: v }, { [a]: "a" }, ({ [a]: y }) => k.call(B.mul, y, k.lit(10)))), k.thunk(() => k.lit(-1)))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...[1, 2, -2, 0, 3, -0.5].map((v) => k.call(angle, k.lit(v))))));
  assert.equal(await throughLab(k), "[10.471975512, 0, 31.415926536, 15.707963268, -1, 18.234765819]\n");
});

// physics, all of it: fall's tear, rotate's periodic ways under first, and
// for some y, angle: polar(…).
test("physics prints on WebAssembly and C what ters run prints", async () => {
  assert.match(await throughDir(join(import.meta.dirname, "../../ters/examples/physics")), /for some y, angle: polar\(3, y, 2, angle\) = no\n$/);
});

// relations: to polar, a definition that is one solve with a family of
// answers, read through first (its body written in place there).
test("relations prints on WebAssembly and C what ters run prints", async () => {
  assert.match(await throughDir(join(import.meta.dirname, "../../ters/examples/relations")), /to polar\(0, 2\), canonical = 2, 1\.570796327\n/);
});

// A relational solve with several answers (C195, backwards' magnitude):
// in a search, one of every answer, in the interpreter's order.
test("a relational solve with several answers gives each on WebAssembly and C as ters run does", async () => {
  const k = new Lang(LIBRARY.code);
  const mag = k.def("magnitude");
  k.define(mag, k.fn(["x"], (x) => k.if(k.call(S.less, x, k.lit(0)), k.call(B.neg, x), x)));
  const sizes = k.def("magnitudes to");
  k.define(sizes, k.fn(["s"], (s) => k.call(S.all, k.thunk(() => k.solve(mag, { out: s }, { [firstParam(k, mag)]: "x" }, ({ [firstParam(k, mag)]: y }) => y)))));
  // Text joined with neither side known: every cut.
  const cuts = k.def("cuts");
  k.define(cuts, k.fn(["t"], (t) => k.call(S.all, k.thunk(() => k.solve(S.concat, { out: t }, { 0: "a", 1: "b" }, ({ 0: a, 1: b }) => k.call(S.concat, a, k.call(S.concat, k.lit("|"), b)))))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(k.call(SHOW_ANY, k.listOf(...[5, 0, -2, 0.25].map((v) => k.call(sizes, k.lit(v))))), k.call(SHOW_ANY, k.listOf(...["abc", "", "çğ✨"].map((t) => k.call(cuts, k.lit(t))))))));
  assert.equal(await throughLab(k), `["[[-5, 5], [0], [], [-0.25, 0.25]]", "[[\\"|abc\\", \\"a|bc\\", \\"ab|c\\", \\"abc|\\"], [\\"|\\"], [\\"|çğ✨\\", \\"ç|ğ✨\\", \\"çğ|✨\\", \\"çğ✨|\\"]]"]\n`);
});

// Equations the interpreter solves together (C195, examples/conjugate's
// bands run backwards): a + b and a − b known, halved, written as the
// solver's plan for them, each unknown rounded as it rounds.
test("equations solved together give the solver's answer on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const n = (v: number) => k.lit(v);
  const halves = k.def("halves");
  k.define(halves, k.fn(["p"], (p) => k.match(p, [{ variant: PAIR_V, names: ["a", "b"], body: ([a, b]) =>
    k.call(PAIR_V, k.call(B.div, k.call(B.add, a, b), n(2)), k.call(B.div, k.call(B.sub, a, b), n(2))) }])));
  const h = firstParam(k, halves), back = k.def("back");
  k.define(back, k.fn(["s", "d"], (s, d) => k.call(S.first, k.thunk(() => k.solve(halves, { out: k.call(PAIR_V, s, d) }, { [h]: "p" }, ({ [h]: y }) => k.call(SHOW_ANY, y))), k.thunk(() => k.lit("none")))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(...[[3, 1], [2.5, 0.5], [0.1, 0.2], [1 / 3, -2 / 3], [1e300, 1e300], [7.3, -0]].map(([s, d]) => k.call(back, n(s), n(d))))));
  assert.equal(await throughLab(k), '["(4, 2)", "(3, 2)", "(0.3, -0.1)", "(-0.333333333, 1)", "(2e+300, 0)", "(7.3, 7.3)"]\n');
});

// backwards and conjugate (C195h): every answer of a relational search in
// relate.ts's own order, its streams written out (pauses at a fold, a
// recursive call and each level unfolded; mplus and bind as relate.ts).
test("backwards prints on WebAssembly and C what ters run prints", async () => {
  assert.match(await throughDir(join(import.meta.dirname, "../../ters/examples/backwards")), /square roots of each\(\[4, 9\]\) = /);
});
test("conjugate prints on WebAssembly and C what ters run prints", async () => {
  assert.match(await throughDir(join(import.meta.dirname, "../../ters/examples/conjugate")), /multiband\(\[4, 2, 5, 5, 1, 3\]\) = /);
});

// A list split three ways by a relation written for lists of anything:
// relate.ts takes the next split's turn at each pause (its mplus), so the
// answers interleave ([1] | [] | [2, 3] before [] | [1, 2, 3] | []); written
// depth first they wouldn't, and the relation is written at Ints, as used.
test("every three-way split of a list comes in relate.ts's interleaved order on WebAssembly and C", async () => {
  const k = new Lang(LIBRARY.code);
  const app = k.def("joined");
  k.define(app, k.fn(["xs", "ys"], (xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => ys },
    { variant: CONS, names: ["a", "rest"], body: ([a, rest]) => k.call(CONS, a, k.call(app, rest, ys)) },
  ])));
  const three = k.def("three joined");
  k.define(three, k.fn(["xs", "ys", "zs"], (xs, ys, zs) => k.call(app, xs, k.call(app, ys, zs))));
  const [x, y, z] = (k.code.nodes[(k.code.nodes[three] as { body: string }).body] as { params: string[] }).params;
  const ways = k.def("three ways to");
  k.define(ways, k.fn(["l"], (l) => k.call(S.all, k.thunk(() => k.solve(three, { out: l }, { [x]: "x", [y]: "y", [z]: "z" }, ({ [x]: a, [y]: b, [z]: c }) => k.listOf(a, b, c))))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.call(ways, k.listOf(k.lit(1), k.lit(2), k.lit(3)))));
  assert.equal(await throughLab(k), "[[[], [], [1, 2, 3]], [[], [1], [2, 3]], [[], [1, 2], [3]], [[1], [], [2, 3]], [[], [1, 2, 3], []], [[1], [2], [3]], [[1], [2, 3], []], [[1, 2], [], [3]], [[1, 2], [3], []], [[1, 2, 3], [], []]]\n");
});

// A long text read back (I221): every level of show numbers unfolded is a
// bind on the level below's pause, and each item's rest a bind on the
// rest below. Kept as goals on the pause (relate.ts's Later) and as
// pauses for the stack, 10,000 levels are forced in a loop; as closures
// round closures they overflowed the stack.
test("ten thousand numbers read back on WebAssembly and C as ters run reads them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "solved-")), src = join(import.meta.dirname, "../../ters/examples/backwards");
  const k = parseSaved<{ nodes: Record<string, { kind: string; value?: unknown }> }>(readFileSync(join(src, "code.json"), "utf8"));
  const numbers = Array.from({ length: 10_000 }, (_, i) => (i * 37) % 1000);
  for (const n of Object.values(k.nodes)) {
    if (n.kind === "lit" && n.value === "10 20 30") n.value = numbers.join(" ");
    // Its budget, raised to what a long text needs.
    if (n.kind === "lit" && n.value === 10000) n.value = 16_000_000;
  }
  writeFileSync(join(dir, "code.json"), JSON.stringify(k));
  for (const f of ["names.default.json", "comments.json", "examples.json"]) writeFileSync(join(dir, f), readFileSync(join(src, f)));
  const out = await throughDir(dir, dir);
  assert.ok(out.includes(`= [${numbers.join(" ")}]`), out.slice(0, 300));
});

// A hundred thousand (I222): a text's rest is a view on its bytes, a
// number tried on a long rest fails at its first space without copying
// it, and show numbers' text, built a piece at a time, grows into room
// it keeps. Copying the rest at each step, WebAssembly ran out of memory
// here, and C took a second, nine at three hundred thousand.
test("a hundred thousand numbers read back on WebAssembly and C", async () => {
  const dir = mkdtempSync(join(tmpdir(), "solved-")), src = join(import.meta.dirname, "../../ters/examples/backwards");
  const k = parseSaved<{ nodes: Record<string, { kind: string; value?: unknown }> }>(readFileSync(join(src, "code.json"), "utf8"));
  const numbers = Array.from({ length: 100_000 }, (_, i) => (i * 37) % 1000);
  for (const n of Object.values(k.nodes)) {
    if (n.kind === "lit" && n.value === "10 20 30") n.value = numbers.join(" ");
    if (n.kind === "lit" && n.value === 10000) n.value = 16_000_000;
  }
  writeFileSync(join(dir, "code.json"), JSON.stringify(k));
  for (const f of ["names.default.json", "comments.json", "examples.json"]) writeFileSync(join(dir, f), readFileSync(join(src, f)));
  const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", join(dir, "p.wasm")], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const of = join(dir, "out.txt"), fd = openSync(of, "w");
  const w = new WASI({ version: "preview1", args: ["p"], preopens: { ".": dir }, stdout: fd, stderr: fd, returnOnExit: true });
  w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(join(dir, "p.wasm"))), wasiImports(w)));
  closeSync(fd);
  const out = readFileSync(of, "utf8");
  assert.ok(out.includes(`= [${numbers.join(" ")}]`), out.slice(0, 300));
  if (!skip) {
    const built = spawnSync(process.execPath, [lab, "native", dir, "-o", join(dir, "p")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    assert.equal(spawnSync(join(dir, "p"), [], { encoding: "utf8", maxBuffer: 1 << 24 }).stdout, out, "ters native");
  }
});

// Pedal's bands (Haar's split, a list built by cons and matched two items
// at a time) run backwards through conjugate, on WebAssembly and C.
test("Haar's bands run backwards through conjugate give on WebAssembly and C what ters run gives", async () => {
  const k = new Lang(LIBRARY.code);
  const up = k.def("bands");
  k.define(up, k.fn(["xs"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["a", "rest"], body: ([a, rest]) => k.match(rest, [
      { variant: NIL, names: [], body: () => k.call(S.fail) },
      { variant: CONS, names: ["b", "more"], body: ([b, more]) => k.let("fast", k.call(B.sub, a, b), (fast) =>
        k.call(CONS, k.call(PAIR_V, k.call(B.add, b, k.call(B.div, fast, k.lit(2))), fast), k.call(up, more))) },
    ]) },
  ])));
  // Haar's split, the bands reversed there, and joined again.
  const conj = LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "conjugate")!, rev = lib("reverse");
  const turned = k.def("turned");
  k.define(turned, k.fn(["xs"], (xs) => k.call(S.first, k.thunk(() => k.call(k.call(conj, k.x(up), k.fn(["ys"], (ys) => k.call(rev, ys))), xs)), k.thunk(() => k.listOf()))));
  const main = k.def("main");
  k.define(main, k.call(SHOW_ANY, k.listOf(k.call(turned, k.listOf(...[4, 2, 5, 5, 1, 3].map((v) => k.lit(v)))), k.call(turned, k.listOf()))));
  assert.equal(await throughLab(k), "[[1, 3, 5, 5, 4, 2], []]\n");
});
