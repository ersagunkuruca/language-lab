// The runtime of JavaScript printed from the core IR (C137c, core-js.ts
// prints it): what a printed program calls as R, apart from the printer,
// so a page or module carries only this (C149). A builtin's runtime
// function is named with the builtin's id where it has one (the printer
// reads scalar.ts's tables), so nothing here needs the compiler.

import { bordered } from "../../ters/src/lang/border.ts";
import { ARRAY_OPS, CELL_OPS, CONS, FALSE, LOCALE_V, NIL, NONE, SOME, TICKET_V, TRUE } from "../../ters/src/lang/std-ids.ts";
import { madeItem } from "../../ters/src/lang/over.ts";
import { ArrayView, arrayOf, arrayTaking, arrayOfItems, copiesArray, rangeArray, arrayView, pushFrontOwned, pushOwned, replaceOwned, emptyFor, sliceOf, itemsIn, pushBack } from "../../ters/src/lang/array-view.ts";
import { hashset$items, show as showFloat, table$empty, table$entries, table$has, table$keys, table$put, table$remove, table$size } from "../../ters/src/lang/std-run.ts";
import { directRead, directTable, pairPut, pairPutOwned, pairRead, pairRemove, pairRemoveOwned, pairTable, tableRead, tablePutOwned, tableRemoveOwned, type Table } from "../../ters/src/lang/table.ts";
import { hostLocale, hostZone } from "../../ters/src/lang/text.ts";
import { plainRequest, responseValue } from "../../ters/src/lang/network.ts";
import { fileInfoValue, LIST_SHAPE, LIST_SHAPE_BOOLS, META, cellOps, equal, finiteFloat, spendStep, unit, type Data, toList, type Value } from "../../ters/src/lang/run-values.ts";
import type { Runtime, World } from "../../ters/src/lang/run.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { answerByShapes, type HostOp } from "../../ters/src/lang/hosts.ts";
import { Cells, NoValue, Pending, pathValue } from "../../ters/src/lang/cells.ts";
import { worldTimers, type Timers } from "../../ters/src/lang/timers.ts";
import { NoAnswer } from "../../ters/src/lang/html.ts";
import { worldRandom } from "../../ters/src/lang/random.ts";
import * as I from "../../ters/src/lang/int.ts";
import { ItemsList, bytesValue, plainBytes } from "../../ters/src/lang/bytes.ts";
import { bakedAnswer } from "./bake-header.ts";
import * as T from "../../ters/src/lang/text.ts";
import type { Code, Id } from "../../ters/src/model.ts";
import { reasonOf, STOPS } from "./stops.ts";
import { neighboursFound } from "../../ters/library/near.ts";
import type { branchesFrom, branchWorker, madeOnGpu, pageBranches, pageGpu, pageWorker } from "./branches-rt.ts";

// A list the runtime makes whole, as one array read as a list (C384, as
// int range's since C383): no cell an item for the collector.
const wholeList = (xs: unknown[]): ItemsList => new ItemsList(xs, 0);

// The builtins a printed program calls, by id (C251b): what std-run.ts
// runs, given by the program's script, which imports only the ones it
// names (core-js.ts builtinsFor), or by all of them (std-impl.ts) where
// the compiler runs code itself or a prebuilt runtime carries them all.
type Builtin = (...xs: any[]) => any;
const BUILTINS: { one: Record<Id, Builtin>; many: Record<Id, (...xs: any[]) => any[]> } = { one: {}, many: {} };
export const useBuiltins = (one: Record<Id, Builtin>, many: Record<Id, (...xs: any[]) => any[]>) => { Object.assign(BUILTINS.one, one); Object.assign(BUILTINS.many, many); };

export class Unsupported extends Error {}
// `node` and `def`: where in the program it stopped (C143), when the
// printed program says; `defName`, the definition's name, which a run of
// main prints after the reason (C143b).
export class Stopped extends Error { node?: Id; def?: Id; defName?: string; constructor(why: string, at?: { node: Id; def: Id; name?: string }, name?: string) { super(why); if (at) { this.node = at.node; this.def = at.def; if (at.name) this.defName = at.name; } else if (name) this.defName = name; } }
export class Aborted { reason: unknown; esc: number; constructor(reason: unknown, esc: number) { this.reason = reason; this.esc = esc; } }
export const FAIL = { fail: true }, OUT = { out: true };
// A search's answers counted or gathered (C43): the search a closure of
// the rest, each answer told to go on.
// A call that fails before the search's first choice (`first(f(x), else
// …)` where f(x) has no answer) throws FAIL past every choice: no answers.
const searched = (search: unknown, k: (v: unknown) => unknown): void => { const c = search as { code: (...xs: unknown[]) => unknown }; try { c.code(c, k); } catch (e) { if (e !== FAIL) throw e; } };
const searchRun = (search: unknown, each: (v: unknown) => void): void => searched(search, (v: unknown) => { each(v); return FAIL; });
export const countEvery = (search: unknown): number => { let n = 0; searchRun(search, () => n++); return n; };
export const allEvery = (search: unknown): unknown[] => { const out: unknown[] = []; searchRun(search, (v) => out.push(v)); return out; };
export const firstOf = (search: unknown): unknown[] => { let out: unknown[] = []; searched(search, (v: unknown) => { out = [v]; return true; }); return out; };
// What runs side by side (core-branches.ts), given by a script that does
// (C251c): its runtime names, its world's operations, and the hand-over
// of its functions to workers.
export type Branches = {
  rt: (name: string) => ((...xs: unknown[]) => unknown) | undefined;
  world: (op: string) => ((...xs: unknown[]) => unknown) | undefined;
  branchesFrom: typeof branchesFrom; branchWorker: typeof branchWorker; pageBranches: typeof pageBranches; pageGpu: typeof pageGpu; pageWorker: typeof pageWorker; madeOnGpu: typeof madeOnGpu;
};
let BRANCHES: Branches | undefined;
export const useBranches = (b: Branches) => { BRANCHES = b; };
const branched = (): Branches => { if (!BRANCHES) throw new Unsupported("running side by side, which this page or module wasn't made with"); return BRANCHES; };
// A page's worker answering its maps (C61 c′), where the page has any.
export const branchWorkerOfPage = () => BRANCHES?.pageWorker();

// A bake's bytes as a DataView and where they start (G16b3b): kept by
// the value, so each word read is a load.
const BAKED_VIEWS = new WeakMap<object, { v: DataView; at: number }>();
function bakedWord(b: unknown, p: unknown, n: number, read: (v: DataView, i: number) => number): number {
  let s = BAKED_VIEWS.get(b as object);
  if (!s) {
    const l = (b as { fields: unknown[] }).fields[0];
    const u = l instanceof ItemsList && l.b instanceof Uint8Array ? { u: l.b, at: l.i } : { u: plainBytes(b), at: 0 };
    s = { v: new DataView(u.u.buffer, u.u.byteOffset, u.u.byteLength), at: u.at };
    BAKED_VIEWS.set(b as object, s);
  }
  const q = Number(p), i = s.at + q;
  if (!Number.isInteger(q)) return 0;
  if (i >= s.at && i + n <= s.v.byteLength) return read(s.v, i);
  // Partly outside: the bytes outside read as 0, as `byte at` gives them.
  for (let j = 0; j < n; j++) BAKED_EDGE.setUint8(j, i + j >= s.at && i + j < s.v.byteLength ? s.v.getUint8(i + j) : 0);
  return read(BAKED_EDGE, 0);
}
const BAKED_EDGE = new DataView(new ArrayBuffer(8));
const big = (x: I.Int) => BigInt(x);
// An array held as columns (columns.ts) given whole to a host, as rows
// (C348: the flock page's birds, drawn three times a frame): each item made
// by `row`, and the same rows again while its columns hold what they held,
// so the drawing sends a list it was given before only once.
type Columns = { n: number } & Record<string, ArrayLike<unknown>>;
const ROWS = new WeakMap<object, { n: number; cols: unknown[][]; v: unknown }>();
const rowsOf = (c: Columns, m: number, row: (c: Columns, k: number) => unknown): unknown => {
  const was = ROWS.get(c), n = c.n;
  if (was && was.n === n && was.cols.every((b, i) => { const a = c[`c${i}`]; for (let k = 0; k < n; k++) if (!Object.is(a[k], b[k])) return false; return true; })) return was.v;
  const items = new Array(n);
  for (let k = 0; k < n; k++) items[k] = row(c, k);
  const v = arrayOf(items);
  ROWS.set(c, { n, cols: Array.from({ length: m }, (_, i) => Array.prototype.slice.call(c[`c${i}`], 0, n)), v });
  return v;
};
// UTF-8 as a browser has it too (a page's script, C137c9).
let utf8: TextEncoder | undefined;
const UTF8 = { encode: (t: string) => (utf8 ??= new TextEncoder()).encode(t) };
// Text is indexed by UTF-8 bytes, as WebAssembly and C have it (scalar.ts).
// A parser asks for pieces of the same text again and again, so the last
// text's bytes are kept, and a text with no character past ASCII is its
// own bytes (calc: 40 to 2 times the hand-written one, C137d11).
let decoder: TextDecoder | undefined, lastText: string | undefined, lastBytes: Uint8Array | undefined, lastAscii = false;
const known = (t: string) => { if (t !== lastText) { lastText = t; lastAscii = !/[^\x00-\x7f]/.test(t); lastBytes = undefined; } };
const ascii = (t: string) => (known(t), lastAscii);
const utf8Of = (t: string) => (known(t), (lastBytes ??= UTF8.encode(t)));
// The items of number.range x, which as a list of 2^26 or more would be
// gigabytes of cons cells.
export const rangeCount = (x: number): number => {
  const n = x > 0 ? Math.floor(x) : 0;
  if (n >= 2 ** 26) throw new RangeError("out of memory");
  return n;
};
// An array of records as columns (columns.ts), two Float64 ones here.
type Cols = { n: number; c0: Float64Array; c1: Float64Array };
const OWN: Record<string, (...xs: never[]) => unknown> = {
  "int.equal": (a: I.Int, b: I.Int) => a === b,
  "int.less": (a: I.Int, b: I.Int) => a < b,
  "text.equal": (a: string, b: string) => a === b,
  "text.less": (a: string, b: string) => T.less(a, b),
  "text.quoted": (t: string) => JSON.stringify(t),
  // Rounded down, no answer thrown for infinity or NaN (C270).
  "int.wholePart": (x: number) => { if (!Number.isFinite(x)) throw FAIL; return I.floorOf(x); },
  // Small Ints as numbers, exactly (I375: larder's fractions went through
  // BigInt for every size, 3x): a remainder of two safe integers is exact,
  // and so is a difference that divides, and so the quotient; past them
  // BigInt as before. 0 by 0, the gcd of two zeros (I3039: it stopped here).
  "int.exact": (a: I.Int, b: I.Int) => (b === 0 ? 0 : typeof a === "number" && typeof b === "number" ? (a - (a % b)) / b + 0 : I.norm(big(a) / big(b))),
  // A remainder and a quotient, no list made for the one answer (I3010).
  "int.remainder": (a: I.Int, b: I.Int): I.Int => { if (b === 0) throw FAIL; return RUNTIME.remv(a, b); },
  "int.quotient": (a: I.Int, b: I.Int): I.Int => { if (b === 0) throw FAIL; return RUNTIME.quov(a, b); },
  "int.gcd": (a: I.Int, b: I.Int) => {
    if (typeof a === "number" && typeof b === "number") { let x = Math.abs(a), y = Math.abs(b); while (y) { const t = x % y; x = y; y = t; } return x; }
    let x = big(a) < 0n ? -big(a) : big(a), y = big(b) < 0n ? -big(b) : big(b);
    while (y) [x, y] = [y, x % y];
    return I.norm(x);
  },
  // run.ts's, which the evaluator has outside std.ts.
  // Each position where part starts, a list (find's answers, scalar.ts).
  "text.positions": (t: string, p: string) => wholeList(T.find(t, p).map((i) => (madeItem(Number(i)), i))),
  "number.range": (n: number) => wholeList(Array.from({ length: Math.max(0, n) }, (_, i) => (madeItem(i), i))),
  // A choice over number.range's items as one Float64 (range-choices.ts).
  "range.of": (x: number) => rangeCount(x) * 2 ** 26,
  "text.size": (t: string) => (ascii(t) ? t.length : utf8Of(t).length),
  "text.bytes": (t: string, a: number, b: number) => (ascii(t) ? t.slice(a, b) : (decoder ??= new TextDecoder()).decode(utf8Of(t).subarray(a, b))),
  // Where the character that ends at byte i (> 0) starts.
  // An item by its place, read in the buffer (C30 s2: an array's fold
  // reads each item so, where wrapping the place as a BigInt for std's
  // array.at was an eighth of chapters' run).
  // `item at` read in the buffer too, with no answer thrown, not a list
  // of answers made for each read (C93: machine's registers and memory).
  "array.at": (a: Parameters<typeof arrayView>[0], k: I.Int) => { const v = arrayView(a), i = Number(k); if (!(Number.isInteger(i) && i >= 0 && i < v.n)) throw FAIL; return v.buf.items[v.start + i]; },
  // The first item, read in place (C196: an array's match reads it once
  // an item), not a list of its answers.
  "array.first": (a: Parameters<typeof arrayView>[0]) => { const v = arrayView(a); if (v.n === 0) throw FAIL; return v.buf.items[v.start]; },
  // A character's code, not a list of its answers (mini reads its programs
  // with one a character).
  "text.code": (t: string) => { if (t.length === 1) return t.charCodeAt(0); const c = t.codePointAt(0); if (c === undefined || c <= 0xffff || t.length !== 2) throw FAIL; return c; },
  // An array of a written list, from its items (written-arrays.ts):
  // as `array of` makes it, a byte a slot where 16 or more are bytes.
  // `array of range(n)` of Ints with no list between (C228).
  "array.range": (n: I.Int) => rangeArray(Number(n)),
  "array.copies": (n: I.Int, x: unknown) => copiesArray(Number(n), x),
  "array.ofItems": (...xs: unknown[]) => (xs.length >= 16 ? arrayOfItems(wholeList(xs)) : arrayOf(xs)),
  // `array of(append(items of a, items of b))` (written-arrays.ts,
  // C324): the two arrays' items copied into one, made as `array of`
  // makes it.
  "array.concat": (a: Parameters<typeof arrayView>[0], b: Parameters<typeof arrayView>[0]) => {
    const x = arrayView(a), y = arrayView(b), xs = new Array<unknown>(x.n + y.n), A = x.buf.items, B = y.buf.items;
    for (let i = 0; i < x.n; i++) xs[i] = A[x.start + i];
    for (let i = 0; i < y.n; i++) xs[x.n + i] = B[y.start + i];
    return xs.length >= 16 ? arrayOfItems(new ItemsList(xs, 0) as never) : arrayOf(xs);
  },
  // contracted's one pair of axes at Float64 (core-js.ts stridedProducts,
  // C351a): result item i·nb + j the sum over count of xs from a starts[i]
  // and ys from b starts[j], a stride apart, added in order from 0 as the
  // definition adds it; 0 where a walk leaves its array. Two rows by four
  // columns at once, so each item read serves four sums.
  "array.stridedProducts": (x0: Parameters<typeof arrayView>[0], y0: Parameters<typeof arrayView>[0], a0: Parameters<typeof arrayView>[0], b0: Parameters<typeof arrayView>[0], sa0: I.Int, sb0: I.Int, n0: I.Int) => {
    const x = arrayView(x0), y = arrayView(y0), av = arrayView(a0), bv = arrayView(b0), X = x.buf.items as number[], Y = y.buf.items as number[];
    const xs = x.start, ys = y.start, sa = Number(sa0), sb = Number(sb0), count = Number(n0), na = av.n, nb = bv.n;
    const inX = (p: number) => count <= 0 || (p >= 0 && p < x.n && p + (count - 1) * sa >= 0 && p + (count - 1) * sa < x.n);
    const inY = (p: number) => count <= 0 || (p >= 0 && p < y.n && p + (count - 1) * sb >= 0 && p + (count - 1) * sb < y.n);
    const A = av.buf.items, B = bv.buf.items, as = new Array<number>(na), bs = new Array<number>(nb + 4).fill(0), aok = new Array<boolean>(na), bok = new Array<boolean>(nb + 4).fill(false);
    for (let i = 0; i < na; i++) { as[i] = Number(A[av.start + i]); aok[i] = inX(as[i]); }
    for (let j = 0; j < nb; j++) { bs[j] = Number(B[bv.start + j]); bok[j] = inY(bs[j]); }
    const out = new Array<number>(na * nb).fill(0);
    const one = (a: number, b: number) => { let s = 0; for (let k = 0; k < count; k++, a += sa, b += sb) s = s + X[xs + a] * Y[ys + b]; return s; };
    for (let i = 0; i < na; i += 2) {
      const two = i + 1 < na, ok0 = aok[i], ok1 = two && aok[i + 1], o0 = i * nb, o1 = o0 + nb;
      let j = 0;
      if (ok0 && ok1) for (; j + 4 <= nb && bok[j] && bok[j + 1] && bok[j + 2] && bok[j + 3]; j += 4) {
        let s00 = 0, s01 = 0, s02 = 0, s03 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0;
        let p = xs + as[i], q = xs + as[i + 1], c0 = ys + bs[j], c1 = ys + bs[j + 1], c2 = ys + bs[j + 2], c3 = ys + bs[j + 3];
        for (let k = 0; k < count; k++, p += sa, q += sa, c0 += sb, c1 += sb, c2 += sb, c3 += sb) {
          const u = X[p], v = X[q], e0 = Y[c0], e1 = Y[c1], e2 = Y[c2], e3 = Y[c3];
          s00 = s00 + u * e0; s01 = s01 + u * e1; s02 = s02 + u * e2; s03 = s03 + u * e3;
          s10 = s10 + v * e0; s11 = s11 + v * e1; s12 = s12 + v * e2; s13 = s13 + v * e3;
        }
        out[o0 + j] = s00; out[o0 + j + 1] = s01; out[o0 + j + 2] = s02; out[o0 + j + 3] = s03;
        out[o1 + j] = s10; out[o1 + j + 1] = s11; out[o1 + j + 2] = s12; out[o1 + j + 3] = s13;
      }
      for (; j < nb; j++) {
        out[o0 + j] = ok0 && bok[j] ? one(as[i], bs[j]) : 0;
        if (two) out[o1 + j] = ok1 && bok[j] ? one(as[i + 1], bs[j]) : 0;
      }
    }
    return arrayOf(out);
  },
  // The same at Dual over columns (C351b): c0 the values, c1 the slopes;
  // a product's slope by the product rule, its two terms added first, as
  // the numbers module's · does, then added to the sum's.
  "array.stridedProductsDual": (x: Cols, y: Cols, a0: Parameters<typeof arrayView>[0], b0: Parameters<typeof arrayView>[0], sa0: I.Int, sb0: I.Int, n0: I.Int) => {
    const av = arrayView(a0), bv = arrayView(b0), X = x.c0, DX = x.c1, Y = y.c0, DY = y.c1;
    const sa = Number(sa0), sb = Number(sb0), count = Number(n0), na = av.n, nb = bv.n;
    const inX = (p: number) => count <= 0 || (p >= 0 && p < x.n && p + (count - 1) * sa >= 0 && p + (count - 1) * sa < x.n);
    const inY = (p: number) => count <= 0 || (p >= 0 && p < y.n && p + (count - 1) * sb >= 0 && p + (count - 1) * sb < y.n);
    const A = av.buf.items, B = bv.buf.items, as = new Array<number>(na), bs = new Array<number>(nb + 4).fill(0), aok = new Array<boolean>(na), bok = new Array<boolean>(nb + 4).fill(false);
    for (let i = 0; i < na; i++) { as[i] = Number(A[av.start + i]); aok[i] = inX(as[i]); }
    for (let j = 0; j < nb; j++) { bs[j] = Number(B[bv.start + j]); bok[j] = inY(bs[j]); }
    const n = na * nb, o = new Float64Array(Math.max(8, n)), d = new Float64Array(Math.max(8, n));
    const one = (a: number, b: number, at: number) => {
      let s = 0, t = 0;
      for (let k = 0; k < count; k++, a += sa, b += sb) { const u = X[a], du = DX[a], v = Y[b], dv = DY[b]; s = s + u * v; t = t + (u * dv + du * v); }
      o[at] = s; d[at] = t;
    };
    for (let i = 0; i < na; i += 2) {
      const two = i + 1 < na, ok0 = aok[i], ok1 = two && aok[i + 1], o0 = i * nb, o1 = o0 + nb;
      let j = 0;
      if (ok0 && ok1) for (; j + 4 <= nb && bok[j] && bok[j + 1] && bok[j + 2] && bok[j + 3]; j += 4) {
        let s00 = 0, s01 = 0, s02 = 0, s03 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0;
        let t00 = 0, t01 = 0, t02 = 0, t03 = 0, t10 = 0, t11 = 0, t12 = 0, t13 = 0;
        let p = as[i], q = as[i + 1], c0 = bs[j], c1 = bs[j + 1], c2 = bs[j + 2], c3 = bs[j + 3];
        for (let k = 0; k < count; k++, p += sa, q += sa, c0 += sb, c1 += sb, c2 += sb, c3 += sb) {
          const u = X[p], du = DX[p], v = X[q], dv = DX[q];
          const e0 = Y[c0], f0 = DY[c0], e1 = Y[c1], f1 = DY[c1], e2 = Y[c2], f2 = DY[c2], e3 = Y[c3], f3 = DY[c3];
          s00 = s00 + u * e0; t00 = t00 + (u * f0 + du * e0); s01 = s01 + u * e1; t01 = t01 + (u * f1 + du * e1);
          s02 = s02 + u * e2; t02 = t02 + (u * f2 + du * e2); s03 = s03 + u * e3; t03 = t03 + (u * f3 + du * e3);
          s10 = s10 + v * e0; t10 = t10 + (v * f0 + dv * e0); s11 = s11 + v * e1; t11 = t11 + (v * f1 + dv * e1);
          s12 = s12 + v * e2; t12 = t12 + (v * f2 + dv * e2); s13 = s13 + v * e3; t13 = t13 + (v * f3 + dv * e3);
        }
        o[o0 + j] = s00; o[o0 + j + 1] = s01; o[o0 + j + 2] = s02; o[o0 + j + 3] = s03;
        d[o0 + j] = t00; d[o0 + j + 1] = t01; d[o0 + j + 2] = t02; d[o0 + j + 3] = t03;
        o[o1 + j] = s10; o[o1 + j + 1] = s11; o[o1 + j + 2] = s12; o[o1 + j + 3] = s13;
        d[o1 + j] = t10; d[o1 + j + 1] = t11; d[o1 + j + 2] = t12; d[o1 + j + 3] = t13;
      }
      for (; j < nb; j++) {
        if (ok0 && bok[j]) one(as[i], bs[j], o0 + j);
        if (two && ok1 && bok[j]) one(as[i + 1], bs[j], o1 + j);
      }
    }
    return { n, c0: o, c1: d };
  },
  "array.get": (a: Parameters<typeof arrayView>[0], k: number) => { const v = arrayView(a), i = Number(k); if (!(i >= 0 && i < v.n)) throw FAIL; return v.buf.items[v.start + i]; },
  // The array's items from place k on, a view of the same buffer (C30 s2b:
  // the rest an array's fold hands its arm, scalar.ts restAsView).
  "array.from": (a: Parameters<typeof arrayView>[0], k: number) => { const v = arrayView(a), i = Number(k); if (!(i >= 0 && i <= v.n)) throw FAIL; (v.ver as { shared?: true }).shared = true; return new ArrayView(v.ver, v.start + i, v.n - i); },
  "text.after": (t: string, i: number) => { if (ascii(t)) return i + 1; const b = utf8Of(t); do i++; while (i < b.length && (b[i] & 0xc0) === 0x80); return i; },
  "text.before": (t: string, i: number) => { if (ascii(t)) return i - 1; const b = utf8Of(t); do i--; while (i > 0 && (b[i] & 0xc0) === 0x80); return i; },
};
// A Table or Hash set (C63h, C63i) is the evaluator's (std.ts Table: a
// Map with Baker's versions), a record key given as the evaluator's
// record and taken back from its entries.
const TABLE = /^table\.(\w+)\.t(\d+)(?:\.e(\d+))?$/;
// What the runtime needs of the program's tables, as plain data a module
// can carry: whether each is a Hash set.
// `keys`: which of a map's entries lists are its keys alone.
// `direct`: an Int key's map none of whose kind is removed from, made a
// DirectMap (std.ts, C215).
// `pair`: a map whose keys are pairs of Ints and Texts, made a PairMap
// (table.ts), given each key as it is.
export interface TableSpec { set: boolean; keys?: boolean[]; direct?: true; pair?: true }
function tableFn(op: string, t: TableSpec, e?: number): (...xs: unknown[]) => unknown {
  const bool = (v: unknown) => (v as { tag: Id }).tag === TRUE;
  if (t.pair) switch (op) {
    case "empty": return pairTable;
    case "put": return (m, k, v) => pairPut(m as Table, k, v);
    case "remove": return (m, k) => pairRemove(m as Table, k);
    case "putOwned": return (m, k, v) => pairPutOwned(m as Table, k, v);
    case "removeOwned": return (m, k) => pairRemoveOwned(m as Table, k);
    case "has": return (m, k) => (m as Table).m.has(k);
    case "at": return (m, k) => { const v = pairRead(m as Table, k, FAIL); if (v === FAIL) throw FAIL; return v; };
    case "atv": return (m, k) => pairRead(m as Table, k, FAIL);
  }
  switch (op) {
    case "empty": return t.direct ? directTable : () => table$empty();
    case "put": return (m, k, v) => table$put(m as Table, k, v);
    case "remove": return (m, k) => table$remove(m as Table, k);
    // Where every table has one holder (owned-tables.ts): changed in place.
    case "putOwned": return (m, k, v) => tablePutOwned(m as Table, k, v);
    case "removeOwned": return (m, k) => tableRemoveOwned(m as Table, k);
    case "has": return (m, k) => bool(table$has(m as Table, k));
    case "size": return (m) => table$size(m as Table);
    case "at": return (m, k) => { const v = (t.direct ? directRead : tableRead)(m as Table, k, FAIL); if (v === FAIL) throw FAIL; return v; };
    // The same, no answer given back as FAIL, not thrown: printed where
    // the caller checks it (core-js.ts, C59).
    case "atv": return t.direct ? (m, k) => directRead(m as Table, k, FAIL) : (m, k) => tableRead(m as Table, k, FAIL);
    case "entries": return t.set ? (m) => hashset$items(m as Table) : t.keys?.[e ?? -1] ? (m) => table$keys(m as Table) : (m) => table$entries(m as Table);
  }
  return () => { throw new Unsupported(`table.${op}`); };
}
// Random under seeded (C106): random.ts's xoshiro128** seeded by
// SplitMix32, its four words in r, as WebAssembly's globals $r0 to $r3.
function randFns(r: Uint32Array): Record<string, (...xs: never[]) => unknown> {
  const rotl = (x: number, k: number) => (x << k) | (x >>> (32 - k));
  const mix = (z: number) => { let x = z; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0; };
  const word = () => {
    const [a, b] = [r[0], r[1]], out = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0, t = b << 9;
    r[2] ^= a; r[3] ^= b; r[1] ^= r[2]; r[0] ^= r[3]; r[2] ^= t; r[3] = rotl(r[3], 11);
    return out;
  };
  return {
    "rand.seed": (seed: number) => { let z = Math.floor(seed) >>> 0; for (let i = 0; i < 4; i++) { z = (z + 0x9e3779b9) >>> 0; r[i] = mix(z); } return 0; },
    "rand.next": () => ((word() >>> 5) * 67108864 + (word() >>> 6)) / 9007199254740992,
    "rand.s0": () => r[0], "rand.s1": () => r[1], "rand.s2": () => r[2], "rand.s3": () => r[3],
    "rand.unset": () => !(r[0] | r[1] | r[2] | r[3]),
    "rand.restore": (a: number, b: number, c: number, d: number) => { r.set([a, b, c, d]); return 0; },
  };
}
// `builtin`: the evaluator's builtin it is, and whether it gives a Bool,
// as the printer read them (core-js.ts builtinOf).
export type BuiltinOf = [Id, boolean];
type Cases = ((...xs: unknown[]) => unknown)[];
// One stack of the handlers open, of every effect (C185): a perform finds
// the nearest of its effect and takes it and every one inside it off
// while its case runs, as the evaluator's machine does, and the rest it
// gives a case puts them all back. `k`: where what the handler gives goes,
// changed by each rest a case runs (deep handlers). `ks`: the cases that
// are given where their answer goes, last (continuation passing).
// `abort`: a handler of Abort around a wait (core-js.ts `handle`), its
// case as a function.
// `box`: a handler called and returning keeps its value there.
type Frame = Cases & { e: string; k?: (v: unknown) => unknown; out?: (v: unknown) => unknown; rgDrive?: Generator[] | null; rgAt?: number; rgBelow?: Generator; rgGone?: boolean; box?: { v: unknown }; now?: Set<number>; ks?: Set<number>; seeded?: true; abort?: (x: unknown) => unknown };
const nearest = (s: Frame[], e: string) => { for (let i = s.length - 1; i >= 0; i--) if (s[i].e === e) return i; return -1; };
// A handler whose cases may take the rest (scalar.ts handleOps `later`,
// C137c24): the code it handles takes the rest of its run, and its value
// goes where the frame's `k` says. Called and returning (`out` unset):
// that k keeps it, and it is what the call gives; else `out` is where it
// goes (a handler inside a function that waits, C185), and the code's own
// answer is what the call gives.
function handleK(name: string, handlers: Frame[]): (...xs: unknown[]) => unknown {
  const [, e, at, finTag, how, cs] = name.split(":"), now = new Set((at ?? "").split(",").filter(Boolean).map(Number));
  const ks = new Set((cs ?? "").split(",").filter(Boolean).map(Number)), fk = finTag === "-" ? undefined : finTag;
  // Set up for one handling: its frame, and where the code's end goes.
  const begun = (cases: unknown[]) => {
    const out = name.endsWith(":out") ? cases.pop() as (v: unknown) => unknown : undefined;
    // A case for the normal finish (C180): run on the code's value with
    // this handler off, what it gives being what the handler gives
    // (given where that goes when it waits, `finK`).
    const fin = fk ? cases.pop() : undefined;
    // Called and returning: one box, which whatever ends last (the code,
    // or a case) leaves the handler's value in.
    const box = { v: undefined as unknown };
    const frame = Object.assign(cases as Cases, { e, now, ks, out, box: out ? undefined : box, k: out ?? ((v: unknown) => { box.v = v; return true; }) }) as Frame;
    const end = (x: unknown) => {
      if (x === FAIL) return out ? FAIL : frame.k!(x);
      const i = handlers.lastIndexOf(frame);
      handlers.splice(i, 1);
      try { return fk === "finK" ? RUNTIME.ap(fin as never, x, frame.k) : frame.k!(fin ? RUNTIME.ap(fin as never, x) : x); } finally { handlers.splice(i, 0, frame); }
    };
    // The same from a heap copy (I814): the rest after the code runs on
    // the heap too, so a loop of handlings (together's, whose rest is the
    // next round) doesn't grow JavaScript's stack.
    end.h = function* (x: unknown): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
      const aph = RUNTIME.aph as never;
      // Where it goes is outside the code (`out`): nothing runs inside it
      // after, so the frame comes off for good and that is a call in this
      // one's place (I815); a loop of handlings doesn't keep one a round.
      if (out) {
        const i = handlers.lastIndexOf(frame);
        if (i >= 0) handlers.length = i;
        if (x === FAIL) return FAIL;
        // The code's heap copies, done, come out too (I818).
        cutRegion(frame);
        return fk === "finK" ? new TailCall(aph, [fin, x, frame.k]) : new TailCall(aph, [frame.k!, fin ? RUNTIME.ap(fin as never, x) : x]);
      }
      if (x === FAIL) return yield [aph, [frame.k!, x]];
      const i = handlers.lastIndexOf(frame);
      handlers.splice(i, 1);
      try { return fk === "finK" ? yield [aph, [fin, x, frame.k]] : yield [aph, [frame.k!, fin ? RUNTIME.ap(fin as never, x) : x]]; } finally { handlers.splice(i, 0, frame); }
    };
    return { out, box, frame, end: end as typeof end & { h: typeof end.h } };
  };
  const handled = (body: unknown, ...cases: unknown[]) => {
    const { out, box, frame, end } = begun(cases);
    const n = handlers.length;
    handlers.push(frame);
    let r: unknown;
    try {
      if (how === "d") { const v = (body as () => unknown)(); r = end(v); } else r = (body as { code: (...xs: unknown[]) => unknown }).code(body, end);
    } finally { handlers.length = n; }
    return out ? r : box.v;
  };
  if (how === "d") return handled;
  return Object.assign(handled, {
    h: function* (body: unknown, ...cases: unknown[]): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
      const { out, box, frame, end } = begun(cases);
      const n = handlers.length;
      handlers.push(frame);
      // Its value going outside the code: the code's end, or a case's
      // value given there, takes the frame off (I815), so the code runs
      // in this one's place.
      if (out) { region(frame, DRIVING ? DRIVING.length - 1 : -1); return new TailCall(RUNTIME.aph as never, [body, end]); }
      try { yield [RUNTIME.aph as never, [body, end]]; } finally { handlers.length = n; }
      return box.v;
    },
  });
}
type OneFrame = { e: string; busy: boolean; c: unknown[] };
type OneStack = { ws: OneFrame[]; taken: number[]; captured: number };
function rtFn(name: string, builtin?: BuiltinOf, tables?: TableSpec[], rand?: Record<string, (...xs: never[]) => unknown>, cells?: Record<Id, (...xs: Value[]) => Value | undefined>, code?: Code, spend?: () => boolean, info?: Info, rt?: Runtime, handlers: Frame[] = [], hostOps?: HostOps): (...xs: unknown[]) => unknown {
  if (name.startsWith("host:")) return hostFn(name, cells);
  // A place in a cell, its field positions worked out by the compiler.
  if (name.startsWith("path:")) { const v = pathValue(name.slice(5) ? name.slice(5).split(",").map((i) => ({ field: Number(i) })) : []); return () => v; }
  const away = BRANCHES?.rt(name);
  if (away) return away;
  // neighbours (L280g) on a grid (ters/library/near.ts): its places, each
  // asked once in the items' order as the definition's map asks them, a
  // Float64 or a record of them; FAIL, for the definition as compiled,
  // where neither the grid nor the tree can take them or a budget counts the steps. Lists or
  // arrays, as the call's type is. The cells' side where the program's
  // choices hold it, or a k-d tree.
  if (name === "neighbours.grid") return (xs, place, reach, fuel, array, arrays, side) => {
    if (typeof reach !== "number" || (fuel !== Infinity && fuel !== undefined)) throw FAIL;
    const ps: number[][] = [];
    const take = (x: unknown) => {
      const at = (place as (x: unknown) => unknown)(x);
      const parts = typeof at === "number" ? [at] : (at as { fields?: unknown })?.fields;
      if (!Array.isArray(parts) || !parts.every((v) => typeof v === "number")) throw FAIL;
      ps.push(parts);
    };
    if (xs instanceof ArrayView) for (let i = 0; i < xs.n; i++) take(xs.buf.items[xs.start + i]);
    else for (let c = xs as { tag: unknown; fields: unknown[]; f0?: unknown; f1?: unknown }; c.tag !== NIL; c = (c.f1 ?? c.fields[1]) as typeof c) {
      if (c.tag !== CONS) throw FAIL;
      take(c.f0 ?? c.fields[0]);
    }
    const lists = neighboursFound(ps, reach, typeof side === "number" || side === "k-d tree" ? side : undefined);
    if (!lists) throw FAIL;
    // Each list is neighboursFound's own, made for this call: taken as it is.
    const inner = lists.map((l) => (arrays ? arrayTaking(l) : toList(l)));
    return array ? arrayTaking(inner) : toList(inner as Value[]);
  };
  // A first's answer on a page's workers, or FAIL for the default (C61 c′5).
  if (name === "first.one") return (v: unknown) => { if (v === FAIL) throw FAIL; return v; };
  // A replace where every array of its type has one holder (C93 s4,
  // core-js.ts lowerCore): written in place.
  if (name.startsWith("array.replaceOwned.")) return replaceOwned as (...xs: unknown[]) => unknown;
  // A push to the front of a view nobody else holds (owned-pushes.ts, C196).
  if (name.startsWith("array.pushFrontOwned.")) return pushFrontOwned as (...xs: unknown[]) => unknown;
  // A push to the back of a view nobody else holds (holders.ts, C327f).
  if (name.startsWith("array.pushOwned.")) return pushOwned as (...xs: unknown[]) => unknown;
  // A program's own effect whose cases answer in place (scalar.ts
  // handleOps, C137): a handler pushes its cases while the code it handles
  // runs, and a perform calls the nearest one's, with it popped while the
  // case runs, as the evaluator's machine finds the nearest handler.
  // Prior art: dynamically bound handlers for tail-resumptive operations
  // (Koka's evidence vectors; Xie and Leijen, ICFP 2021).
  if (name.startsWith("handleOps:")) {
    const e = name.split(":")[1];
    // A case for the normal finish (C180) runs on the value once the
    // handler is off.
    const finished = name.endsWith(":fin");
    return (body, ...cases) => {
      const fin = finished ? cases.pop() : undefined;
      const n = handlers.length;
      handlers.push(Object.assign(cases as Cases, { e }));
      let v: unknown;
      try { v = (body as () => unknown)(); } finally { handlers.length = n; }
      return fin && v !== FAIL ? RUNTIME.ap(fin as never, v) : v;
    };
  }
  // WebAssembly's handler stack (wasm.ts STACK), for compiled JavaScript
  // (effects step 4c1): the scheduler lowered
  // for WebAssembly (scalar.ts `branching`, `simulating`) runs on these,
  // each as wasm.ts's does. A frame is an effect and its cases; one whose
  // case is running is busy, and those taken are kept, last on top; past
  // them, the depth of the handler that kept the code's rest (CAPTURED).
  if (name.startsWith("one.")) {
    const one = ((handlers as { one?: OneStack }).one ??= { ws: [], taken: [], captured: 0 });
    const [kind, e, opS] = name.slice(4).split(":"), op = Number(opS ?? 0), ws = one.ws;
    const free = () => { for (let k = ws.length; k-- > 0;) if (ws[k].e === e && !ws[k].busy) return k; return -1; };
    const any = () => { for (let k = ws.length; k-- > 0;) if (ws[k].e === e) return k; throw new Error(`no handler of ${e}`); };
    const must = (k: number) => { if (k < 0) throw new Error(`no handler of ${e}`); return k; };
    const take = () => { const k = must(free()); ws[k].busy = true; one.taken.push(k); return k; };
    const give = () => { const k = one.taken.pop(); if (k === undefined) throw new Error(`no frame of ${e} taken`); ws[k].busy = false; return 0; };
    const from = (d: number) => ws.slice(d).map((f) => ({ ...f }));
    const on = (a: OneFrame[]) => { for (const f of a) ws.push({ ...f }); return 0; };
    const above = (d: number) => { for (let k = ws.length; k-- > d;) if (ws[k].e === e && !ws[k].busy) return k; return -1; };
    const topMine = () => ws.length > 0 && ws[ws.length - 1].e === e && !ws[ws.length - 1].busy;
    switch (kind) {
      case "hpush": return (...cases) => { ws.push({ e, busy: false, c: cases }); return 0; };
      case "hpop": return () => { ws.length--; return 0; };
      case "handler": return () => ws[any()].c[op];
      case "hnear": return () => ws[must(free())].c[op];
      case "hhas": return () => free() >= 0;
      case "htake": return () => ws[take()].c[op];
      case "hrest": return () => { take(); return 0; };
      case "hgive": return give;
      case "hdepth": return () => ws.length;
      case "hcut": return (d) => { ws.length = d as number; return 0; };
      case "hdown": return (d) => { if ((d as number) < ws.length) ws.length = d as number; return 0; };
      case "hlift": return () => { if (topMine()) { const a = from(ws.length - 1); ws.length--; return a; } take(); return null; };
      case "hland": return (a) => (a === null ? give() : on(a as OneFrame[]));
      case "hdrop": return () => { if (topMine()) ws.length--; return 0; };
      case "hoff": return () => { const k = any(); const a = from(k); ws.length = k; return a; };
      case "hfrom": return (d) => from(d as number);
      case "hon": return (a) => on(a as OneFrame[]);
      case "hat": return (d) => above(d as number) >= 0;
      case "hcatch": return (d) => { const k = must(above(d as number)); const c = ws[k].c[0]; ws.length = k; return c; };
      case "hcaught": return () => one.captured !== 0;
      // How many times a page's wait has gone on (I850): code running
      // when a count was read has been left if it moved.
      case "resumes": return () => resumes;
      case "hcatches": return (v) => { one.captured = (v as number) + 1; return 0; };
      case "hclear": return (d) => { if (one.captured !== 0 && one.captured - 1 >= (d as number)) one.captured = 0; return 0; };
      // An await of a moment outside any together or race: the program
      // sleeps till then (wasm-rt.ts `fpark`).
      case "fpark": return (at) => { const now = (rt?.world?.now ?? Date.now)(), ms = (at as number) - now; if (ms > 0) rt?.world?.wait?.(ms); return 0; };
    }
  }
  // The same frames pushed and popped around code with several answers
  // (I486, scalar.ts handleOps `stacked`): while the rest of the search
  // runs outside the handler, its frame and those above are off, and put
  // back once the rest ends.
  if (name.startsWith("hpush:")) { const e = name.slice(6); return (...cases) => { handlers.push(Object.assign(cases as Cases, { e })); return true; }; }
  if (name.startsWith("hpop:")) { const e = name.slice(5); return () => { const i = nearest(handlers, e); if (i >= 0) handlers.splice(i, 1); return true; }; }
  const restOff = ((handlers as { off?: Frame[][] }).off ??= []);
  if (name.startsWith("hrest:")) { const e = name.slice(6); return () => { restOff.push(handlers.splice(nearest(handlers, e))); return true; }; }
  if (name.startsWith("hgive:")) return () => { handlers.push(...(restOff.pop() ?? [])); return true; };
  // A program's own effect answered later (C137c24): handleK above.
  // Prior art: CPS for effect handlers (Hillerström and Lindley), here
  // only for the performers of such an effect (selective, as Koka and
  // Effekt).
  if (name.startsWith("handleK:")) return handleK(name, handlers);
  // A handler of Abort around several answers or a wait (C182): whether
  // the rest outside it is running.
  if (name === "rest.in") return (f) => { (f as { inRest: boolean }).inRest = true; return true; };
  // The rest after a handler of Abort around one answer (a wait), which
  // never comes back into its code (I818): the code's heap copies under
  // it come out, and the frame off.
  if (name === "rest.last") return (f) => { (f as Cut).inRest = true; cutOut(f as Cut, handlers); return true; };
  if (name === "rest.out") return (f) => { (f as { inRest: boolean }).inRest = false; return true; };
  // A seeded generator (C183) is the nearest handler of Random while its
  // body runs: a draw then isn't a handler's of the program's.
  if (name.startsWith("seeded.in:")) { const e = name.slice(10); return () => { handlers.push(Object.assign([], { e, seeded: true as const })); return true; }; }
  if (name.startsWith("seeded.out:")) { const e = name.slice(11); return () => { const i = nearest(handlers, e); if (i >= 0) handlers.splice(i, 1); return true; }; }
  if (name.startsWith("handled:")) { const e = name.slice(8); return () => { const i = nearest(handlers, e); return i >= 0 && !handlers[i].seeded; }; }
  if (name.startsWith("perform:")) {
    const [, e, op, bool] = name.split(":");
    // The program's own operation nothing in it handles: its host's
    // answer (hosts/js.js, FOREIGN.md), checked at the border as the
    // evaluator checks it, a wrong one being the program's Abort (C137d5).
    const host = hostOps?.[`${e}:${op}`];
    return (...xs) => {
      const i = nearest(handlers, e);
      if (i < 0 && host) {
        let v: unknown;
        try { v = answerByShapes(host, rt?.hosts ?? {}, host.op, xs.map(inn) as Value[]); } catch (err) { throw new Aborted((err as Error).message, 0); }
        return bool ? (v as Data).tag === TRUE : v;
      }
      if (i < 0) throw new Error(`nothing handles ${code?.nodes[e] ? e : "the operation"}`);
      const off = handlers.splice(i);
      try { return off[0][Number(op)](...xs); } finally { handlers.push(...off); }
    };
  }
  if (/^(derive|solve|solveOne|solveAll):|^(exists|leftOpen|nearest)$/.test(name)) {
    // The evaluator's solver (core-solve.ts), which a printed program
    // takes in only when it solves: it carries the library.
    if (!SOLVER) return () => { throw new Unsupported(`${name} without core-solve.ts`); };
    if (name.startsWith("derive:")) return SOLVER.derive(name.slice(7), code, info, rt);
    if (name.startsWith("solve:")) return SOLVER.solve(name.slice(6), code, false, spend);
    if (name.startsWith("solveAll:")) return SOLVER.solve(name.slice(9), code, true, spend);
    // One answer or none (C184): the first of them, or no answer here.
    if (name.startsWith("solveOne:")) { const all = SOLVER.solve(name.slice(9), code, true, spend); return (...xs) => { const l = all(...xs) as Data; if (l.tag === NIL) throw FAIL; return l.fields[0]; }; }
    if (name === "leftOpen") return (f) => { if (!code) throw new Unsupported("left open without the program"); return SOLVER!.leftOpen(code, f); };
    if (name === "nearest") return (f, to) => { if (!code) throw new Unsupported("nearest without the program"); const v = SOLVER!.nearest(code, f, to); if (v === null) throw FAIL; return v; };
    return (f) => { if (!code) throw new Unsupported("for some without the program"); return SOLVER!.exists(code, f); };
  }
  // A Bool and a Float32 the solver answers, as compiled code holds them
  // (a Float32 is its number, C373); a Float32 given to it, as its record.
  if (name.startsWith("pick:")) {
    const [, j, how] = name.split(":");
    if (how === "f32") return (xs) => { const v = (xs as Value[])[Number(j)] as unknown; return typeof v === "number" ? v : (v as Data).fields[0]; };
    // Data holding a Bool (I443): turned along its type's paths.
    if (how === "deep") { const sh = shapesOf(name.split(":")[3])[0]; return (xs) => turnedBy((xs as Value[])[Number(j)], toBoolean, sh); }
    return (xs) => { const v = (xs as Value[])[Number(j)]; return how ? (v as unknown) === true || (v as { tag?: Id }).tag === TRUE : v; };
  }
  if (name.startsWith("boolbox:")) { const sh = shapesOf(name.slice(8))[0]; return (x) => turnedBy(x, inn, sh); }
  if (name.startsWith("f32box:")) { const tag = name.slice(7); return (x) => (typeof x === "number" ? { tag, fields: [x] } : x); }
  const tm = TABLE.exec(name);
  if (tm && tables) return tableFn(tm[1], tables[Number(tm[2])], tm[3] === undefined ? undefined : Number(tm[3]));
  if (rand?.[name]) return rand[name] as (...xs: unknown[]) => unknown;
  const base = name.replace(/\.a\d+$/, "");
  if (OWN[base]) return OWN[base] as (...xs: unknown[]) => unknown;
  const id = builtin?.[0];
  const one = id ? BUILTINS.one[id] : undefined, many = id ? BUILTINS.many[id] : undefined;
  if (!one && !many) return () => { throw new Unsupported(name); };
  const out = builtin![1] ? (v: unknown) => (typeof v === "object" && v !== null && "tag" in v ? (v as { tag: Id }).tag === TRUE : v) : (v: unknown) => v;
  // array.get's place is an i32; array.at's an Int.
  const conv = base === "array.get" ? (xs: unknown[]) => [xs[0], I.norm(BigInt(xs[1] as number))] : (xs: unknown[]) => xs;
  // A builtin whose values cross as they are is bound as itself (C170b):
  // no wrapper spreading its arguments on every call.
  if (one && !builtin![1] && base !== "array.get") return one as (...xs: unknown[]) => unknown;
  if (one) return (...xs) => out(one(...conv(xs)));
  return (...xs) => { const r = many!(...conv(xs)); if (!r.length) throw FAIL; return out(r[0]); };
}

// A builtin the core IR has no lowering for (C137c7, scalar.ts host):
// the evaluator's own, by its id, a Bool given turned to the evaluator's
// and one given back (`:bool`) turned back; no answer is FAIL.
function hostFn(name: string, cells?: Record<Id, (...xs: Value[]) => Value | undefined>): (...xs: unknown[]) => unknown {
  const [, id, how, shapes] = name.split(":");
  // Data holding a Bool turned only along the paths its type has one on
  // (C347: flock-frame-page's sky, 2,000 birds and no Bool among them, was
  // walked whole on every read and write of its cell, 5 of 15 ms a frame).
  const sh = how === "deep" && shapes ? boolShapesOf(shapes) : undefined;
  const out = how === "bool" ? (v: unknown) => v === true || (v as { tag?: Id }).tag === TRUE
    : how === "deep" ? (sh ? (v: unknown) => turnedBy(v, toBoolean, sh[sh.length - 1]) : (v: unknown) => turned(v, toBoolean)) : (v: unknown) => v;
  const into = how === "deep" ? (sh ? (x: unknown, i: number) => turnedBy(x, inn, sh[i] ?? null) : (x: unknown) => turned(x, inn)) : inn;
  // each and each of over data holding a Bool take their list as it is:
  // a view (each of a row's item's steps), whose identity each of finds
  // its list by, or compiled data, whose Bools the rows read as booleans.
  const rows = how === "deep" ? cells?.[`${id}:deep`] : undefined;
  if (rows) return (...xs) => { const v = rows(...(xs as Value[])); if (v === undefined) throw FAIL; return v; };
  const cell = cells?.[id];
  if (cell) return (...xs) => { const v = cell(...(xs.map((x, i) => into(x, i)) as Value[])); if (v === undefined) throw FAIL; return out(v); };
  const one = BUILTINS.one[id], many = BUILTINS.many[id];
  if (one) return (...xs) => out(one(...xs.map(inn)));
  if (many) return (...xs) => { const r = many(...xs.map(inn)); if (!r.length) throw FAIL; return out(r[0]); };
  return () => { throw new Unsupported(name); };
}
// scalar.ts boolShapes read back: a shape for each input, then the answer.
type BoolShape = null | "b" | { a: BoolShape } | { t: Record<Id, BoolShape[]> };
// A compiled Bool (true or false, or 1 or 0) as the evaluator's.
const asBool = (x: unknown) => (typeof x === "object" && x !== null ? x : { tag: x ? TRUE : FALSE, fields: [] });
// Read once for each text: a closure is made per call.
const shapesRead = new Map<string, BoolShape[]>();
const shapesOf = (text: string): BoolShape[] => { let sh = shapesRead.get(text); if (!sh) shapesRead.set(text, sh = boolShapesOf(text)); return sh; };
export function boolShapesOf(text: string): BoolShape[] {
  const { n, r } = JSON.parse(decodeURIComponent(text)) as { n: ("b" | { a: number } | { t: Record<Id, number[]> })[]; r: number[] };
  const nodes: BoolShape[] = n.map((x) => (x === "b" ? "b" : "a" in x ? { a: null } : { t: {} }));
  const at = (i: number) => (i < 0 ? null : nodes[i]);
  n.forEach((x, i) => {
    const y = nodes[i];
    if (x === "b" || y === "b" || y === null) return;
    if ("a" in x) (y as { a: BoolShape }).a = at(x.a);
    else for (const [v, fs] of Object.entries(x.t)) (y as { t: Record<Id, BoolShape[]> }).t[v] = fs.map(at);
  });
  return r.map(at);
}
// turned, along a shape's paths only: what holds no Bool is given as it is.
export function turnedBy(v: unknown, f: (x: unknown) => unknown, s: BoolShape): unknown {
  if (s === null) return v;
  if (s === "b") return f(v);
  if ("a" in s) {
    if (!(v instanceof ArrayView)) return v;
    const items = v.buf.items, out: unknown[] = [];
    let changed = false;
    for (let i = 0; i < v.n; i++) { const x = items[v.start + i], y = turnedBy(x, f, s.a); out.push(y); changed ||= y !== x; }
    return changed ? arrayOf(out) : v;
  }
  type D = { tag: Id; fields: unknown[] };
  const data = (x: unknown): x is D => typeof x === "object" && x !== null && "tag" in x && Array.isArray((x as D).fields);
  if (!data(v)) return v;
  const one = (x: D): D | null => {
    const fs = s.t[x.tag];
    if (!fs) return null;
    const was = x.fields, out = was.map((y, i) => (fs[i] ? turnedBy(y, f, fs[i]) : y));
    return out.every((y, i) => y === was[i]) ? null : { tag: x.tag, fields: out };
  };
  // A list (its rest of the same shape) along its tail in a loop, as a
  // list may be long; the cells before the last one changed are copied.
  if (v.tag === CONS && v.fields.length === 2 && s.t[CONS]?.[1] === s) {
    const cells: D[] = [];
    let at: unknown = v;
    while (data(at) && at.tag === CONS && at.fields.length === 2) { cells.push(at); at = at.fields[1]; }
    const end = data(at) ? (one(at) ?? at) : at;
    let rest: unknown = end, changed = end !== at;
    for (let i = cells.length - 1; i >= 0; i--) {
      const c = cells[i], item = s.t[CONS][0] ? turnedBy(c.fields[0], f, s.t[CONS][0]) : c.fields[0];
      if (!changed && item === c.fields[0]) { rest = c; continue; }
      changed = true;
      rest = { tag: CONS, fields: [item, rest] };
    }
    return rest;
  }
  return one(v) ?? v;
}
// What core-solve.ts gives, once it is imported.
export type Solver = {
  derive: (id: Id, code?: Code, info?: Info, rt?: Runtime) => (...xs: unknown[]) => unknown;
  solve: (id: Id, code?: Code, all?: boolean, spend?: () => boolean) => (...xs: unknown[]) => unknown;
  exists: (code: Code, f: unknown) => unknown;
  // Each answer in a list of one, as a solve's binds are (pick:0).
  leftOpen: (code: Code, f: unknown) => unknown;
  nearest: (code: Code, f: unknown, to: unknown) => unknown;
};
let SOLVER: Solver | undefined;
export const useSolver = (s: Solver) => { SOLVER = s; };
export const inn = (x: unknown) => (typeof x === "boolean" ? { tag: x ? TRUE : FALSE, fields: [] } : x);
const toBoolean = (x: unknown) => ((x as { tag?: Id } | null)?.tag === TRUE ? true : (x as { tag?: Id } | null)?.tag === FALSE ? false : x);
// Each Bool inside data turned by `f` (to the evaluator's case, or back to
// a boolean): the data copied as its tag and fields, which the printed
// code reads as it reads its own (core-js.ts). Along a list's tail in a
// loop, as a list may be long; what isn't data (a number, a cell) as it
// is. An array stays a view, its items turned: copied as its tag and
// fields it was a plain value every read of it copied again
// (flock-frame-page's birds, read from the sky's cell each tick: met's
// loop O(n²)).
export function turned(v: unknown, f: (x: unknown) => unknown): unknown {
  type D = { tag: Id; fields: unknown[] };
  if (v instanceof ArrayView) {
    const items = v.buf.items, out: unknown[] = [];
    let changed = false;
    for (let i = 0; i < v.n; i++) { const x = items[v.start + i], y = turned(x, f); out.push(y); changed ||= y !== x; }
    return changed ? arrayOf(out) : v;
  }
  const data = (x: unknown): x is D => typeof x === "object" && x !== null && "tag" in x && Array.isArray((x as D).fields);
  const b = f(v);
  if (b !== v || !data(v)) return b;
  // Data that isn't a list's cell, where nothing inside turns, as it is
  // (a bird of the flock holds no Bool: copied, the GPU's packing read
  // it the slow way).
  if (!(v.tag === CONS && v.fields.length === 2)) {
    const fs = v.fields, out = fs.map((x) => turned(x, f));
    return out.every((x, i) => x === fs[i]) ? v : { tag: v.tag, fields: out };
  }
  let first: D | undefined, last: D | undefined, at: D = v;
  for (;;) {
    const cons = at.tag === CONS && at.fields.length === 2;
    const copy: D = { tag: at.tag, fields: cons ? [turned(at.fields[0], f), undefined] : at.fields.map((x) => turned(x, f)) };
    if (last) last.fields[1] = copy; else first = copy;
    if (!cons) return first;
    last = copy;
    const next = at.fields[1];
    if (!data(next)) { last.fields[1] = next; return first; }
    at = next;
  }
}
// A List made as it is read (`solveAll`): a periodic solution (an angle)
// has no end, and `one of` it stops at the first that the rest of the
// search takes, as the evaluator's does.
class LazyCell {
  private cell?: { tag: Id; fields: unknown[] };
  private it: Iterator<unknown>;
  constructor(it: Iterator<unknown>) { this.it = it; }
  private get forced() { if (!this.cell) { const r = this.it.next(); this.cell = r.done ? { tag: NIL, fields: [] } : { tag: CONS, fields: [r.value, new LazyCell(this.it)] }; } return this.cell; }
  get tag() { return this.forced.tag; }
  get fields() { return this.forced.fields; }
}
export const lazyList = (it: Iterator<unknown>): unknown => new LazyCell(it);
// A solve whose plan the compiler wrote out (C167a, core-solve.ts
// solverPlan): `make`, given what plans call (plan-rt.js, which a printed
// program takes in only when it has one: usePlans), gives each answer's
// binds. Every answer as a List (`all`), or the first; `none` says the
// solve gave none.
let PLANS: Record<string, unknown> | undefined;
export const usePlans = (p: Record<string, unknown>) => { PLANS = p; };
// `all` "one": a solve of one answer or none, the first or no answer (C184).
export const planned = (make: (p: Record<string, unknown>) => (...xs: unknown[]) => Iterable<unknown>, all: boolean | "one", none: string, own = false) => {
  if (!PLANS && !own) return () => { throw new Unsupported("a written-out solve without plan-rt.js"); };
  const answers = make(PLANS ?? {}) as ((...xs: unknown[]) => Iterable<unknown>) & { one?: (...xs: unknown[]) => unknown; no?: unknown; wrap?: boolean };
  // Answers a written-out plan gave all at once, an array, are the List
  // made at once (C137d22); the evaluator's solver's, made as it is read.
  const listed = (r: Iterable<unknown>) => {
    if (!Array.isArray(r)) return lazyList(r[Symbol.iterator]());
    let l: unknown = { tag: NIL, fields: [] };
    for (let i = r.length - 1; i >= 0; i--) l = { tag: CONS, fields: [r[i], l] };
    return l;
  };
  if (all === "one") {
    // A plan written straight through (`one`): its answer with no list.
    const { one, no, wrap } = answers;
    if (one) return (...xs: unknown[]) => { const r = one(...xs); if (r === no) throw FAIL; return wrap ? [r] : r; };
    return (...xs: unknown[]) => { for (const bound of answers(...xs)) return bound; throw FAIL; };
  }
  return all ? (...xs: unknown[]) => listed(answers(...xs)) : (...xs: unknown[]) => { for (const bound of answers(...xs)) return bound; throw new Error(none); };
};
// Cells' operations (run.ts cellOps) on the runtime's handler, calling the
// program's closures: no answer is a formula with no value.
function cellFns(cells: Cells) {
  const call = (back: (v: unknown) => unknown) => (f: Value, ...xs: Value[]) => {
    try { return back((f as unknown as (...a: unknown[]) => unknown)(...xs)) as Value; } catch (e) { if (e === FAIL) throw new NoValue("gave no value"); throw e; }
  };
  // each and each of over data holding a Bool (`:deep`, I331): its rows'
  // views read its Bools as booleans, the same view each time (so each of
  // finds its list), and what a row gives is turned the evaluator's way.
  const deep = cellOps(cells, call((v) => turned(v, inn)), LIST_SHAPE_BOOLS);
  return { ...cellOps(cells, call(inn)), [`${CELL_OPS.each}:deep`]: deep[CELL_OPS.each], [`${CELL_OPS.eachArray}:deep`]: deep[CELL_OPS.eachArray], [`${CELL_OPS.eachOf}:deep`]: deep[CELL_OPS.eachOf] };
}

// A relational solve's mode plan written out (C167b, core-solve.ts
// modePlan): `make` gets $no, $eq, $int, the builtins it runs forward
// (each its first answer, or $no) and its literals, and gives `solve$`,
// every answer's binds in an array.
const NO_ANSWER = Symbol("no answer");
// The Float64 operations a plan runs forward (prelude.ts impl, from the
// solver's primitive table): given by a script that has a mode plan
// (core-js.ts floatsFor), so one that has none doesn't carry that table
// (C251c).
let FLOATS: Record<string, (...a: number[]) => number> | undefined;
export const useFloats = (f: Record<string, (...a: number[]) => number>) => { FLOATS = f; };
const forwardBuiltin = (id: Id) => {
  // A Float64 operation (prelude.ts), as the evaluator runs it: no answer
  // where there is none (x / 0), carried as ∞ where it overflows.
  const op = id.startsWith("builtin.") ? id.slice(8) : "";
  if (FLOATS && Object.hasOwn(FLOATS, op)) {
    const f = FLOATS[op];
    // A finite answer of finite numbers is the answer, with no iterator.
    return (...xs: unknown[]) => {
      const r = f(...(xs as number[]));
      if (r - r === 0 && (xs as number[]).every((x) => x - x === 0)) return r;
      for (const v of finiteFloat(op, r, xs as number[])) return v;
      return NO_ANSWER;
    };
  }
  // An array's first item read in place, no list of answers made (C196:
  // a push run backwards).
  if (id === ARRAY_OPS.first) return (a: unknown) => { const v = arrayView(a as Parameters<typeof arrayView>[0]); return v.n > 0 ? v.buf.items[v.start] : NO_ANSWER; };
  const one = BUILTINS.one[id], many = BUILTINS.many[id];
  if (one) return (...xs: unknown[]) => one(...(xs as Value[]));
  if (many) return (...xs: unknown[]) => { const r = many(...(xs as Value[])); return r.length ? r[0] : NO_ANSWER; };
  return () => { throw new Unsupported(id); };
};
export const moded = (make: (...a: unknown[]) => (...xs: unknown[]) => Iterable<unknown>, forwards: Id[], consts: unknown[], all: boolean | "one", none: string) => {
  // A builtin called as itself comes by its id (core-js.ts printSolve).
  const ks = consts.map((c) => (c && typeof c === "object" && "$builtin" in c ? BUILTINS.one[(c as { $builtin: Id }).$builtin] : c));
  const solve = make(NO_ANSWER, equal, { add: I.add, sub: I.sub, neg: I.neg }, forwards.map(forwardBuiltin), ks) as ((...xs: unknown[]) => Iterable<unknown>) & { one?: (...xs: unknown[]) => unknown; wrap?: boolean };
  if (all === "one" && solve.one) { const { one, wrap } = solve; return (...xs: unknown[]) => { const r = one(...xs.map(inn)); if (r === NO_ANSWER) throw FAIL; return wrap ? [r] : r; }; }
  return planned(() => (...xs: unknown[]) => solve(...xs.map(inn)), all, none, true);
};
// RUNTIME.wy's: whether the world may hand its rest back, and the rest
// and its answer handed back (I505).
let tailArmed = false, tailNext: [unknown, unknown] | null = null;
const DEFERRED = Symbol("handed back");
// The heap copies RUNTIME.drive is running, innermost drive's: a frame
// of code that has left them for good cuts them out (I818).
let DRIVING: Generator[] | null = null;
// Where a handler of Abort's code started on the drive's stack (core-rt
// `hin`), and whether the code went on elsewhere since (a rest of its
// taken by a case): its heap copies under the rest after it, once that
// starts (`rest.last`), are then no one's.
type Cut = { cutDrive?: Generator[] | null; cutAt?: number; cutGen?: Generator; cutN?: number; moved?: true; inRest?: boolean };
// Where a handling's code runs on the drive's stack (I818): from its
// start, or where a rest of it put it back on, to the top. A case taking
// the code's rest and giving its value outside (a branch parking) leaves
// those heap copies no one's: they come out, the case in their place.
const region = (frame: Frame, at: number) => { const d = DRIVING; frame.rgDrive = d; frame.rgAt = at; frame.rgBelow = d?.[at - 1]; frame.rgGone = false; };
const cutRegion = (frame: Frame): boolean => {
  const d = DRIVING, at = frame.rgAt;
  if (!d || frame.rgGone || frame.rgDrive !== d || at === undefined || at < 0 || at >= d.length - 1 || d[at - 1] !== frame.rgBelow) return false;
  d.splice(at, d.length - 1 - at);
  frame.rgGone = true;
  return true;
};
const cutOut = (f: Cut, handlers: Frame[]): boolean => {
  const d = DRIVING;
  const at = f.cutAt;
  if (!d || f.moved || f.cutDrive !== d || at === undefined || at < 0 || d[at] !== f.cutGen || at >= d.length - 1) return false;
  d.splice(at, d.length - 1 - at);
  handlers.length = Math.min(handlers.length, f.cutN!);
  return true;
};
// What a heap copy gives back to call last, in its place (RUNTIME.drive).
export class TailCall { fn: (...xs: unknown[]) => Generator; xs: unknown[]; constructor(fn: (...xs: unknown[]) => Generator, xs: unknown[]) { this.fn = fn; this.xs = xs; } }
export const RUNTIME = {
  FAIL, OUT, Aborted, Pending, Unsupported, planned, moded,
  // An array's item read in place (core-js.ts, G3d).
  ArrayView, arrayView, emptyFor, rowsOf,
  // An array of numbers sorted by compare (C355, scalar.ts arraySort):
  // JavaScript's own sort, which is stable, NaN after every other number.
  sortedNumbers: (a: Parameters<typeof arrayView>[0]): ArrayView => {
    const v = arrayView(a), xs = v.buf.items.slice(v.start, v.start + v.n) as number[];
    return arrayOf(xs.sort((x, y) => (x < y ? -1 : x > y ? 1 : x === x ? (y === y ? 0 : -1) : y === y ? 1 : 0)));
  },
  // A list over one array (Bytes' items, a table's keys), read by position
  // in place (core-js.ts, C321), and a list made one: Bytes made in
  // compiled code hold their items so.
  ItemsList,
  itemsOf: (l: unknown): ItemsList => {
    if (l instanceof ItemsList) return l;
    if (l instanceof ArrayView) return new ItemsList(l.buf.items.slice(l.start, l.start + l.n), 0);
    const xs: unknown[] = [];
    for (let c = l as { tag: string; fields: unknown[]; f0?: unknown; f1?: unknown }; c.tag === CONS; c = (c.f1 ?? c.fields[1]) as typeof c) xs.push(c.f0 ?? c.fields[0]);
    return new ItemsList(xs, 0);
  },
  branchesFrom: ((...a) => branched().branchesFrom(...a)) as typeof branchesFrom,
  branchWorker: ((...a) => branched().branchWorker(...a)) as typeof branchWorker,
  pageBranches: ((...a) => branched().pageBranches(...a)) as typeof pageBranches,
  pageGpu: ((...a) => branched().pageGpu(...a)) as typeof pageGpu,
  madeOnGpu: ((...a) => branched().madeOnGpu(...a)) as typeof madeOnGpu,
  pageWorker: ((...a) => branched().pageWorker(...a)) as typeof pageWorker,
  fail: (): never => { throw FAIL; },
  // A step of a definition that may not finish: free, except under a
  // page's budget (run.ts withSteps), where running out is the part's
  // "didn't finish" (C179).
  step: spendStep,
  // A printed partial function says it has no answer by giving FAIL
  // (C137c15), which is cheap; where that answer is used inside an
  // expression, or by the evaluator's runtime, it is thrown, as before.
  // A heap copy's last call, made in its place (TailCall, I751).
  tc: (fn: (...xs: unknown[]) => Generator, xs: unknown[]) => new TailCall(fn, xs),
  ck: <T>(v: T): T => { if ((v as unknown) === FAIL) throw FAIL; return v; },
  // Runs a heap copy (core-js.ts, C137c18): each yield names a heap copy
  // to call and its inputs, whose answer (or exception) goes back in where
  // it yielded; the calls waiting are an array, not frames on the stack.
  // runtime.js's $drive, for compiled JS.
  drive: (g: Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown>): unknown => {
    const stack: Generator[] = [g], was = DRIVING;
    let v: unknown, thrown = false;
    DRIVING = stack;
    try { for (;;) {
      const top = stack[stack.length - 1];
      let r: IteratorResult<unknown, unknown>;
      try { r = thrown ? top.throw(v) : top.next(v); } catch (e) {
        stack.pop();
        if (!stack.length) throw e;
        v = e;
        thrown = true;
        continue;
      }
      thrown = false;
      if (r.done) {
        stack.pop();
        v = r.value;
        // A call it ends with (I751), run in its place: a chain of them,
        // as a handler's cases that each give the next one's function
        // (with state, simulated), doesn't keep a frame each.
        if (v instanceof TailCall) { stack.push(v.fn(...v.xs)); v = undefined; continue; }
        if (!stack.length) return v;
      } else {
        const [fn, xs] = r.value as [(...xs: unknown[]) => Generator, unknown[]];
        stack.push(fn(...xs));
        v = undefined;
      }
    } } finally { DRIVING = was; }
  },

  // A function value applied: a printed closure's code directly, so its
  // FAIL comes back as a value; any other function (the evaluator's) by
  // calling it, its thrown FAIL taken as the value.
  ap: (f: { code?: (...xs: unknown[]) => unknown } & ((...xs: unknown[]) => unknown), ...xs: unknown[]) => {
    if (f.code) return f.code(f, ...xs);
    try { return f(...xs); } catch (e) { if (e === FAIL) return FAIL; throw e; }
  },
  // A closure applied from a heap copy (L72e1d): its code's heap copy, if
  // it has one, run by R.drive; otherwise as R.ap.
  aph: function* (f: { code?: ((...xs: unknown[]) => unknown) & { h?: (...xs: unknown[]) => Generator } } & ((...xs: unknown[]) => unknown), ...xs: unknown[]): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
    const h = f.code?.h;
    if (h) return new TailCall(h, [f, ...xs]);
    // The runtime's own (a perform's rest, I506).
    const g = (f as { h?: (...xs: unknown[]) => Generator }).h;
    if (g) return new TailCall(g, xs);
    return RUNTIME.ap(f, ...xs);
  },
  // A wait or an await the world answers, from a heap copy (I505): the
  // world gives its rest the answer last, so that call is handed back
  // here and run on the heap too, and a loop that waits a million times
  // doesn't grow JavaScript's stack. Armed only till the world's own
  // answer (RUNTIME.tailAp); a handler of the program's answering it
  // calls its rest as before.
  wy: function* (w: ((...xs: unknown[]) => unknown) & { h?: (...xs: unknown[]) => Generator }, ...xs: unknown[]): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
    // A perform of the program's handlers, its own heap copy (I506).
    if (w.h) return new TailCall(w.h, xs);
    tailArmed = true;
    let r: unknown;
    try { r = w(...xs); } finally { tailArmed = false; }
    if (r !== DEFERRED) return r;
    const [k, v] = tailNext!;
    tailNext = null;
    return new TailCall(RUNTIME.aph as never, [k, v]);
  },
  tailAp: (k: unknown, v: unknown): unknown => {
    if (!tailArmed) return RUNTIME.ap(k as never, v);
    tailArmed = false;
    tailNext = [k, v];
    return DEFERRED;
  },
  // What a handler of Abort around a wait does with what its body threw
  // (C182): its case, or, for a page's wait, the same once the run is
  // resumed there, inside the handler as the evaluator's machine has it.
  caught: (x: unknown, h: (x: unknown) => unknown): unknown => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => { try { return go(); } catch (y) { RUNTIME.caught(y, h); return []; } };
    }
    if (x instanceof Pending) throw x;
    return h(x);
  },
  // What comes after an attempt whose body waits (C181, core-js.ts): for
  // a page's wait, run once the run resumed there is done, on what it
  // gave; always thrown on.
  // `spent`: running out of fuel is no answer there too.
  later: (x: unknown, after: (v: unknown) => unknown, spent?: boolean): never => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => {
        let v: unknown;
        try { v = [...go()][0]; } catch (y) { if (y === FAIL || (spent && y === OUT)) v = FAIL; else RUNTIME.later(y, after, spent); }
        return [after(v)];
      };
    }
    throw x;
  },
  // A budget whose code waits (C181, core-js.ts): for a page's wait, the
  // run resumed there goes on with the budget's fuel as it was, `swap`
  // putting it in and the outside's back; running out is no answer.
  fuelLater: (x: unknown, inner: number, swap: (v: number) => number): never => {
    if (x instanceof Pending && x.resume) {
      const go = x.resume;
      x.resume = () => {
        const outer = swap(inner);
        try { return go(); } catch (y) {
          if (y === OUT || y === FAIL) return [FAIL];
          // Waiting again: the fuel it has now kept for that resume.
          if (y instanceof Pending) RUNTIME.fuelLater(y, swap(outer), swap);
          throw y;
        } finally { swap(outer); }
      };
    }
    throw x;
  },
  // A module's stop has its definition's name and no ids (core-js.ts moduleTags).
  stop: (i: number, node?: Id | 0, def?: Id | 0, name?: string): never => { throw new Stopped(reasonOf(i), node && def ? { node, def, name } : undefined, name); },
  mod: (a: number, b: number) => ((a % b) + b) % b,
  // A remainder by a positive literal k (core-js.ts tried): never none.
  remk: (a: I.Int, k: number): I.Int => (typeof a === "number" ? ((a % k) + k) % k : I.remainder(a, k)[0]),
  // A remainder by an Int that isn't 0 (core-js.ts tried), no list made.
  remv: (a: I.Int, b: I.Int): I.Int => {
    if (typeof a === "number" && typeof b === "number") { const r = a % b, m = r !== 0 && (r < 0) !== (b < 0) ? r + b : r; return m === 0 ? 0 : m; }
    return I.remainder(a, b)[0];
  },
  // And a quotient so (int.ts quotient, its small case in place).
  quov: (a: I.Int, b: I.Int): I.Int => {
    if (typeof a === "number" && typeof b === "number") {
      const r = a % b, d = a - (r !== 0 && (r < 0) !== (b < 0) ? r + b : r);
      if (d < I.SMALL && d > -I.SMALL) { const q = d / b; return q === 0 ? 0 : q; }
    }
    return I.quotient(a, b)[0];
  },
  unsupported: (what: string): never => { throw new Unsupported(what); },
  int: (s: string) => I.norm(BigInt(s)),
  // A data value's case number, for `tag`.
  caseOf: (x: { tag: Id }, variants: Id[]) => variants.indexOf(x.tag),
  // A list's cells past those of `was` (memo-calls.ts listMemoFuncs, C354):
  // what `now` has after `was`'s items, when its first items are `was`'s,
  // the same values in the same order; undefined otherwise.
  listAfter: (was: unknown, now: unknown): unknown => {
    // An array: the same buffer's version from the same place, longer (a
    // push into its room, C354a), and the items past was's.
    if (was instanceof ArrayView || now instanceof ArrayView) {
      if (!(was instanceof ArrayView && now instanceof ArrayView) || was.ver !== now.ver || was.start !== now.start || now.n < was.n) return undefined;
      return sliceOf(now, was.n, now.n - was.n);
    }
    type L = { tag: Id; f0?: unknown; f1?: unknown; fields: unknown[] };
    let p = was as L, q = now as L;
    for (; p.tag === CONS; p = (p.f1 ?? p.fields[1]) as L, q = (q.f1 ?? q.fields[1]) as L) {
      if (q.tag !== CONS || (p.f0 ?? p.fields[0]) !== (q.f0 ?? q.fields[0])) return undefined;
    }
    return q;
  },
  // `a` with `b` after it: a's cells made again before b, each as a's are.
  listJoined: (a: unknown, b: unknown): unknown => {
    if (a instanceof ArrayView && b instanceof ArrayView) { let r = a; for (const x of itemsIn(b)) r = pushBack(r, x); return r; }
    type L = { tag: Id; f0?: unknown; f1?: unknown; fields: unknown[] };
    const first = a as L;
    if (first.tag !== CONS) return b;
    if ((b as L).tag !== CONS) return a;
    const items: unknown[] = [];
    for (let p = first; p.tag === CONS; p = (p.f1 ?? p.fields[1]) as L) items.push(p.f0 ?? p.fields[0]);
    const K = Object.prototype.hasOwnProperty.call(first, "f0") ? (first.constructor as new (h: unknown, t: unknown) => unknown) : null;
    let out = b;
    for (let i = items.length - 1; i >= 0; i--) out = K ? new K(items[i], out) : { tag: CONS, fields: [items[i], out] };
    return out;
  },
  // A list the memo keeps or gives (C354a): an array as a view of its own,
  // its buffer marked shared, so an owned push or replace by whoever holds
  // one (holders.ts) changes neither the kept one nor its items.
  keptList: (v: unknown): unknown => { if (!(v instanceof ArrayView)) return v; v.ver.shared = true; return new ArrayView(v.ver, v.start, v.n); },
  // Two closures' captures the same values.
  sameCaps: (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i])),
  // A closure: a function of its inputs, calling its code with itself
  // first, holding what it captured, so the evaluator's runtime (a page,
  // the library) calls it as any function.
  // `src` (C137c13): the lambda it came from and the binders its captures
  // are, or the builtin, as the evaluator's closures carry (run.ts META),
  // so the evaluator's solver can look inside one it is given.
  // `rest` (C40 step 4): its code takes the rest of the run last, as a
  // page handler that waits does; called from outside, the rest keeps
  // the answer, and a wait goes on by it later (core-rt.ts worldFn).
  // `d` (I245): given the closure, its derivative's closure.
  // A capture holding a Bool inside is turned along `turn`'s paths
  // (scalar.ts boolShapes), and only when the evaluator first looks.
  closure: (code: (...xs: unknown[]) => unknown, caps: unknown[], src?: { lambda: Id; binders: Id[]; bools: number[]; turn?: string } | { prim: Id }, rest?: boolean, d?: (c: unknown) => unknown) => {
    // Called from outside (a page's mount, the host): the first answer,
    // and none is FAIL.
    const whole = (...xs: unknown[]) => { let out: unknown = FAIL; RUNTIME.ck(code(c, ...xs, (v: unknown) => { out = v; return true; })); if (out === FAIL) throw FAIL; return out; };
    // Its fields set one by one, not by Object.assign: a closure is made
    // per call of a several-answer function (Countdown's rest of the
    // search), and every one then has the same shape (C137d25).
    const c = (rest ? whole : (...xs: unknown[]) => RUNTIME.ck(code(c, ...xs))) as ((...xs: unknown[]) => unknown) & { caps: unknown[]; code: typeof code; d?: typeof d };
    c.caps = caps;
    c.code = code;
    c.d = d;
    if (src && "prim" in src) Object.assign(c, { [META]: src });
    else if (src && !src.turn) Object.assign(c, { [META]: { lambda: src.lambda, env: new Map(src.binders.map((b, j) => [b, src.bools.includes(j) ? { tag: caps[j] ? TRUE : FALSE, fields: [] } : caps[j]])) } });
    else if (src) {
      let env: Map<Id, unknown> | undefined;
      const turn = src.turn!;
      Object.assign(c, { [META]: { lambda: src.lambda, get env() {
        const sh = shapesOf(turn);
        return (env ??= new Map(src.binders.map((b, j) => [b, src.bools.includes(j) ? { tag: caps[j] ? TRUE : FALSE, fields: [] } : turnedBy(caps[j], asBool, sh[j] ?? null)])));
      } } });
    }
    return c;
  },
  show: showFloat,
};

// The world's operations (scalar.ts WORLD_OPS) over the evaluator's
// Runtime, as wasm.ts's worldOf: one that fails aborts with its reason.
// A page handler's wait or await (C40 step 4, PAGE-WAITS-2026-11-03.md)
// is given the rest of the handler, k: where the world can wait (Node's
// sleeps) k runs now; a page's world throws Pending instead, which keeps
// how to go on, so html.ts lands what the handler did so far and, once
// it's ready, runs the rest as a step of its own. As the evaluator's
// (run.ts `unhandled` and `paused`), awaiting a fetch on its way looks
// again every few milliseconds.
// Page waits gone on so far (worldFn `paused`, "one.resumes").
let resumes = 0;
function worldFn(op: string, rt: Runtime, timers: Timers, handlers: Frame[]): (...xs: unknown[]) => unknown {
  // An operation answered later (handleK above): the case gets the rest.
  // A handler inside a function that waits (C185): given where its value goes.
  if (op.startsWith("handleK:")) return handleK(op, handlers);
  if (op.startsWith("perform:")) {
    const [, e, i_] = op.split(":");
    // std's Await, which the program handles somewhere (C180): with no
    // handler of the program's open, the world's await and timers.
    // Wait and Time likewise: the world's wait, and its clock.
    const world = e === "std.await" ? [worldFn("await", rt, timers, handlers), worldFn("startTimer", rt, timers, handlers)]
      : e === "std.wait" ? [worldFn("wait", rt, timers, handlers)] : e === "std.time" ? [worldFn("now", rt, timers, handlers)] : undefined;
    // The code's handlers of Abort (core-js.ts `handle`, their frames
    // among those taken off) while what runs is outside the code: the
    // case, and where its value goes, with the rest kept (I816); an abort
    // there isn't theirs, as their `rest.in` says for their own rest. A
    // rest run puts them back on for itself. What each said before comes
    // back after.
    const aside = (off: Frame[], away: boolean) => off.map((f) => { const was = (f as { inRest?: boolean }).inRest; if (f.abort) { (f as { inRest?: boolean }).inRest = away; (f as unknown as Cut).moved = true; } return was; });
    const back = (off: Frame[], was: (boolean | undefined)[]) => off.forEach((f, j) => { if (f.abort) (f as { inRest?: boolean }).inRest = was[j]; });
    // The rest of the operation, k, the handler's frames over it again:
    // called (rest) or, from a heap copy, run on the heap (rest.h, I506).
    const restOf = (k: unknown, off: Frame[], frame: Frame, st: { used: boolean; answered: unknown }) => {
      // A rest runs once, as the evaluator's (run.ts).
      const enter = (kr?: (v: unknown) => unknown) => {
        if (st.used) throw new Error("the rest of the operation was resumed a second time: a rest runs once");
        st.used = true;
        // (A case called and returning, in a handler that isn't: the
        // handler's value from here kept for it.)
        const box = frame.box ?? { v: undefined as unknown };
        if (kr) frame.k = kr;
        else if (!frame.box) frame.k = (v: unknown) => { box.v = v; return true; };
        const n = handlers.length;
        handlers.push(...off);
        return { box, n, was: aside(off, false) };
      };
      // What the rest threw, to the handlers of Abort it was inside when
      // this kept it, innermost first, as their try/catch would have had
      // it, each with those outside it put back.
      const thrown = (x0: unknown, n: number, kr: unknown, box: { v: unknown }) => {
        let x = x0;
        for (let j = off.length - 1; j >= 0; j--) {
          const h = off[j].abort;
          if (!h) continue;
          handlers.length = n;
          handlers.push(...off.slice(0, j));
          try { const r = RUNTIME.caught(x, h); if (!kr) st.answered = r; return kr ? r : box.v; } catch (y2) { x = y2; }
        }
        throw x;
      };
      // A rest run while its case runs, called and returning: what the
      // code's rest answered (FAIL: a search in it goes on to its next
      // choice), which the perform answers.
      const rest = Object.assign((y: unknown, kr?: (v: unknown) => unknown) => {
        const { box, n, was } = enter(kr);
        frame.rgGone = true;
        try {
          const r = RUNTIME.ap(k as never, y);
          if (!kr) st.answered = r;
          return kr ? r : box.v;
        } catch (x0) { return thrown(x0, n, kr, box); } finally { handlers.length = n; back(off, was); }
      }, {
        h: function* (y: unknown, kr?: (v: unknown) => unknown): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
          const { box, n, was } = enter(kr);
          // Given where the handler's value goes outside its code, the
          // handler the only one it puts back, no Abort among them (I815):
          // the code's end or a case takes it off, so it runs in this
          // one's place.
          const last = !!kr && !!frame.out && off.length === 1 && !frame.abort;
          // Given where it goes (kr), this copy only hands the code's
          // answer on: the code's from here, itself too.
          if (DRIVING) region(frame, kr ? DRIVING.length - 1 : DRIVING.length);
          if (last) return new TailCall(RUNTIME.aph as never, [k, y]);
          try {
            const r = yield [RUNTIME.aph as never, [k, y]];
            if (!kr) st.answered = r;
            return kr ? r : box.v;
          } catch (x0) { return thrown(x0, n, kr, box); } finally { handlers.length = n; back(off, was); }
        },
      });
      return rest;
    };
    // The handler and those inside it, off while the case runs; the rest
    // puts them back, and is told where the handler's value goes (or
    // keeps it, called and returning).
    const taken = (i: number) => {
      tailArmed = false;
      if (i < 0) throw new Error(`nothing handles ${e}`);
      const off = handlers.splice(i) as Frame[], frame = off[0], st = { used: false, answered: true as unknown };
      return { off, frame, kk: frame.k!, st, j: Number(i_), c: frame[Number(i_)], was: aside(off, true) };
    };
    const perform = (...xs: unknown[]) => {
      const k = xs.pop(), i = nearest(handlers, e);
      if (i < 0 && world) return e === "std.time" ? RUNTIME.ap(k as never, world[0]()) : i_ === "0" ? world[0](xs[0], k) : RUNTIME.ap(k as never, world[1](xs[0]));
      const { off, frame, kk, st, j, c, was } = taken(i), rest = restOf(k, off, frame, st);
      // What goes out through here isn't the code's: its handlers of
      // Abort stay aside while it does (I816).
      let threw = false;
      try {
        // A case that leaves the rest out answers at once (L63, L229e).
        if (frame.now?.has(j)) return frame.ks?.has(j) ? RUNTIME.ap(c as never, ...xs, (v: unknown) => rest(v, kk)) : frame.box ? (rest(c(...xs)), st.answered) : rest(c(...xs), kk);
        if (frame.ks?.has(j)) return RUNTIME.ap(c as never, ...xs, rest, kk);
        const v = c(...xs, rest);
        if (!frame.box) return kk(v);
        frame.box.v = v;
        return st.answered;
      } catch (x) { threw = true; throw x; } finally { if (!threw) back(off, was); handlers.push(...off); }
    };
    // The same from a heap copy (I506): the case, the rest and where the
    // handler's value goes run on the heap, so a loop whose every round
    // goes through a handler of the program's (together's branches)
    // doesn't grow JavaScript's stack.
    perform.h = function* (...xs: unknown[]): Generator<[(...xs: unknown[]) => Generator, unknown[]], unknown, unknown> {
      const k = xs.pop(), i = nearest(handlers, e), aph = RUNTIME.aph as never;
      if (i < 0 && world) return e === "std.time" ? new TailCall(aph, [k, world[0]()]) : i_ === "0" ? new TailCall(RUNTIME.wy as never, [world[0], xs[0], k]) : new TailCall(aph, [k, world[1](xs[0])]);
      const { off, frame, kk, st, j, c, was } = taken(i), rest = restOf(k, off, frame, st);
      // The handler's value going outside its code (`out`), and it the
      // nearest open (I815): nothing inside the code runs after the case,
      // so the handler stays off (a rest the case runs puts it back for
      // itself) and the case, or where its value goes, is a call in this
      // one's place, which a loop of handlings doesn't keep a round.
      // Its code parked (a case taking the rest, I818): the code's heap
      // copies come out first, so it may hold handlers of Abort too.
      if (frame.out && (off.length === 1 || (!frame.now?.has(j) && cutRegion(frame)))) {
        if (frame.now?.has(j)) return frame.ks?.has(j) ? new TailCall(aph, [c, ...xs, Object.assign((v: unknown) => rest(v, kk), { h: (v: unknown) => rest.h(v, kk) })]) : new TailCall(rest.h as never, [c(...xs), kk]);
        if (frame.ks?.has(j)) return new TailCall(aph, [c, ...xs, rest, kk]);
        return new TailCall(aph, [kk, c(...xs, rest)]);
      }
      let threw = false;
      try {
        if (frame.now?.has(j)) {
          if (frame.ks?.has(j)) return yield [aph, [c, ...xs, Object.assign((v: unknown) => rest(v, kk), { h: (v: unknown) => rest.h(v, kk) })]];
          const v = c(...xs);
          if (frame.box) { yield [rest.h as never, [v]]; return st.answered; }
          return yield [rest.h as never, [v, kk]];
        }
        if (frame.ks?.has(j)) return yield [aph, [c, ...xs, rest, kk]];
        const v = c(...xs, rest);
        if (!frame.box) return yield [aph, [kk, v]];
        frame.box.v = v;
        return st.answered;
      } catch (x) { threw = true; throw x; } finally { if (!threw) back(off, was); handlers.push(...off); }
    };
    return perform;
  }
  const w = <K extends keyof World>(k: K): World[K] => {
    const f = rt.world?.[k];
    if (!f) return (() => { throw new Error(`this runtime can't ${k === "error" ? "write to standard error" : k}`); }) as unknown as World[K];
    // Text from the world enters in NFC (L214a), as the evaluator's.
    return bordered(rt.world!, k, f);
  };
  // A page's wait (Pending) isn't a failure: it goes past the program's
  // handlers to the page, which keeps what it showed (C179).
  const tried = <T>(f: () => T): T => { try { return f(); } catch (e) { if (e instanceof Aborted || e instanceof Pending) throw e; throw new Aborted((e as Error).message, 0); } };
  const clock = () => (rt.world?.now ?? Date.now)();
  const sleep = (ms: number) => w("wait")(ms);
  const paused = (e: unknown, then: () => unknown): never => {
    if (e instanceof Pending && e.resume === undefined) { let used = false; e.resume = () => { if (used) throw new Error("a page's run was resumed twice"); used = true; resumes++; return [then()]; }; }
    throw e;
  };
  const awaited = (t: Data, k: unknown): unknown => {
    let now = clock(), at = timers.when(t, now);
    const answer = (a: { at: number; first?: number }) => {
      // The answer worked out with the hand-back off (a first ready's
      // value is a function's).
      const armed = tailArmed;
      tailArmed = false;
      const v = a.first !== undefined ? (t.fields[1] as (x: number) => unknown)(a.first) : t.tag === TICKET_V.timer || t.tag === TICKET_V.at ? t.fields[1] : timers.value(t) ?? unit;
      tailArmed = armed;
      return RUNTIME.tailAp(k, v);
    };
    try {
      while (at.at > now && timers.pending(t)) { sleep(Math.min(5, at.at - now)); now = clock(); at = timers.when(t, now); }
    } catch (e) { paused(e, () => awaited(t, k)); }
    if (at.at > now) { const a = at; try { sleep(at.at - now); } catch (e) { paused(e, () => answer(a)); } }
    return answer(at);
  };
  switch (op) {
    case "startTimer": return (ms) => timers.start(clock(), ms as number);
    // A map or a search on a page's workers (core-branches.ts).
    case "mapAway": case "searchAway": return branched().world(op)!;
    // The world's sleep, as WebAssembly's scheduler waits.
    case "sleep": return (ms) => { sleep(ms as number); return unit; };
    case "wait": return (ms, k) => { try { sleep(ms as number); } catch (e) { paused(e, () => RUNTIME.ap(k as never, unit)); } return RUNTIME.tailAp(k, unit); };
    case "await": return (t, k) => awaited(t as Data, k);
    // A fetch's ticket asked whether its body has come, and its text once
    // it has (scalar.ts `fetchAwait`, on the shared scheduler).
    case "pending": return (t) => (timers.pending(t as Data) ? 1 : 0);
    case "fetched": return (t) => timers.value(t as Data) ?? "";
    case "randomSeed": return () => (rt.world?.randomSeed ?? (() => Math.floor(Math.random() * 4294967296)))();
    // A stop with a reason (L51c): the program ends, as an overflow's stop.
    case "stopWith": return (why) => { throw new Stopped(why as string); };
    // The clock the program's hosts/js.js answers in place of the world's
    // (L69d1), checked at the border as the evaluator checks it.
    case "now": return () => {
      const host = (rt.hosts as Record<string, (() => unknown) | undefined> | undefined)?.["std.time.now"];
      if (!host) return (rt.world?.now ?? Date.now)();
      let v: unknown;
      try { v = host(); } catch (e) { throw new Aborted((e as Error).message, 0); }
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Aborted(`the host's now gave ${JSON.stringify(v) ?? String(v)}, not a finite number`, 0);
      return v;
    };
    case "myLocale": return () => ({ tag: LOCALE_V, fields: [(rt.world?.locale ?? hostLocale)()] });
    case "myTimeZone": return () => (rt.world?.timeZone ?? hostZone)();
    case "mySoundLatency": return () => rt.world?.soundLatency?.() ?? 0;
    case "askPermission": return (what) => (rt.world?.askPermission ?? (() => true))(what as string);
    // An environment variable (L253), as run.ts answers it.
    // A bake's bytes (G16, BAKING.md): the file the build wrote beside the
    // program, which a page carries (G11a), by its key; none where there
    // is none, so the decoder gives its definition's body as written.
    // Behind its header (bake-header.ts): a file of another key or
    // version is none.
    case "bakedBytes": return (key) => { let b: Uint8Array | null = null; try { const f = rt.world?.readBytes?.(`baked/${key as string}.bin`); b = f ? bakedAnswer(f, key as string) : null; } catch { /* none */ } return b ? { tag: SOME, fields: [bytesValue(b)] } : { tag: NONE, fields: [] }; };
    // A bake's words (G16b3b), little-endian, read where the bytes are:
    // the world's bytes as they came, or the bytes copied out once.
    case "bakedInt32": return (b, p) => I.norm(BigInt(bakedWord(b, p, 4, (v, i) => v.getInt32(i, true))));
    case "bakedFloat32": return (b, p) => bakedWord(b, p, 4, (v, i) => { const x = v.getFloat32(i, true); return Number.isFinite(x) ? x : 0; });
    case "bakedFloat64": return (b, p) => bakedWord(b, p, 8, (v, i) => { const x = v.getFloat64(i, true); return Number.isFinite(x) ? x : 0; });
    case "environmentVariable": return (name) => { const v = rt.world?.environmentVariable?.(name as string) ?? null; return v === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [v.normalize("NFC")] }; };
    case "fetchText": return (u) => tried(() => w("fetchText")(u as string));
    // A fetch as a ticket (L150b, C182), as run.ts starts one: in the
    // background where the world can, else fetched now and ready at once.
    case "startFetch": return (u) => tried(() => rt.world?.startFetch ? timers.fetch(w("startFetch")!(u as string)) : { tag: TICKET_V.timer, fields: [0, w("fetchText")(u as string)] });
    case "sendRequest": return (r) => tried(() => responseValue(w("sendRequest")!(plainRequest(r))));
    case "random": return () => (rt.world?.random ?? worldRandom)();
    case "print": return (s) => { rt.print(s as string); return []; };
    // The files `with open file` keeps open (L213c3), as run.ts answers
    // them: what goes wrong is an answer (none, false), never a throw.
    case "keptOpen": return (p) => { try { return { tag: SOME, fields: [w("openFile")!(p as string)] }; } catch { return { tag: NONE, fields: [] }; } };
    case "keptLine": return (f) => { let l: string | null = null; try { l = w("fileLine")!(Number(f)); } catch { /* none */ } return l === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [l.normalize("NFC")] }; };
    case "keptAddLine": return (f, s) => { try { w("fileAddLine")!(Number(f), s as string); return true; } catch { return false; } };
    case "keptBytes": return (f, n) => { let b: Uint8Array | null = null; try { b = w("fileBytes")!(Number(f), Math.max(0, Number(n))); } catch { /* none */ } return bytesValue(b ?? new Uint8Array(0)); };
    case "keptAddBytes": return (f, b) => { try { w("fileAddBytes")!(Number(f), plainBytes(b)); return true; } catch { return false; } };
    case "keptClose": return (f) => { try { w("closeFile")!(Number(f)); } catch { /* closing can't fail */ } return []; };
    case "log": return (s) => { (rt.world?.log ?? rt.print)(s as string); return []; };
    case "printError": return (s) => { w("error")(s as string); return []; };
    case "readInput": return () => tried(() => w("input")());
    case "readLine": return () => tried(() => { const l = w("readLine")(); return l === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [l] }; });
    case "readFile": return (p) => tried(() => w("readFile")(p as string));
    case "writeFile": return (p, s) => tried(() => { w("writeFile")(p as string, s as string); return []; });
    case "appendFile": return (p, s) => tried(() => { w("appendFile")(p as string, s as string); return []; });
    case "fileExists": return (p) => w("fileExists")(p as string);
    case "readBytes": return (p) => tried(() => bytesValue(w("readBytes")!(p as string)));
    case "writeBytes": return (p, b) => tried(() => { w("writeBytes")!(p as string, plainBytes(b)); return []; });
    case "offerFile": return (n, b) => tried(() => { w("offerFile")!(n as string, plainBytes(b)); return []; });
    case "askForFile": return (k) => tried(() => bytesValue(w("askForFile")!(k as string)));
    // A zone's offset (L188), NaN for a zone the host doesn't know.
    case "zoneOffset": return (z, s) => T.zoneOffset(z as string, s as number)[0] ?? NaN;
    case "listFolder": return (p) => tried(() => toList(w("listFolder")(p as string)));
    case "fileInfo": return (p) => tried(() => fileInfoValue(w("fileInfo")!(p as string)));
    case "openOutside": return (p) => tried(() => { w("openOutside")!(p as string); return []; });
  }
  return () => { throw new Unsupported(`world ${op}`); };
}

// What the printed functions are given as R: the runtime, the tables'
// and the world's operations, a fresh generator.
// `info`: the checker's, where the program is loaded in the same process.
// `hostOps`: the program's own operations a host may answer, by
// `effect:index` (core-js.ts hostOpsOf).
export type HostOps = Record<string, HostOp & { op: Id }>;
export function coreRuntime(tables: TableSpec[], worlds: string[], rt: Runtime, code?: Code, info?: Info, hostOps?: HostOps) {
  const held = rt.cells ?? new Cells(equal), rand = randFns(new Uint32Array(4)), cells = cellFns(held);
  // A read the compiler followed (cell-paths.ts, C162): it waits on the
  // places its value is used at only.
  const readPaths = (n: string) => {
    // `readPaths:<needed>|<kept>`: the places a formula's answer holds as
    // they are after the bar (C162c).
    const [need, keep] = n.slice("readPaths:".length).split("|");
    const keys = need.split(","), kept = keep ? keep.split(",") : [];
    held.knowLists(LIST_SHAPE);
    return (c: unknown) => { try { return held.readPaths(c as Value, keys, kept); } catch (e) { if (e instanceof NoValue) throw FAIL; throw e; } };
  };
  const timers = worldTimers((m) => { throw new Aborted(m, 0); });
  let spend = () => true;
  const handlers: Frame[] = [];
  // A handler of Abort around a wait (C185, core-js.ts): on the stack of
  // handlers while its code runs, `hout` taking it (and what's inside it) off.
  const hin = (f: Frame) => { const d = DRIVING, at = d ? d.length - 1 : -1; return handlers.push(Object.assign(f, { e: "", cutDrive: d, cutAt: at, cutGen: d?.[at], cutN: handlers.length })) - 1; }, hout = (n: number) => { handlers.length = Math.min(handlers.length, n); return true; };
  return { ...RUNTIME, hin, hout, spending: (f: () => boolean) => { spend = f; }, rt: (n: string, b?: BuiltinOf) => n.startsWith("readPaths:") ? readPaths(n) : rtFn(n, b, tables, rand, cells, code, () => spend(), info, rt, handlers, hostOps), worlds: worlds.map((op) => worldFn(op, rt, timers, handlers)), abort: (reason: unknown, esc: number): never => { throw new Aborted(reason, esc); } };
}

// How the evaluator's runtime (a page's mount, html.ts) calls a function
// printed here: its value, no answer being html.ts's NoAnswer.
export const coreCall = (f: Value, ...xs: Value[]): Value => {
  try { return (f as unknown as (...a: Value[]) => Value)(...xs); } catch (e) { if (e === FAIL) throw new NoAnswer(); throw e; }
};

// What running a main needs to know of it: whether it takes the
// arguments, and what it gives.
// `rest`: it takes the rest of its run last (a main that waits, C40), given
// one that keeps the answer.
export interface MainSpec { args: boolean; result: "f64" | "int" | "other"; rest?: true }
// Runs a main as wasm.ts's runMain does: given the arguments as a List of
// Texts if it takes them; an abort or a stop nobody handles is written to
// standard error, and the exit code is 1.
export function runCoreFn(fn: (...xs: unknown[]) => unknown, m: MainSpec, args: string[], rt: Runtime): number {
  const err = rt.world?.error ?? rt.print;
  let v: unknown;
  try {
    const xs = m.args ? [toList(args)] : [];
    if (m.rest) fn(...xs, (x: unknown) => { v = x; return true; });
    else v = fn(...xs);
  } catch (e) {
    if (e instanceof Aborted) { err(String(e.reason)); return 1; }
    if (e instanceof Stopped) { err(e.defName ? `${e.message} (in ${e.defName})` : e.message); return 1; }
    if (e === FAIL) throw new Error("main had no answer");
    throw e;
  }
  return m.result === "other" ? 0 : Number(v);
}
