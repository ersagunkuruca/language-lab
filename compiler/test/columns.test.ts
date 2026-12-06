// An array of records stored as columns (columns.ts, C60): drift's motes,
// stored by the chooser as an array, are moved as an array per field, and
// the program prints what the evaluator prints. Compiled JavaScript keeps
// arrays whose items leave whole as columns too (G3d), each item made from
// its columns where it leaves; swarm's and pedal's stay rows.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { represented } from "../../ters/cli/represented.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { equal, runProgram } from "../../ters/src/lang/run.ts";
import { lowerCore, printed, runCoreMain } from "../src/core-js.ts";
import { load } from "../src/program.ts";
import { kids, type SExpr } from "../src/scalar.ts";

function compiled(name: string) {
  const p = load(name);
  const main = p.code.defs.find((d) => p.pres.names[d] === "main")!;
  const r = represented({ title: name, code: p.code, own: p.own.defs, names: p.pres.names, info: p.info, reps: representationsIn(p.code, p.info, p.pres.names, p.own.defs), options: p.options }, main, true);
  return { p, main, r, ir: lowerCore(r.code, r.info, r.names, [main]) };
}

test("drift's motes are moved as columns, and it prints what the evaluator prints", () => {
  const { main, r, ir } = compiled("drift");
  const js = printed(ir).js;
  assert.match(js, /c0: new Float64Array/, "the motes are columns");
  // The step writes x and y and reads vx and vy: the other five fields
  // aren't touched in its loop.
  const step = ir.funcs.find((f) => f.name.startsWith("array map.fold.items·moved"))!;
  const cols = new Set<string>();
  const w = (e: SExpr) => { if (e.k === "rt" && /^array\.c(get|set|new|length)/.test(e.fn)) cols.add(e.fn.replace(/\.a\d+/, "")); kids(e).forEach(w); };
  w(step.body);
  assert.deepEqual([...cols].sort(), ["array.cget0", "array.cget1", "array.cget2", "array.cget3", "array.cset0_1"]);
  const out: string[] = [], evaluator: string[] = [];
  runCoreMain(ir, "main", ["300"], { print: (s) => out.push(s) });
  runProgram(r.code, r.info, main, ["300"], { print: (s) => evaluator.push(s), names: r.names });
  assert.deepEqual(out, evaluator);
});

test("an array whose items leave whole stays rows", () => {
  // swarm's motes go into a Map; pedal's pairs are read whole.
  for (const name of ["swarm", "pedal"]) {
    const { ir } = compiled(name);
    assert.doesNotMatch(printed(ir).js, /c0: new (Float64Array|Array)\(/, name);
  }
});

// On C (`ters native`, C60 c2a), a map of an array of one type writes
// into the array it was given, in place where nothing else counts it;
// since c2d the buffer keeps the motes as columns.
test("drift's map on C writes into the array it was given, and prints what ters run prints", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), ex = join(import.meta.dirname, "../../ters/examples/drift");
  const out = join(mkdtempSync(join(tmpdir(), "drift-c-")), "drift");
  const made = spawnSync(process.execPath, [ters, "native", ex, "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const c0 = readFileSync(`${out}.c`, "utf8");
  assert.match(c0, /lab_array_replaceAt_a\d+\(/);
  // c2d: its buffer holds the motes as columns, field 1 after every field 0.
  assert.match(c0, /->it \+ \(size_t\)\S+->cap \* 8\)\)/);
  const c = spawnSync(out, ["300"], { encoding: "utf8" }), run = spawnSync(process.execPath, [ters, "run", ex, "300"], { encoding: "utf8" });
  assert.equal(c.stdout, run.stdout);
});

// A page's cell holding columns (flock's sky holds its birds, G3d) is
// compared by them when written.
test("columns are equal when every column is", () => {
  const cols = (xs: number[], ys: string[]) => ({ n: xs.length, c0: Float64Array.from(xs), c1: ys }) as never;
  assert.ok(equal(cols([1, 2], ["a", "b"]), cols([1, 2], ["a", "b"])));
  assert.ok(!equal(cols([1, 2], ["a", "b"]), cols([1, 3], ["a", "b"])));
  assert.ok(!equal(cols([1, 2], ["a", "b"]), cols([1, 2], ["a", "c"])));
  assert.ok(!equal(cols([1], ["a"]), cols([1, 2], ["a", "b"])));
});

// The flock's neighbour, `first(birds item at j, else nobody)`, read only
// by its place and velocity: each part chosen on its own from the
// columns, so the loop over a cell's birds makes no bird (chosen-parts.ts).
test("the flock's loop over its neighbours reads their columns and makes no bird", () => {
  const { ir } = compiled("../../compiler/gaps/flock");
  const has = (e: SExpr, p: (e: SExpr) => boolean): boolean => p(e) || kids(e).some((k) => has(k, p));
  const loops = ir.funcs.filter((f) => f.name.startsWith("gathered"));
  assert.ok(loops.some((f) => has(f.body, (e) => e.k === "rt" && /^array\.cin\./.test(e.fn))), "the position checked in the loop");
  for (const f of loops) {
    assert.ok(!has(f.body, (e) => e.k === "make" && e.t.name === "Bird"), "no bird made");
    assert.ok(!has(f.body, (e) => e.k === "call" && ir.funcs[e.fn].name === "array item at"), "no call making one");
  }
});

// The hail's discs are an array of records, not columns: `relative along`
// reads two discs by number, each at several fields. Each disc's position
// is checked and the disc read once, not again for every field (C386).
test("an item of an array of records read at several fields is read once", () => {
  const { ir } = compiled("../../compiler/gaps/hail");
  const count = (e: SExpr, p: (e: SExpr) => boolean): number => (p(e) ? 1 : 0) + kids(e).reduce((n, k) => n + count(k, p), 0);
  const along = ir.funcs.filter((f) => f.name.startsWith("relative along") && count(f.body, (e) => e.k === "rt" && /^array\.get\./.test(e.fn)) > 0);
  assert.ok(along.length, "relative along reads the discs");
  for (const f of along) {
    assert.equal(count(f.body, (e) => e.k === "rt" && /^array\.get\./.test(e.fn)), 2, "one read for each disc");
    assert.equal(count(f.body, (e) => e.k === "rt" && /^array\.length\./.test(e.fn)), 2, "one check for each disc");
  }
});

// A copy of the columns to replace one item, in a function a loop calls
// at any depth, is the whole array again each time: swarm-pool's motes put
// in the pool's free slots, thousands a tick, took 92 s at 2,000 ticks of
// 50 a tick, 0.6 s as rows replaced with a version note.
test("a replace a loop reaches makes no copy of the columns", () => {
  const { ir } = compiled("swarm-pool");
  const copies = ir.funcs.filter((f) => { let c = false; const w = (e: SExpr) => { if (e.k === "rt" && /^array\.ccopy\./.test(e.fn)) c = true; kids(e).forEach(w); }; w(f.body); return c; });
  assert.deepEqual(copies.map((f) => f.name), []);
});
