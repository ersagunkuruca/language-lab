// Arrays replaced in place where every array of their item type has one
// holder (owned-arrays.ts, C93 s4): one-holder.ts decides from the program,
// and the runtime still keeps versions where another view shares the
// buffer. Each program prints what the evaluator prints, in compiled
// JavaScript and as a WASI command (C56: WebAssembly writes the slot in
// place where no other view was made on the buffer).

import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WASI } from "node:wasi";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY, TREES } from "../../ters/src/lang/library.ts";
import { merge } from "../../ters/src/model.ts";
import { runProgram } from "../../ters/src/lang/run.ts";
import { ARRAY_OPS, INT_OPS, PAIR_V, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { preludeDef } from "../../ters/src/lang/arith.ts";
import type { Id } from "../../ters/src/model.ts";
import { lowerCore, printed, runCoreMain } from "../src/core-js.ts";
import { ownedArrays } from "../src/owned-arrays.ts";
import { arrayOf, copiesArray, itemsIn, pushBack, replaceIn, replaceOwned, restOf, sliceOf, type ArrayView } from "../../ters/src/lang/array-view.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitWasm } from "../src/wasm.ts";
import { wasiImports } from "../src/wasi-imports.ts";

// main prints what `body` makes of a = array of [1, 2, 3]; each way, and
// whether a replace was written in place.
function both(body: (k: Lang, a: Id, zeros: Id) => Id): { evaluator: string[]; compiled: string[]; wasm: string[]; owned: boolean } {
  const k = new Lang(LIBRARY.code);
  // A definition that is an array, not a function.
  const zeros = k.define(k.def("zeros"), k.call(ARRAY_OPS.of, k.listOf(k.int(0), k.int(0), k.int(0))));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.let("a", k.call(ARRAY_OPS.of, k.listOf(k.int(1), k.int(2), k.int(3))), (a) => k.call(S.print, k.call(SHOW_ANY, body(k, a, zeros))))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(code, info, main, [], { print: (s) => evaluator.push(s), names });
  const ir = lowerCore(code, info, names, [main]);
  runCoreMain(ir, "main", [], { print: (s) => compiled.push(s) });
  const lowered = lowerScalar(code, info, names, [main], { data: true });
  const ownedInWasm = ownedArrays(lowered, main) > 0;
  const io = mkdtempSync(join(tmpdir(), "owned-")), out = openSync(join(io, "out"), "w");
  const wasi = new WASI({ version: "preview1", args: ["main"], stdout: out, returnOnExit: true });
  wasi.start(new WebAssembly.Instance(new WebAssembly.Module(emitWasm(lowered, { wasi: true, main }).bytes), wasiImports(wasi)));
  closeSync(out);
  const owned = printed(ir).js.includes("array.replaceOwned");
  assert.equal(ownedInWasm, owned);
  return { evaluator, compiled, wasm: readFileSync(join(io, "out"), "utf8").split("\n").filter((l) => l), owned };
}
const at = (k: Lang, a: Id, i: number, v: number) => k.call(ARRAY_OPS.replaceAt, a, k.int(i), k.int(v));

test("an array changed and passed on is replaced in place", () => {
  const r = both((k, a) => at(k, at(k, a, 0, 10), 2, 30));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

test("an array read after it was changed keeps its versions", () => {
  const r = both((k, a) => k.let("b", at(k, a, 0, 10), (b) => k.call(PAIR_V, b, a)));
  assert.equal(r.owned, false);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

test("a rest taken before the change shares the buffer, so the change keeps a version", () => {
  const r = both((k, a) => k.let("r", k.call(ARRAY_OPS.rest, a), (rest) => k.let("b", at(k, a, 1, 20), (b) => k.call(PAIR_V, b, rest))));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

// A slice of all of it was the array itself, not marked as shared, so the
// change was written in the slice too (I3011).
test("a slice of the whole array taken before the change keeps its items", () => {
  const r = both((k, a) => k.let("s", k.call(ARRAY_OPS.slice, a, k.int(0), k.int(9)), (s) => k.let("b", at(k, a, 1, 20), (b) => k.call(PAIR_V, b, s))));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

// A definition that is an array, named twice and replaced each time:
// each naming a new array (G3f, the moths' `empty grid`), so in place,
// and the second not seeing the first's change.
test("an array a definition gives is a new one each time it is named", () => {
  const r = both((k, _a, zeros) => k.call(PAIR_V, at(k, zeros, 0, 1), at(k, zeros, 1, 2)));
  assert.equal(r.owned, true);
  assert.deepEqual(r.compiled, r.evaluator);
  assert.deepEqual(r.wasm, r.evaluator);
});

// An `array map` keeping its items' type, of an array nobody else holds,
// writes each answer into the slot it came from (C60, JavaScript only):
// printed, what the evaluator prints, and whether it was written so.
function mapped(body: (k: Lang, a: Id, map: (a: Id, by: (x: Id) => Id) => Id) => Id): { evaluator: string[]; compiled: string[]; inPlace: boolean } {
  const k = new Lang(merge(LIBRARY.code, TREES.code));
  const map = (a: Id, by: (x: Id) => Id) => k.call(preludeDef("array map")!, a, k.fn(["x"], (x) => by(x)));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.let("a", k.call(ARRAY_OPS.of, k.listOf(k.int(1), k.int(2), k.int(3))), (a) => k.call(S.print, k.call(SHOW_ANY, body(k, a, map))))));
  const code = merge(base(TREES.code), k.code), names = { ...baseNames(k.names), ...TREES.names }, info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const evaluator: string[] = [], compiled: string[] = [];
  runProgram(code, info, main, [], { print: (s) => evaluator.push(s), names });
  const ir = lowerCore(code, info, names, [main]);
  runCoreMain(ir, "main", [], { print: (s) => compiled.push(s) });
  return { evaluator, compiled, inPlace: printed(ir).js.includes("array.replaceOwned") };
}
const plus = (k: Lang, x: Id, n: number) => k.call(INT_OPS.add, x, k.int(n));

test("a map of an array nobody else holds writes into it", () => {
  const r = mapped((k, a, map) => map(map(a, (x) => plus(k, x, 1)), (x) => plus(k, x, 10)));
  assert.equal(r.inPlace, true);
  assert.deepEqual(r.compiled, r.evaluator);
});

test("a map of an array read after it makes a new one", () => {
  const r = mapped((k, a, map) => k.call(PAIR_V, map(a, (x) => plus(k, x, 1)), a));
  assert.equal(r.inPlace, false);
  assert.deepEqual(r.compiled, r.evaluator);
});

test("a map whose function reads the array it maps makes a new one", () => {
  // The last item, read for each: written first, were it in place.
  const last = (k: Lang, a: Id) => k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, a, k.int(2))), k.thunk(() => k.int(0)));
  const r = mapped((k, a, map) => map(a, (x) => k.call(INT_OPS.add, x, last(k, a))));
  assert.equal(r.inPlace, false);
  assert.deepEqual(r.compiled, r.evaluator);
});

// A map in place over an array another view shares (a rest of it): the
// first replace keeps a version, the map's next read of what it was given
// makes that the newest again, and the next replace copies the array out
// once (C278), so the reads that follow undo one change, not every one
// since: strings' inverse fft on a spectrum, n² before.
test("a map in place over a shared array copies it once, so its reads stay constant", () => {
  const n = 2000, a = arrayOf(Array.from({ length: n }, (_, i) => i));
  restOf(a);
  let made = a;
  for (let j = n - 1; j >= 0; j--) made = replaceOwned(made, j, (a.buf.items[a.start + j] as number) * 2);
  // What a's version undoes to be read: one change, or none.
  let behind = 0;
  for (let v = a.ver as { cur: unknown; next: unknown }; !v.cur; v = v.next as typeof v) behind++;
  assert.ok(behind <= 1, `${behind}`);
  assert.deepEqual(itemsIn(made), Array.from({ length: n }, (_, i) => 2 * i));
  assert.deepEqual(itemsIn(a), Array.from({ length: n }, (_, i) => i));
});

// An array changed while an older version is held keeps what changed for
// it, but no more notes than twice its items (I3020: kernels-nbody took
// the rest of its array once, and every step after left notes, 2.3 GB).
test("an older version held keeps a bounded number of changes", () => {
  const notes = (v: ArrayView) => { let k = 0; for (let t = v.ver; t.next; t = t.next) k++; return k; };
  for (const n of [1, 5, 16, 40]) for (const put of [replaceIn, replaceOwned]) {
    const first = arrayOf(Array.from({ length: n }, (_, i) => i)), rest = restOf(first);
    let now: ArrayView = first;
    for (let i = 0; i < 1000; i++) now = put(now, i % n, i);
    assert.ok(notes(first) <= Math.max(16, n) + 1, `${n}: ${notes(first)} notes`);
    assert.deepEqual(itemsIn(first), Array.from({ length: n }, (_, i) => i));
    assert.deepEqual(itemsIn(rest), Array.from({ length: n - 1 }, (_, i) => i + 1));
    assert.deepEqual(itemsIn(now), Array.from({ length: n }, (_, i) => 999 - ((999 - i) % n)));
  }
});

// A byte array stays one through the copy, unless the item put in it then
// isn't a byte.
test("bytes changed many times while shared take an item that isn't one", () => {
  for (let k = 0; k < 60; k++) for (const put of [replaceIn, replaceOwned]) {
    let now = copiesArray(20, 3);
    const rest = restOf(now), xs = new Array<unknown>(20).fill(3);
    for (let i = 0; i < k; i++) { now = put(now, i % 20, i); xs[i % 20] = i; }
    now = put(now, 4, 0.5); xs[4] = 0.5;
    assert.deepEqual(Array.from(itemsIn(now)), xs, `${k} changes`);
    assert.deepEqual(Array.from(itemsIn(rest)), new Array(19).fill(3));
  }
});

// Every version, rest, slice and push ever made, read at any time, holds
// what a plain copy of it holds. `owned` is written by replaceOwned, which
// nobody reads the older of again.
test("versions made, changed and read in any order hold their own items", () => {
  let seed = 7;
  const r = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % k; };
  for (let round = 0; round < 300; round++) {
    const n = 1 + r(30), bytes = round % 3 === 0;
    const all: { v: ArrayView; xs: unknown[] }[] = [], start = () => ({ v: bytes ? copiesArray(n + 16, 3) : arrayOf(new Array(n).fill(3)), xs: new Array<unknown>(bytes ? n + 16 : n).fill(3) });
    let owned = start();
    all.push(start());
    for (let i = 0; i < 400; i++) {
      const from = r(3) ? owned : all[r(all.length)], k = r(from.xs.length + 1), x = bytes && r(20) ? r(256) : r(1000) + 0.5, what = r(60);
      if (what < 30) { const v = replaceOwned(owned.v, k, x), xs = [...owned.xs]; if (k < xs.length) xs[k] = x; owned = { v, xs }; }
      else if (what < 54) { const at = r(all.length), { v, xs } = all[at], j = r(xs.length + 1), ys = [...xs]; if (j < ys.length) ys[j] = x; all[r(4) ? at : all.length] = { v: replaceIn(v, j, x), xs: ys }; }
      else if (what < 56) all.push({ v: restOf(from.v), xs: from.xs.slice(1) });
      else if (what < 58) { const c = r(from.xs.length + 1); all.push({ v: sliceOf(from.v, k, c), xs: from.xs.slice(k, k + c) }); }
      else if (what < 59) all.push({ v: pushBack(from.v, x), xs: [...from.xs, x] });
      const seen = all[r(all.length)];
      assert.deepEqual(Array.from(itemsIn(seen.v)), seen.xs, `round ${round}, step ${i}`);
    }
    for (const { v, xs } of [owned, ...all]) assert.deepEqual(Array.from(itemsIn(v)), xs, `round ${round}, at the end`);
  }
});
