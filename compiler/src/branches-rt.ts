// Pure branches of `together` on other cores (C41): a together whose
// actions only compute (pure-branches.ts, L62) runs them side by side on
// worker threads, where the module runs on Node. Nobody can tell: the
// answer is the same as running them in order, since none of them touches
// the world, a cell or a handler.
//
// The workers are the same module started again (core-js.ts coreModule):
// each has the program's functions, so a branch crosses as the name of its
// code and what it captured. They are started with the first such
// together and kept. Each together is shared out by claims: the main
// thread takes its branches from the last, the workers from the first, so
// a together whose branches are quick, or one met before the workers are
// ready, is done by the main thread alone and costs a message and a few
// atomics; one done so in under a millisecond isn't sent again (the
// threshold is measured as it runs, not guessed). The main
// thread waits for what workers took with Atomics.wait, which Node allows
// it, so the together stays an ordinary call.
//
// What can't cross (a function from outside the program's code, a Map, a
// cell) keeps the branch on the main thread; a branch that fails on a
// worker for any reason but an Abort is run again on the main thread, so
// its error is the one it would have had.
// Prior art: Cilk's work stealing (Blumofe et al. 1995), here with one
// claim per branch, as the branches are few.

import { CONS, NIL, TRUE } from "../../ters/src/lang/std-ids.ts";
import { ArrayView, arrayOf } from "../../ters/src/lang/array-view.ts";
import { PairMap, Table } from "../../ters/src/lang/table.ts";
import { counted, NeedsGpu, OutOfSteps, setStepsLeft, stepsLeft, toList } from "../../ters/src/lang/run-values.ts";
import { add, type Int } from "../../ters/src/lang/int.ts";
import { mayWait, Pending } from "../../ters/src/lang/cells.ts";
import { framesOnGpu, GpuItems, isGpuItems, pageDevice } from "../../ters/src/lang/gpu-device.ts";

type Fn = (...xs: unknown[]) => unknown;
type Closure = Fn & { caps: unknown[]; code: Fn };
type WT = typeof import("node:worker_threads");

// What crosses: a branch's code by its name, the program's values as
// { tag, fields } (as the evaluator has them, which compiled code reads
// too), arrays as their items. Null where something can't.
const NO = Symbol("can't cross");
// Writing out stops past `late` (C323): a job is sent only where that is
// worth it, and that is known before the writing, so a big value isn't
// written out whole to be dropped. Looked at every 1024 values.
let late = Infinity, ticks = 0, gaveUp = false;
const over = () => gaveUp || ((++ticks & 1023) === 0 && (gaveUp = performance.now() > late));
function encode(x: unknown, names: Map<Fn, string>): unknown {
  if (x === null || x === undefined || typeof x !== "object" && typeof x !== "function") return x;
  if (over()) return NO;
  if (x instanceof ArrayView) {
    const ns = numbers(x.buf.items, x.start, x.n);
    if (ns) return { ...ns, view: true };
    const k = arraysAsOne(x.buf.items, x.start, x.n) ?? byShape(x.buf.items, x.start, x.n);
    if (k) return { ...k, view: true };
    const items: unknown[] = [];
    for (let i = 0; i < x.n; i++) { const e = encode(x.buf.items[x.start + i], names); if (e === NO) return NO; items.push(e); }
    return { $a: items };
  }
  if (typeof x === "function") {
    const c = x as Closure, name = c.code && names.get(c.code);
    if (!name || !Array.isArray(c.caps) || Object.getOwnPropertySymbols(c).length) return NO;
    const caps = c.caps.map((v) => encode(v, names));
    return caps.includes(NO) ? NO : { $f: name, caps };
  }
  if (x instanceof Uint8Array || x instanceof Float64Array || x instanceof Int32Array) return x;
  if (x instanceof Table) return encodeTable(x, names);
  if (Array.isArray(x)) { const r = arraysAsOne(x, 0, x.length) ?? recordsAsColumns(x) ?? byShape(x, 0, x.length); if (r) return r; }
  if (Array.isArray(x)) { const ns = numbers(x, 0, x.length); if (ns) return ns; }
  if (Array.isArray(x)) { const xs = x.map((v) => encode(v, names)); return xs.includes(NO) ? NO : xs; }
  const t = x as { tag?: unknown; fields?: unknown[]; f0?: unknown; f1?: unknown };
  // A cons list as its items, walked, not recursed into: a long one (the
  // pond page's 2,304 patches) would overflow the stack here, and in
  // postMessage's own copying.
  if (t.tag === CONS) {
    const items: unknown[] = [];
    let c = t;
    for (; c.tag === CONS; c = (c.f1 ?? c.fields![1]) as typeof c) { const e = encode(c.f0 ?? c.fields![0], names); if (e === NO) return NO; items.push(e); }
    const end = encode(c, names);
    return end === NO ? NO : { $l: items, end };
  }
  if (t.tag !== undefined && Array.isArray(t.fields)) {
    const fields = t.fields.map((v) => encode(v, names));
    return fields.includes(NO) ? NO : { $t: t.tag, fields };
  }
  return NO;
}
// Items that are all numbers (wav of's words, a range's Ints) in one
// Float64Array, which crosses as bytes: as an array of numbers it is
// copied value by value, to each worker (C329: 192,000 words captured and
// 384,000 Ints, 125 ms of wav of's 400). Undefined where one isn't a
// number, or past `late`.
function numbers(xs: ArrayLike<unknown>, start: number, n: number): { $n: Float64Array } | undefined {
  if (n < 64) return undefined;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = xs[start + i];
    if (typeof v !== "number") return undefined;
    out[i] = v;
    if ((i & 4095) === 4095 && over()) return undefined;
  }
  return { $n: out };
}
// A job's items: as numbers, or each encoded; NO where one can't cross.
function encodeItems(items: unknown[]): unknown[] | { $n: Float64Array } | typeof NO {
  const ns = numbers(items, 0, items.length);
  if (ns) return ns;
  if (over()) return NO;
  const es = items.map((x) => encode(x, names!));
  return es.includes(NO) ? NO : es;
}
// As plain numbers again, those from a to b: a loop (Array.from walks a
// typed array by its iterator, several times slower).
function fromNumbers(ns: Float64Array, a = 0, b = ns.length): number[] {
  const xs = new Array<number>(b - a);
  for (let i = a; i < b; i++) xs[i - a] = ns[i];
  return xs;
}
// A job's items from a to b, decoded: a worker decodes only the runs it
// takes.
const itemsFrom = (es: unknown[] | { $n: Float64Array }) => (a: number, b: number): unknown[] => (Array.isArray(es) ? es.slice(a, b).map(dec) : fromNumbers(es.$n, a, Math.min(b, es.$n.length)));
// A table read by a job (examples/herd's map of animals, BACKLOG C209):
// one whose keys are numbers and whose values are records of one case
// whose fields are numbers crosses as columns in a SharedArrayBuffer, the
// keys and then each field, which every worker reads where it is; a
// record is made only for a key a worker looks up. Any other table, as
// its entries.
function encodeTable(t: Table, names: Map<Fn, string>): unknown {
  const m = t.m, n = m.size;
  let tag: unknown, w = -1;
  for (const [k, v] of m) {
    const r = v as { tag?: unknown; fields?: unknown[] };
    if (typeof k !== "number" || typeof r !== "object" || r === null || r instanceof ArrayView || r.tag === undefined || !Array.isArray(r.fields) || (w >= 0 && (r.tag !== tag || r.fields.length !== w)) || !r.fields.every((f) => typeof f === "number")) { w = -2; break; }
    tag = r.tag; w = r.fields.length;
  }
  if (w >= 0 && n) {
    const sab = new SharedArrayBuffer(8 * n * (w + 1)), cols = new Float64Array(sab);
    let i = 0;
    for (const [k, v] of m) { cols[i] = k as number; const fs = (v as { fields: number[] }).fields; for (let f = 0; f < w; f++) cols[n * (f + 1) + i] = fs[f]; i++; }
    return { $s: sab, n, w, tag };
  }
  const es: unknown[] = [];
  for (const [k, v] of m) { const ek = encode(k, names), ev = encode(v, names); if (ek === NO || ev === NO) return NO; es.push(ek, ev); }
  // A pair table (table.ts PairMap) is made one again where it's read.
  return m instanceof PairMap ? { $m: es, pair: true } : { $m: es };
}
// Items that are each an Array of numbers (mandelbrot's rows): every one's
// numbers in one Float64Array and how many each has, made Arrays again
// where they are read. An Array's `fields` are its length and then its
// items, so Arrays of one length passed for records of one case; they came
// back as plain records, and each read of one of their items copied the
// whole of it (GR1: mandelbrot at 3,200 2.67 s, 0.43 s without).
function arraysAsOne(xs: unknown[], start: number, n: number): unknown {
  if (n < 4 || !(xs[start] instanceof ArrayView)) return undefined;
  const lens = new Int32Array(n);
  let all = 0;
  for (let i = 0; i < n; i++) { const x = xs[start + i]; if (!(x instanceof ArrayView)) return undefined; all += lens[i] = x.n; }
  const out = new Float64Array(all);
  for (let i = 0, k = 0; i < n; i++) {
    if (over()) return undefined;
    const x = xs[start + i] as ArrayView, its = x.buf.items;
    for (let j = 0; j < x.n; j++) { const v = its[x.start + j]; if (typeof v !== "number") return undefined; out[k++] = v; }
  }
  return { $as: out, lens };
}
function arraysFromOne(ns: Float64Array, lens: Int32Array): unknown[] {
  const xs = new Array<unknown>(lens.length);
  for (let i = 0, k = 0; i < lens.length; i++) { xs[i] = arrayOf(fromNumbers(ns, k, k + lens[i])); k += lens[i]; }
  return xs;
}
// A run's answers that are records of one case whose fields are numbers
// (herd's animals moved): their fields, record by record, in one
// Float64Array, which crosses as bytes rather than as objects.
function recordsAsColumns(xs: unknown[]): unknown {
  if (xs.length < 4) return undefined;
  const r0 = xs[0] as { tag?: unknown; fields?: unknown[] };
  if (typeof r0 !== "object" || r0 === null || r0 instanceof ArrayView || r0.tag === undefined || !Array.isArray(r0.fields)) return undefined;
  const tag = r0.tag, w = r0.fields.length, out = new Float64Array(xs.length * w);
  // No numbers would tell how many there are: by their shape.
  if (w === 0) return undefined;
  for (let i = 0; i < xs.length; i++) {
    const r = xs[i] as { tag?: unknown; fields?: unknown[] };
    if (typeof r !== "object" || r === null || r.tag !== tag) return undefined;
    const fs = r.fields!;
    if (fs.length !== w) return undefined;
    for (let f = 0; f < w; f++) { const v = fs[f]; if (typeof v !== "number") return undefined; out[i * w + f] = v; }
  }
  return { $r: out, w, tag };
}
// A list of records made only of numbers and records, of a few shapes
// (examples' pools of optional records, compiler/gaps/pond's fish):
// each item's shape by number, and its numbers in order in one
// Float64Array (Ints too big for a double in a list of their own), so
// that what crosses is a few arrays of bytes rather than an object for
// each record, which every worker would be sent a copy of.
type Shape = "n" | "b" | { c: unknown } | { t: unknown; f: Shape[] };
const SHAPES = 16;
// None for a list or anything else as deep: a list of 60,000 would take a
// frame for each of its cells, and lists of one length are rare.
const DEEPEST = 24;
function shapeOf(x: unknown, deep = 0): Shape | undefined {
  if (deep > DEEPEST) return undefined;
  if (typeof x === "number") return "n";
  if (typeof x === "bigint") return "b";
  if (x === null || x === undefined || typeof x === "boolean" || typeof x === "string") return { c: x };
  const r = x as { tag?: unknown; fields?: unknown[] };
  if (typeof r !== "object" || r.tag === undefined || x instanceof ArrayView || !Array.isArray(r.fields)) return undefined;
  const f: Shape[] = [];
  for (const v of r.fields) { const s = shapeOf(v, deep + 1); if (!s) return undefined; f.push(s); }
  return { t: r.tag, f };
}
function fits(x: unknown, s: Shape, nums: number[], bigs: bigint[]): boolean {
  if (s === "n") { if (typeof x !== "number") return false; nums.push(x); return true; }
  if (s === "b") { if (typeof x !== "bigint") return false; bigs.push(x); return true; }
  if ("c" in s) return x === s.c;
  const r = x as { tag?: unknown; fields?: unknown[] };
  if (typeof r !== "object" || r === null || r.tag !== s.t) return false;
  const fs = r.fields;
  if (!Array.isArray(fs) || fs.length !== s.f.length) return false;
  for (let i = 0; i < fs.length; i++) if (!fits(fs[i], s.f[i], nums, bigs)) return false;
  return true;
}
function byShape(xs: unknown[], start: number, n: number): unknown {
  if (n < 4) return undefined;
  const first = xs[start] as { tag?: unknown } | null;
  if (typeof first !== "object" || first === null || first.tag === undefined) return undefined;
  const shapes: Shape[] = [], ids = new Uint8Array(n), nums: number[] = [], bigs: bigint[] = [];
  for (let i = 0; i < n; i++) {
    if (over()) return undefined;
    const x = xs[start + i], a = nums.length, b = bigs.length;
    let id = 0;
    for (; id < shapes.length; id++) { if (fits(x, shapes[id], nums, bigs)) break; nums.length = a; bigs.length = b; }
    if (id === shapes.length) {
      const s = shapeOf(x);
      if (!s || shapes.length === SHAPES) return undefined;
      shapes.push(s);
      fits(x, s, nums, bigs);
    }
    ids[i] = id;
  }
  return { $k: shapes, ids, nums: new Float64Array(nums), bigs };
}
function fromShape(s: Shape, at: { n: number; b: number }, nums: Float64Array, bigs: bigint[]): unknown {
  if (s === "n") return nums[at.n++];
  if (s === "b") return bigs[at.b++];
  if ("c" in s) return s.c;
  const fields = new Array<unknown>(s.f.length);
  for (let i = 0; i < fields.length; i++) fields[i] = fromShape(s.f[i], at, nums, bigs);
  return { tag: s.t, fields };
}
const unshaped = (o: { $k: Shape[]; ids: Uint8Array; nums: Float64Array; bigs: bigint[] }): unknown[] => {
  const at = { n: 0, b: 0 }, xs = new Array<unknown>(o.ids.length);
  for (let i = 0; i < xs.length; i++) xs[i] = fromShape(o.$k[o.ids[i]], at, o.nums, o.bigs);
  return xs;
};
// A worker's view of such a table: its keys found by row, its records made
// when read. A job only computes, so nothing changes it.
class SharedEntries {
  rows = new Map<number, number>();
  cols: Float64Array; n: number; w: number; tag: unknown;
  constructor(sab: SharedArrayBuffer, n: number, w: number, tag: unknown) {
    this.cols = new Float64Array(sab); this.n = n; this.w = w; this.tag = tag;
    for (let i = 0; i < n; i++) this.rows.set(this.cols[i], i);
  }
  get size() { return this.n; }
  has(k: unknown) { return this.rows.has(k as number); }
  get(k: unknown) { const i = this.rows.get(k as number); return i === undefined ? undefined : this.at(i); }
  at(i: number) { const fields: number[] = []; for (let f = 0; f < this.w; f++) fields.push(this.cols[this.n * (f + 1) + i]); return { tag: this.tag, fields }; }
  *entries(): IterableIterator<[unknown, unknown]> { for (let i = 0; i < this.n; i++) yield [this.cols[i], this.at(i)]; }
  *keys(): IterableIterator<unknown> { for (let i = 0; i < this.n; i++) yield this.cols[i]; }
  *values(): IterableIterator<unknown> { for (let i = 0; i < this.n; i++) yield this.at(i); }
  [Symbol.iterator]() { return this.entries(); }
  forEach(f: (v: unknown, k: unknown) => void) { for (let i = 0; i < this.n; i++) f(this.at(i), this.cols[i]); }
  set(): never { throw new Error("a shared table is read only"); }
  delete(): never { throw new Error("a shared table is read only"); }
}
function decode(x: unknown, fns: Record<string, Fn>, closure: (code: Fn, caps: unknown[]) => Fn): unknown {
  if (x === null || typeof x !== "object" || ArrayBuffer.isView(x)) return x;
  if (Array.isArray(x)) return x.map((v) => decode(v, fns, closure));
  const o = x as { $k?: Shape[]; $a?: unknown[]; $r?: Float64Array; $s?: SharedArrayBuffer; $m?: unknown[]; pair?: true; n?: number; w?: number; tag?: unknown; $f?: string; caps?: unknown[]; $t?: unknown; fields?: unknown[] };
  if (o.$k) { const xs = unshaped(o as never); return (o as { view?: true }).view ? arrayOf(xs) : xs; }
  if ((o as { $n?: Float64Array }).$n) { const xs = fromNumbers((o as { $n: Float64Array }).$n); return (o as { view?: true }).view ? arrayOf(xs) : xs; }
  if ((o as { $as?: Float64Array }).$as) { const xs = arraysFromOne((o as { $as: Float64Array }).$as, (o as { lens: Int32Array }).lens); return (o as { view?: true }).view ? arrayOf(xs) : xs; }
  if (o.$a) return arrayOf(o.$a.map((v) => decode(v, fns, closure)));
  if (o.$r) { const xs: unknown[] = [], c = o.$r, w = o.w!; for (let i = 0; i < c.length; i += w) { const fields = new Array<number>(w); for (let f = 0; f < w; f++) fields[f] = c[i + f]; xs.push({ tag: o.tag, fields }); } return xs; }
  if (o.$s) return new Table(new SharedEntries(o.$s, o.n!, o.w!, o.tag) as unknown as Map<unknown, unknown>, true);
  if (o.$m) { const m = o.pair ? new PairMap() as unknown as Map<unknown, unknown> : new Map<unknown, unknown>(); for (let i = 0; i < o.$m.length; i += 2) m.set(decode(o.$m[i], fns, closure), decode(o.$m[i + 1], fns, closure)); return new Table(m, true); }
  if (o.$f !== undefined) return closure(fns[o.$f], o.caps!.map((v) => decode(v, fns, closure)));
  if ((o as { $l?: unknown[] }).$l) { const xs = (o as { $l: unknown[] }).$l; let out = decode((o as { end: unknown }).end, fns, closure); for (let i = xs.length - 1; i >= 0; i--) out = { tag: CONS, fields: [decode(xs[i], fns, closure), out] }; return out; }
  return { tag: o.$t, fields: o.fields!.map((v) => decode(v, fns, closure)) };
}

// A value as a worker gets it: encoded, copied as postMessage copies,
// decoded. Data only (no functions), for tests.
export const crossed = (x: unknown): unknown => decode(structuredClone(encode(x, new Map())), {}, () => { throw new Error("no functions here"); });

// The module's own: where it was loaded from, its functions by name, and
// how it makes a closure and an abort.
interface Module { url: string; fns: Record<string, Fn>; closure: (code: Fn, caps: unknown[]) => Fn; Aborted: new (reason: unknown, esc: number) => { reason: unknown; esc: number } }
let mod: Module | undefined, names: Map<Fn, string> | undefined;
const wt = (): WT | undefined => (globalThis as { process?: { getBuiltinModule?: (m: string) => unknown } }).process?.getBuiltinModule?.("node:worker_threads") as WT | undefined;
// Where there are no worker threads (a browser's page, an audio worklet),
// a pure together or map runs as it is written, unmeasured: such a scope
// may have no `performance` either.
let workers: boolean | undefined;
// Not where no worker can start (startPool): no module to give a worker
// (a run of the core IR in this process, as the benches' and tests' are),
// or TERS_WORKERS=0. Searches were cut in pieces and lists made arrays
// there for nothing (larder, C360).
const canShare = () => (workers ??= !!wt() && process.env.TERS_WORKERS !== "0") && !!mod;

// Each worker's port. A job is sent to every worker, ready or not: one
// still starting takes what is left when it is.
interface Helper { port: import("node:worker_threads").MessagePort }
let pool: Helper[] | null = null, job = 0, onWorkers = 0;
// TERS_BRANCHES, words with commas, for tests: `say`, how many branches
// ran on workers, said at the exit (the tests' check that they did);
// `wait`, the pool, once started, waits until each worker listens, so a
// test of what crosses doesn't race the workers' start (a loaded
// runner's workers came up after the main thread had done every unit).
// `send`, a job is sent however much what it is sent costs (C323), so a
// test of what crosses has something cross.
const KNOBS = new Set(((globalThis as { process?: NodeJS.Process }).process?.env?.TERS_BRANCHES ?? "").split(","));
if (KNOBS.has("say")) process.on("exit", () => { if (mod && wt()?.isMainThread) process.stderr.write(`branches on workers: ${onWorkers}\n`); });
const quick = new WeakSet<Fn>();
// What a site's unit takes on this thread with the workers idle, from
// its first units, run here (C277); and how many of its shared jobs in a
// row since took as long as it would have alone. Its units' own time
// while shared says nothing: code that allocates as it goes (strings'
// blocks, 2.1 s alone, 3.2 s on three workers) runs slower on every
// thread at once, the collector's work shared out too. Twice and it is
// quick: the first job pays for the workers' cold code.
const alone = new WeakMap<Fn, number>(), unpaid = new WeakMap<Fn, number>();
const UNPAID = 2;
let size: number | undefined;
const SIZE = () => (size ??= sizeOf());
const sizeOf = () => { try { const os = (globalThis as { process?: { getBuiltinModule?: (m: string) => unknown } }).process?.getBuiltinModule?.("node:os") as typeof import("node:os"); return Math.max(0, Math.min(3, (os.availableParallelism?.() ?? os.cpus().length) - 1)); } catch { return 0; } };
function startPool(): Helper[] {
  const w = wt();
  if (!w || !mod || process.env.TERS_WORKERS === "0") return [];
  const out: Helper[] = [], n = Number(process.env.TERS_WORKERS ?? SIZE());
  const ready = KNOBS.has("wait") ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
  for (let i = 0; i < n; i++) {
    const { port1, port2 } = new w.MessageChannel();
    const worker = new w.Worker(new URL(mod.url), { workerData: { tersBranches: true, port: port2, ready }, transferList: [port2] });
    worker.unref();
    port1.unref();
    out.push({ port: port1 });
  }
  if (ready) for (let k = Atomics.load(ready, 0), until = Date.now() + 120_000; k < n && Date.now() < until; k = Atomics.load(ready, 0)) Atomics.wait(ready, 0, k, 1000);
  return out;
}

// Called by the module before its main (core-js.ts coreModule).
// And how many worker threads it starts where its choices hold that
// (L280e): TERS_WORKERS still says otherwise.
export function branchesFrom(url: string, fns: Record<string, Fn>, closure: Module["closure"], Aborted: Module["Aborted"], workers?: number): void {
  mod = { url, fns, closure, Aborted };
  if (workers !== undefined) size = workers;
  names = new Map(Object.entries(fns).map(([k, f]) => [f, k]));
}

// In a worker started for branches: answer each job's claims, and say
// so. True there, so the module doesn't run its main. A unit is a
// together's branch, or a run of a map's items.
export function branchWorker(): boolean {
  const w = wt();
  if (!w || w.isMainThread || !(w.workerData as { tersBranches?: boolean })?.tersBranches || !mod) return false;
  const { port, ready } = w.workerData as { port: import("node:worker_threads").MessagePort; ready?: Int32Array };
  if (ready) queueMicrotask(() => { Atomics.add(ready, 0, 1); Atomics.notify(ready, 0); });
  port.on("message", (m: Job) => {
    // Decoded before a unit is taken, while one is left: the main thread
    // waits for a unit taken, so its decoding (tens of ms for a big
    // capture) is not to be part of it (C329).
    let unit: ((i: number) => unknown) | undefined;
    for (let i = 0; i < m.units; i++) if (Atomics.load(m.claims, 2 + i) === 0) { try { unit = unitsOf(m); } catch { /* again, when a unit is taken */ } break; }
    for (let i = 0; i < m.units; i++) {
      if (Atomics.compareExchange(m.claims, 2 + i, 0, 1) !== 0) continue;
      // Past a unit that decided (all pass, any pass): taken, not run.
      if (m.until && stopped(m.claims, i)) { Atomics.add(m.claims, 1, 1); Atomics.notify(m.claims, 1); continue; }
      let out: Answer;
      try {
        unit ??= unitsOf(m);
        const u = unit(m.base + i), v = encode(u, names!);
        out = v === NO ? { job: m.job, i, again: true } : { job: m.job, i, v };
        if (m.until && decides(u)) decided(m.claims, i);
      } catch (e) {
        const reason = e instanceof mod!.Aborted ? encode((e as { reason: unknown }).reason, names!) : NO;
        out = reason !== NO ? { job: m.job, i, abort: reason, esc: (e as { esc: number }).esc } : { job: m.job, i, again: true };
        if (m.until && reason !== NO) decided(m.claims, i);
      }
      port.postMessage(out);
      Atomics.add(m.claims, 1, 1);
      Atomics.notify(m.claims, 1);
    }
  });
  return true;
}
// What a job sends, and what comes back for each unit.
interface Job { job: number; units: number; base: number; claims: Int32Array; branches?: unknown[]; f?: unknown; items?: unknown[] | { $n: Float64Array }; size?: number; keep?: boolean; fold?: FoldHow; join?: unknown; until?: "all" | "any" | "first"; search?: unknown; how?: How; plan?: Plan; calls?: unknown[][] }
interface Answer { job: number; i: number; v?: unknown; abort?: unknown; esc?: number; again?: true }
const dec = (x: unknown) => decode(x, mod!.fns, mod!.closure);
function unitsOf(m: Job): (i: number) => unknown {
  if (m.branches) return (i) => (dec(m.branches![i]) as Fn)();
  if (m.calls) return (i) => { const [f, ...xs] = m.calls![i].map(dec); return (f as Fn)(...xs); };
  if (m.search) { const c = dec(m.search); return (i) => answers(c, piece(i, m.plan!), m.how!); }
  const f = dec(m.f) as Fn, items = itemsFrom(m.items!);
  return m.until ? (i) => deciding(items(i * m.size!, (i + 1) * m.size!), f, m.until === "any", () => stopped(m.claims, i - m.base)) : m.fold ? (i) => together(items(i * m.size!, (i + 1) * m.size!), f, m.fold!, m.join === undefined ? undefined : dec(m.join) as Fn) : (i) => run(items(i * m.size!, (i + 1) * m.size!), f, m.keep);
}

// The list of actions, and the list of their values in the same kind.
const itemsOf = (l: unknown): unknown[] => {
  if (l instanceof ArrayView) { const xs = []; for (let i = 0; i < l.n; i++) xs.push(l.buf.items[l.start + i]); return xs; }
  const xs: unknown[] = [];
  // A cell of the module's own class has its fields as f0, f1 (fields is
  // made on each read).
  for (let c = l as { tag: unknown; fields: unknown[]; f0?: unknown; f1?: unknown }; c.tag === CONS; c = (c.f1 ?? c.fields[1]) as typeof c) xs.push(c.f0 ?? c.fields[0]);
  return xs;
};
// A cons list of the module's own classes is rebuilt of them, which
// compiled code reads by their fields (f0, f1, $c).
const endsOf = new WeakMap<object, [unknown, unknown]>();
function sameKind(l: unknown, xs: unknown[]): unknown {
  if (l instanceof ArrayView) return arrayOf(xs);
  type Cell = { tag: unknown; fields: unknown[]; f1?: unknown; constructor: new (x: unknown, rest: unknown) => Cell };
  // The list's last cell, for its class, and the empty list at its end: as
  // the last list that began with a cell of this class had them, the
  // module's empty lists being all alike (GR2: a first found at the head
  // of a long list went to its end for them, at every call).
  const head = l as Cell, seen = head.tag === CONS && Object.hasOwn(head, "f0") ? endsOf.get(head.constructor) : undefined;
  let end = seen ? seen[1] as Cell : head, cell: Cell | undefined = seen ? seen[0] as Cell : undefined;
  while (end.tag === CONS) { cell = end; end = (end.f1 ?? end.fields[1]) as Cell; }
  if (!seen && cell && Object.hasOwn(head, "f0")) endsOf.set(head.constructor, [new cell.constructor(0, end), end]);
  // Not one of the module's classes (a list over an array of the
  // runtime's, ItemsList): the evaluator's list.
  if (!cell || !Object.hasOwn(cell, "f0")) return xs.length ? toList(xs as never[]) : { tag: NIL, fields: [] };
  const make = (x: unknown, rest: unknown) => new cell!.constructor(x, rest);
  let out: unknown = end;
  for (let i = xs.length - 1; i >= 0; i--) out = make(xs[i], out);
  return out;
}

// Each action in order, on this thread.
export const inOrder = (actions: unknown): unknown => sameKind(actions, (itemsOf(actions) as Fn[]).map((a) => a()));

// What a unit run here threw, kept till its turn in order.
class Thrown { e: unknown; constructor(e: unknown) { this.e = e; } }
const attempt = (go: () => unknown): unknown => { try { return go(); } catch (e) { return new Thrown(e); } };
// Starting workers costs a quick program about 45 ms at its exit (Node
// tears down the ones still loading), so they are started only once a
// unit has taken this long, and from then on kept. Counted over every
// job on this thread before them (`ran`): a map run each tick for some 10
// ms (examples/herd) is worth them as much as one long map.
const WORTH = 20;
let ran = 0;

// A job's units shared out: `here(i)` runs unit i on this thread, `send()`
// is what workers need to run them (NO where something can't cross),
// `site` the code that marks it quick. Each unit's value, or Thrown, or
// AGAIN where a worker failed for another reason.
const AGAIN = Symbol("again");
let inJob = false;
type Payload = Omit<Job, "job" | "units" | "base" | "claims">;
// `always`: a site its program's choices hold on worker threads (L280h),
// which starts them at once and is never marked quick.
function shared(n: number, here: (i: number) => unknown, send: () => Payload | typeof NO, site: Fn | undefined, always = false): unknown[] {
  const values: unknown[] = new Array(n);
  // The main thread starts with the last unit; the ones before it may go
  // to workers, if there are any or it is worth starting them. Never from
  // a worker: a job met on one stays there.
  // A job met while one is shared (an inner map) too: the workers are on
  // the outer one.
  let left = n;
  const main = !!wt()?.isMainThread && !inJob;
  const idle = !!pool; // workers started before this job (busy or not): no alone time from it
  const stays = !!site && quick.has(site) && !always;
  if (always && main && mod) pool ??= startPool();
  if (!pool || !main || stays) {
    const t0 = performance.now();
    let first = 0;
    while (left > 0) {
      values[--left] = attempt(() => here(left));
      if (left === n - 1) first = performance.now() - t0;
      // Started here, or by a job inside this unit (a map in a branch);
      // a quick site's units all stay here (C277: they went to the
      // workers from the second on once any had started).
      if (left > 0 && main && mod && !stays && (pool || ran + performance.now() - t0 > WORTH)) { pool ??= startPool(); break; }
    }
    if (main) ran += performance.now() - t0;
    // With no workers yet, what its units take alone: those after the
    // first, which runs cold (below), where there are any.
    if (main && site && !idle && left < n && !alone.has(site)) alone.set(site, n - left > 1 ? (performance.now() - t0 - first) / (n - left - 1) : first);
  }
  // Met first with the workers started: its last units here first, alone,
  // for the time (C277), the rest shared. The second's, where there are
  // three or more: the first runs cold (wav-file's maps, 6.4 ms against
  // 2.8 ms a unit after), and taken alone made every one of them look
  // worth sharing, each then two to three times slower shared than here
  // (L271c).
  if (left > 1 && main && pool?.length && site && !alone.has(site)) {
    let took = 0;
    for (let k = 0; k < (left > 2 ? 2 : 1); k++) {
      const t0 = performance.now();
      values[left - 1] = attempt(() => here(left - 1));
      left--;
      took = performance.now() - t0;
    }
    alone.set(site, took);
  }
  const sent = performance.now(), helpers = pool ?? [];
  const unit = site && !always ? alone.get(site) : undefined;
  // Written for no longer than sharing would save, a third of it (read
  // back taken as three times the writing, below).
  const saves = unit !== undefined && !KNOBS.has("send") ? unit * left * (1 - 1 / (helpers.length + 1)) : Infinity;
  late = sent + saves / 3;
  let payload: Payload | typeof NO = NO;
  // One unit left is never worth sending: the main thread would only wait
  // for it, and the main thread takes its units first anyway (below), so
  // it ran here after its payload was written for nothing (C330: wav of's
  // map over a Sound's two channels, each channel's 2.88 million numbers
  // written out for the second, 0.6 s of a minute's 3.1 s).
  try { payload = left > 1 && helpers.length ? send() : NO; } finally { late = Infinity; if (gaveUp) { gaveUp = false; quick.add(site!); payload = NO; } }
  // What the workers are sent, counted (C323). Each worker reads it back
  // whole before its first unit, and reading takes longer than writing
  // (objects made, every worker's collector at once): taken as three
  // times the writing, then the units shared out. Where that is no faster
  // than the units here, they run here, now and from now on: bazaar's
  // per-row maps close over a filed index of 200,000 rows, written out
  // at every call (20.2 s with the workers, 3.1 s without).
  const wrote = performance.now() - sent;
  if (payload !== NO && unit !== undefined && !KNOBS.has("send") && 3 * wrote + (unit * left) / (helpers.length + 1) >= unit * left) { quick.add(site!); payload = NO; }
  if (payload === NO) for (; left > 0; left--) values[left - 1] = attempt(() => here(left - 1));
  const mine = new Set<number>(), id = ++job;
  let theirs = 0;
  if (left > 0) {
    // claims[0] unused, [1] how many units workers finished, [2 + i]
    // whether unit i is taken.
    const claims = new Int32Array(new SharedArrayBuffer(4 * (2 + left))), t0 = performance.now();
    // Posting copies the payload once a worker, on this thread: the first
    // post's time, taken for each, joins the count above, and where the
    // units are then no faster shared, the rest aren't posted (C330: wav
    // of's words, 30 units of 4 ms, 0.1 s written and 0.12 s posted, the
    // job 0.43 s shared against 0.13 s here). The first worker still
    // helps; the units left are the main thread's first.
    for (let k = 0; k < helpers.length; k++) {
      const p0 = performance.now();
      helpers[k].port.postMessage({ ...(payload as object), job: id, units: left, base: 0, claims });
      if (k === 0 && unit !== undefined && !KNOBS.has("send") && 3 * wrote + (performance.now() - p0) * helpers.length + (unit * left) / (helpers.length + 1) >= unit * left) { quick.add(site!); break; }
    }
    inJob = true;
    try { for (let i = left - 1; i >= 0; i--) if (Atomics.compareExchange(claims, 2 + i, 0, 1) === 0) { mine.add(i); values[i] = attempt(() => here(i)); } } finally { inJob = false; }
    theirs = left - mine.size;
    // A job the main thread did alone in under a millisecond: its units
    // are worth less than sending them, so they stay here.
    if (!theirs && site && !always && performance.now() - t0 < 1) quick.add(site);
    // Their answers, as they come. A unit a worker took and hasn't
    // answered within what a unit takes here is run here too (C329): a
    // worker's first units run cold (wav of's bytes: 30 to 40 ms against
    // 1.5 ms here), and a pure unit's answer is the same wherever it ran.
    // One answered after is dropped, at the next job.
    const w = wt()!, done = new Uint8Array(left), took = site && alone.get(site), patience = KNOBS.has("wait") || took === undefined ? Infinity : Math.max(1, 2 * took);
    for (const i of mine) done[i] = 1;
    let open = theirs;
    const answers = () => {
      for (const h of helpers) {
        for (let m = w.receiveMessageOnPort(h.port); m; m = w.receiveMessageOnPort(h.port)) {
          const r = m.message as Answer;
          if (!r.again) onWorkers++;
          if (r.job !== id || done[r.i]) continue;
          done[r.i] = 1;
          open--;
          if (r.again) values[r.i] = AGAIN;
          else if ("abort" in r) values[r.i] = new Thrown(new mod!.Aborted(dec(r.abort), r.esc!));
          else values[r.i] = dec(r.v);
        }
      }
    };
    while (open > 0) {
      const d = Atomics.load(claims, 1);
      answers();
      if (open <= 0) break;
      if (Atomics.wait(claims, 1, d, patience) !== "timed-out") continue;
      let i = left - 1;
      while (i >= 0 && done[i]) i--;
      if (i < 0) continue;
      done[i] = 1;
      open--;
      inJob = true;
      try { values[i] = attempt(() => here(i)); } finally { inJob = false; }
    }
    const unitHere = site && theirs ? alone.get(site) : undefined;
    if (unitHere !== undefined) {
      const misses = performance.now() - sent >= unitHere * left ? (unpaid.get(site!) ?? 0) + 1 : 0;
      unpaid.set(site!, misses);
      if (misses >= UNPAID && !always) quick.add(site!);
    }
  }
  // In order, as running them in order would have: the first to abort or
  // fail is the job's. One that failed on a worker for any other reason
  // runs here, to fail as it would have.
  for (let i = 0; i < n; i++) {
    if (values[i] === AGAIN) values[i] = here(i);
    else if (values[i] instanceof Thrown) throw (values[i] as Thrown).e;
  }
  return values;
}

// A job that ends at its first unit that decides (all pass, any pass,
// C43): its units taken from the front by every thread, the main one too,
// and claims[0] the first that decided (or aborted), plus one, so a unit
// past it is taken and not run. The values up to that one, in order.
const stopped = (claims: Int32Array, i: number): boolean => { const d = Atomics.load(claims, 0); return d !== 0 && d - 1 < i; };
function decided(claims: Int32Array, i: number): void {
  for (let d = Atomics.load(claims, 0); d === 0 || d - 1 > i; d = Atomics.load(claims, 0)) if (Atomics.compareExchange(claims, 0, d, i + 1) === d) return;
}
// A unit that decides: a run's index of its deciding item, or a search's
// answer found (an array of it).
const decides = (v: unknown): boolean => (v instanceof ArrayView ? v.n > 0 : (v as number) >= 0);
// How much of a site's job ran before one of its units decided: of its
// calls so far, the later the more (1 where none did).
const ranOf = new WeakMap<Fn, number>();
function sharedUntil(n: number, here: (i: number, stop?: () => boolean) => unknown, send: () => Payload | typeof NO, site: Fn | undefined, always = false): unknown[] {
  const values: unknown[] = new Array(n), ends = (v: unknown) => v instanceof Thrown || decides(v);
  const main = !!wt()?.isMainThread && !inJob;
  if (always && main && mod) pool ??= startPool();
  let next = 0, took = 0;
  const stays = !!site && quick.has(site) && !always;
  // The next unit here; whether it decides.
  const decidesHere = (): boolean => { const t0 = performance.now(), e = ends(values[next] = attempt(() => here(next))); next++; took = performance.now() - t0; return e; };
  // In turn from the front, till one decides or it is worth sharing.
  const inTurn = (): unknown[] => { while (next < n) if (decidesHere()) return ended(); return ended(); };
  // The values, and how much of the job the one that decided left undone,
  // kept for the site: a search that finds its answer early has little to
  // share, however long its list.
  // And one over in no time, the workers there to take it, counts toward
  // running here from now on, its list not taken apart (firstAlong).
  const began = performance.now();
  const ended = (): unknown[] => {
    if (main && site) {
      ranOf.set(site, ((ranOf.get(site) ?? 1) + next / n) / 2);
      if (pool?.length && !always && !stays && !KNOBS.has("send") && performance.now() - began < 0.1) { const m = (unpaid.get(site) ?? 0) + UNPAID / 8; unpaid.set(site, m); if (m >= UNPAID) quick.add(site); }
    }
    return values.slice(0, next);
  };
  if (!pool || !main || stays) {
    const t0 = performance.now(), idle = !!pool;
    let first = 0;
    while (next < n) {
      const e = decidesHere();
      if (next === 1) first = took;
      if (e) break;
      // Not one marked quick, as in shared: its units went to the workers
      // from the second on once any had started (GR2).
      if (next < n && main && mod && !stays && (pool || ran + performance.now() - t0 > WORTH)) { pool ??= startPool(); break; }
    }
    if (main) ran += performance.now() - t0;
    if (main && site && !idle && !alone.has(site)) alone.set(site, next > 1 ? (performance.now() - t0 - first) / (next - 1) : first);
    if (next >= n || (next && ends(values[next - 1]))) return ended();
  }
  // Met first with the workers started: a unit or two here first, for the
  // time, as in shared.
  if (pool?.length && site && !alone.has(site)) {
    for (let k = 0; k < 2 && next < n; k++) if (decidesHere()) { alone.set(site, took); return ended(); }
    alone.set(site, took);
    if (next >= n) return ended();
  }
  // What sending costs, weighed against what sharing saves as in shared
  // (GR2: larder's search of a list of recipes, sent whole at every call,
  // 11.3 s with the workers and 0.29 s without), for the units this site's
  // searches run before one decides.
  const helpers = pool ?? [], sent = performance.now(), unit = site && !always && !KNOBS.has("send") ? alone.get(site) : undefined;
  const ahead = unit === undefined ? Infinity : unit * Math.max(0, Math.min(n, Math.ceil((ranOf.get(site!) ?? 1) * n)) - next), share = 1 / (helpers.length + 1);
  late = sent + (ahead * (1 - share)) / 3;
  let payload: Payload | typeof NO = NO;
  try { payload = n - next > 1 && helpers.length && ahead > 0 ? send() : NO; } finally { late = Infinity; if (gaveUp) { gaveUp = false; payload = NO; } }
  const wrote = performance.now() - sent;
  // No gain from sharing, UNPAID times in a row: here from now on.
  const paid = (did: boolean) => { const misses = did ? 0 : (unpaid.get(site!) ?? 0) + 1; unpaid.set(site!, misses); if (misses >= UNPAID) quick.add(site!); };
  if (payload === NO || (unit !== undefined && 3 * wrote + ahead * share >= ahead)) {
    if (unit !== undefined && n - next > 1 && helpers.length) paid(false);
    return inTurn();
  }
  const base = next, left = n - base, id = ++job, mine = new Set<number>();
  const claims = new Int32Array(new SharedArrayBuffer(4 * (2 + left))), t0 = performance.now();
  for (let k = 0; k < helpers.length; k++) {
    const p0 = performance.now();
    helpers[k].port.postMessage({ ...(payload as object), job: id, units: left, base, claims });
    if (k === 0 && unit !== undefined && 3 * wrote + (performance.now() - p0) * helpers.length + ahead * share >= ahead) break;
  }
  inJob = true;
  try {
    for (let i = 0; i < left; i++) {
      if (Atomics.compareExchange(claims, 2 + i, 0, 1) !== 0) continue;
      mine.add(i);
      if (stopped(claims, i)) continue;
      if (ends(values[base + i] = attempt(() => here(base + i, () => stopped(claims, i))))) decided(claims, i);
    }
  } finally { inJob = false; }
  const theirs = left - mine.size;
  if (!theirs && site && !always && performance.now() - t0 < 1) quick.add(site);
  for (let d = Atomics.load(claims, 1); d < theirs; d = Atomics.load(claims, 1)) Atomics.wait(claims, 1, d);
  if (theirs) {
    const w = wt()!;
    for (const h of helpers) {
      for (let m = w.receiveMessageOnPort(h.port); m; m = w.receiveMessageOnPort(h.port)) {
        const r = m.message as Answer;
        if (r.job !== id) continue;
        if (r.again) values[base + r.i] = AGAIN;
        else if ("abort" in r) values[base + r.i] = new Thrown(new mod!.Aborted(dec(r.abort), r.esc!));
        else values[base + r.i] = dec(r.v);
        if (!r.again) onWorkers++;
      }
    }
  }
  // In order: the first that decides, aborts or fails is the job's end.
  for (next = base; next < n;) {
    const i = next++;
    if (values[i] === AGAIN) values[i] = here(i);
    if (ends(values[i])) break;
  }
  if (theirs && unit !== undefined) paid(performance.now() - sent < unit * (next - base));
  const end = values[next - 1];
  if (end instanceof Thrown) throw end.e;
  return ended();
}

export function togetherPure(actions: unknown): unknown {
  if (!canShare()) return inOrder(actions);
  const as = itemsOf(actions) as Fn[];
  const values = shared(as.length, (i) => as[i](), () => { const b = as.map((a) => encode(a, names!)); return b.includes(NO) ? NO : { branches: b }; }, (as[0] as Closure | undefined)?.code);
  return sameKind(actions, values);
}

// Divide and conquer (C61 e): g(f(a), f(b)) in f's own body, f only
// computing (pure-branches.ts parallelHalves). Met first on the main
// thread, the call's tree is unfolded there a few levels: each call of f
// below is run till it meets its own two calls of f (a probe, thrown out
// at that point) and stands for those two, until there are enough calls
// to share, or one ends or stops before meeting them (then it is one to
// share). Those leaves are shared out as a together's branches, in the
// order running the tree in turn meets them, and the levels above are
// then run again, each given its two calls' answers (f only computes,
// so it meets the same two again). Below the leaves, and on a worker,
// both calls are run here, one after the other.
// Prior art: Bend 2's splits by depth; the probe-and-replay is ours.
type Node = { f: Fn; args: unknown[]; kids?: [Node, Node]; v?: unknown };
const PROBE = { probe: true };
let plan: null | { probe: Node } | { kids: [unknown, unknown] } = null, inBoth = false, second: unknown;
let main: boolean | undefined;
const isMain = () => (main ??= !!wt()?.isMainThread);
// What each site's last call took, in milliseconds.
const took = new WeakMap<Fn, number>();
let sampled = 0;
// Given f, how many inputs it takes (k), the first call's and the
// second's, and the budget.
export function bothPure(f: Fn, k: number): unknown {
  // Run here, one after the other, nothing made for it (most calls):
  // below the leaves, on a worker, a quick site, or one whose last call
  // took under a millisecond (mini's types, a few nodes each, met at
  // every unification; bazaar's expressions, a few nodes a row), where
  // probing for leaves costs more than the call (C280). Everything below
  // the two calls runs here too (inBoth: both.on is false there, so its
  // calls of itself don't come back, C323). A site under a millisecond is
  // timed again one call in 64, and planned and shared again once it
  // takes longer.
  if (!plan) {
    const below = inBoth || !canShare() || !isMain() || inJob || quick.has(f);
    const last = below ? undefined : took.get(f);
    const fuel = arguments[2 + 2 * k];
    if (below || (last !== undefined && last < 1) || !(fuel === Infinity || fuel === undefined)) {
      const timed = !below && last !== undefined && (++sampled & 63) === 0, t0 = timed ? performance.now() : 0, was = inBoth;
      inBoth = true;
      try {
        let x: unknown;
        if (k === 1) { x = f(arguments[2]); second = f(arguments[3]); }
        else if (k === 2) { x = f(arguments[2], arguments[3]); second = f(arguments[4], arguments[5]); }
        else { const rest = Array.prototype.slice.call(arguments, 2, 2 + 2 * k) as unknown[]; x = f(...rest.slice(0, k)); second = f(...rest.slice(k)); }
        return x;
      } finally { inBoth = was; if (timed) took.set(f, performance.now() - t0); }
    }
  }
  const rest = Array.prototype.slice.call(arguments, 2) as unknown[], a = rest.slice(0, k), b = rest.slice(k, 2 * k);
  if (plan) {
    const p = plan;
    // A probe's call met its two calls: they are what it stands for.
    if ("probe" in p) { p.probe.kids = [{ f, args: a }, { f, args: b }]; throw PROBE; }
    // A level run again: given its two calls' answers, once.
    plan = null;
    second = p.kids[1];
    return p.kids[0];
  }
  const t0 = performance.now();
  inBoth = true;
  try {
    const root: Node = { f, args: [], kids: [{ f, args: a }, { f, args: b }] };
    const target = 8 * (SIZE() + 1);
    // Unfolded a level at a time, while there are fewer leaves than that.
    const leaves = (n: Node): Node[] => (n.kids ? [...leaves(n.kids[0]), ...leaves(n.kids[1])] : n.v === undefined ? [n] : []);
    for (let depth = 0, open = leaves(root); depth < 8 && open.length && open.length < target; depth++, open = leaves(root)) {
      for (const n of open) {
        plan = { probe: n };
        try { n.v = { ended: n.f(...n.args) }; }
        catch (e) { if (e !== PROBE) n.kids = undefined; }
        finally { plan = null; }
      }
      if (open.every((n) => !n.kids)) break;
    }
    const todo = leaves(root);
    const values = shared(todo.length, (i) => todo[i].f(...todo[i].args), () => {
      const calls = todo.map((n) => [encode(n.f, names!), ...n.args.map((x) => encode(x, names!))]);
      return calls.some((c) => c.includes(NO)) ? NO : { calls };
    }, f);
    todo.forEach((n, i) => (n.v = { ended: values[i] }));
    // The levels above, each run again with its two calls' answers.
    const answer = (n: Node): unknown => {
      if (!n.kids) return (n.v as { ended: unknown }).ended;
      const kids: [unknown, unknown] = [answer(n.kids[0]), answer(n.kids[1])];
      if (n === root) return kids;
      plan = { kids };
      try { return n.f(...n.args); } finally { plan = null; }
    };
    const [x, y] = answer(root) as [unknown, unknown];
    second = y;
    took.set(f, performance.now() - t0);
    return x;
  } finally { inBoth = false; plan = null; }
}
export const bothSecond = (): unknown => second;
// Whether two calls go to bothPure: where they may be shared out, or a
// probe or a level run again is waiting for them.
export const bothOn = (): boolean => plan !== null || (!inBoth && !inJob && canShare() && isMain());

// A map of a function that only computes (C42): its items in runs, as
// many as a together's branches would be worth sharing. A map is often
// small and called often (a vector's parts), so each call site keeps what
// an item took the last time, and a map that would take under a
// millisecond by that is the compiled one (map.worth, scalar.ts).
const RUNS = 32, perItem: number[] = [];
// Whether a site has a kernel and the page a GPU to run it: a map held there
// (`GPU close`) needs no workers, which the editor's preview has none of.
const gpuHere = (site: number): boolean => !!gpuSites[site] && !!(globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu;
// The sites held on the GPU though their kernels are only close (G12): what a
// person asked for because the CPU is too slow for it. With no GPU after all
// (no WebGPU, or no adapter), such a map runs here only where it is quick: a
// liquid of 32,768 grains held the page's thread for minutes a frame, and its
// smaller tanks couldn't be picked (I9006). Timed by its quickest item in the
// first few milliseconds, since the first ones run before the code is warm,
// and out of any budget. One that would take longer stops its handler with
// the reason (html.ts shows it), and so does a longer list there after.
let closeSites: ReadonlySet<number> = new Set();
const CLOSE_MS = 100, TIMED_MS = 10;
const refusedHere = new Map<number, { n: number; why: NeedsGpu }>();
const quickHere = (items: unknown[], f: Fn, site: number): void => {
  const was = refusedHere.get(site);
  if (was && items.length >= was.n) throw was.why;
  const left = stepsLeft(), t0 = performance.now();
  let least = Infinity;
  for (let i = 0, t = t0; i < items.length && t - t0 < TIMED_MS; i++) {
    f(items[i]);
    if (left !== null) setStepsLeft(left);
    const now = performance.now();
    least = Math.min(least, now - t);
    t = now;
  }
  const ms = least * items.length;
  if (items.length === 0 || ms <= CLOSE_MS) { refusedHere.delete(site); return; }
  const why = new NeedsGpu(`This needs WebGPU, which this browser doesn't give: without it one step over ${items.length.toLocaleString("en")} items would take about ${ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`}.`);
  refusedHere.set(site, { n: items.length, why });
  throw why;
};
// How many maps and folds offered to the workers this one runs inside of, on
// this thread. Far inside it isn't offered (I3038): a map whose function maps
// what it is given (JSON printed, a list in a list) took the runtime's path
// at every level, which has no copy that keeps its calls on the heap
// (core-js.ts gens), and lists nested 1,500 deep overflowed the stack. What
// is there to share is shared at the first levels.
let inside = 0;
const INSIDE = 8;
const within = <T>(go: () => T): T => { inside++; try { return go(); } finally { inside--; } };
// Whether a map is worth sharing: never met, or as many items as would
// take a millisecond by the last measure, counted no further than that.
export function mapWorth(xs: unknown, site: number, always?: boolean): boolean {
  // A list the runtime reads (an array, or cons cells): anything else stays compiled.
  // A list kept on the GPU goes to its kernel (G13b).
  if (isGpuItems(xs)) return true;
  if (inside > INSIDE) return false;
  if (!(canShare() || web || (always && (gpuHere(site) || closeSites.has(site)))) || !(xs instanceof ArrayView || (xs as { tag?: unknown })?.tag === CONS || (xs as { tag?: unknown })?.tag === NIL)) return false;
  const est = perItem[site];
  if (est === undefined || always) return true;
  if (est === 0) return false;
  const enough = 1 / est;
  if (xs instanceof ArrayView) return xs.n >= enough;
  let n = 0;
  for (let c = xs as { tag: unknown; fields: unknown[]; f1?: unknown }; c.tag === CONS && n < enough; c = (c.f1 ?? c.fields[1]) as typeof c) n++;
  return n >= enough;
}
// With `keep`, the items whose test passed (C43), each run's in order.
const run = (items: unknown[], f: Fn, keep?: boolean): unknown[] => (keep ? items.filter((x) => f(x)) : items.map((x) => f(x)));
// `cut`: how many runs its items are cut into, where the program's
// choices hold it (L280e).
export function mapPure(xs: unknown, f: Fn, site: number, keep?: boolean, always?: boolean, cut = RUNS): unknown {
  if (!canShare()) return mapInOrder(xs, f, keep);
  const items = itemsOf(xs), size = Math.max(1, Math.ceil(items.length / cut)), n = Math.ceil(items.length / size), t0 = performance.now();
  const runs = within(() => shared(n, (i) => run(items.slice(i * size, (i + 1) * size), f, keep), () => {
    const g = encode(f, names!), es = g === NO ? NO : encodeItems(items);
    return es === NO ? NO : { f: g, items: es, size, keep };
  }, (f as Closure).code, always));
  perItem[site] = (performance.now() - t0) / Math.max(1, items.length);
  return sameKind(xs, (runs as unknown[][]).flat());
}
// A map in order, under a budget.
export const mapInOrder = (xs: unknown, f: Fn, keep?: boolean): unknown => sameKind(xs, run(itemsOf(xs), f, keep));

// A fold of a list adding an Int for each item, worked out by a function
// that only computes, or keeping the largest or the smallest (C42): the
// items from the last, as the fold in turn meets them, so that an abort is
// the one it meets first, each run's Ints put together, then the runs',
// then the empty list's Int z. Int addition and comparing are exact, so
// the answer is the fold's.
// A record of Ints (C42d) is put together field by field by the compiled
// function `join` (how "with"), each field's added or compared.
type FoldHow = "add" | "max" | "min" | "with";
const both = (how: FoldHow, join?: Fn) => (a: Int, b: Int): Int => (how === "with" ? (join as unknown as (x: Int, y: Int) => Int)(a, b) : how === "add" ? add(a, b) : how === "max" ? (b > a ? b : a) : (b < a ? b : a));
const together = (items: unknown[], f: Fn, how: FoldHow, join?: Fn): Int => { const by = both(how, join); let s = f(items[0]) as Int; for (let i = 1; i < items.length; i++) s = by(s, f(items[i]) as Int); return s; };
export function foldPure(xs: unknown, f: Fn, z: Int, how: FoldHow, site: number, join?: Fn, always?: boolean, cut = RUNS): Int {
  if (!canShare()) return foldInOrder(xs, f, z, how, join);
  const items = itemsOf(xs).reverse();
  if (!items.length) return z;
  const size = Math.max(1, Math.ceil(items.length / cut)), n = Math.ceil(items.length / size), t0 = performance.now();
  const runs = within(() => shared(n, (i) => together(items.slice(i * size, (i + 1) * size), f, how, join), () => {
    const g = encode(f, names!), j = join ? encode(join, names!) : undefined, es = g === NO || j === NO ? NO : encodeItems(items);
    return es === NO ? NO : { f: g, items: es, size, fold: how, ...(j ? { join: j } : {}) };
  }, (f as Closure).code, always));
  perItem[site] = (performance.now() - t0) / Math.max(1, items.length);
  return (runs as Int[]).reduce(both(how, join), z);
}
export const foldInOrder = (xs: unknown, f: Fn, z: Int, how: FoldHow, join?: Fn): Int => { const items = itemsOf(xs).reverse(); return items.length ? both(how, join)(z, together(items, f, how, join)) : z; };

// all pass and any pass of a test that only computes (C43): a run's first
// item that decides (fails the test for all, passes it for any), or -1.
// A run past one that decided stops between items (stop), its value then
// never read.
const deciding = (items: unknown[], f: Fn, any: boolean, stop?: () => boolean): number => { for (let i = 0; i < items.length; i++) { if (!f(items[i]) === !any) return i; if (stop?.()) return -1; } return -1; };
// The index of the first item that decides, or -1, and the item: in turn,
// no further along the list than that (GR2: the whole of it was made an
// array first, at every call).
function firstAlong(xs: unknown, f: Fn, any: boolean): [number, unknown] {
  if (xs instanceof ArrayView) { for (let i = 0; i < xs.n; i++) { const x = xs.buf.items[xs.start + i]; if (!f(x) === !any) return [i, x]; } return [-1, undefined]; }
  let i = 0;
  for (let c = xs as { tag: unknown; fields: unknown[]; f0?: unknown; f1?: unknown }; c.tag === CONS; c = (c.f1 ?? c.fields[1]) as typeof c, i++) { const x = c.f0 ?? c.fields[0]; if (!f(x) === !any) return [i, x]; }
  return [-1, undefined];
}
// Whether a site's searches run here in turn, its items worth no sharing.
// As far as mapWorth goes too, from then on: the compiled loop.
const inTurnHere = (f: Fn, site: number, always?: boolean): boolean => { const q = !always && quick.has((f as Closure).code); if (q) perItem[site] = 0; return q; };
// The index of the first item that decides, or -1.
function firstDeciding(xs: unknown, f: Fn, site: number, any: boolean, always?: boolean, cut = RUNS): number {
  const items = itemsOf(xs), size = Math.max(1, Math.ceil(items.length / cut)), n = Math.ceil(items.length / size), t0 = performance.now();
  const runs = sharedUntil(n, (i, stop) => deciding(items.slice(i * size, (i + 1) * size), f, any, stop), () => {
    const g = encode(f, names!), es = g === NO ? NO : encodeItems(items);
    return es === NO ? NO : { f: g, items: es, size, until: any ? "any" : "all" };
  }, (f as Closure).code, always);
  const last = runs[runs.length - 1];
  if (last instanceof Thrown) throw last.e;
  // A measure only of a test that ran through: one that stopped early says little of the next.
  if (!((last as number) >= 0)) { perItem[site] = (performance.now() - t0) / Math.max(1, items.length); return -1; }
  return (runs.length - 1) * size + (last as number);
}
export function testPure(xs: unknown, f: Fn, site: number, any: boolean, always?: boolean, runs?: number): boolean {
  if (!canShare() || inTurnHere(f, site, always)) return testInOrder(xs, f, any);
  const found = firstDeciding(xs, f, site, any, always, runs) >= 0;
  return any ? found : !found;
}
export const testInOrder = (xs: unknown, f: Fn, any: boolean): boolean => firstAlong(xs, f, any)[0] >= 0 === any;

// first where of a test that only computes and ends (C43): the first item
// that passes, as a list of it or of none in the input's kind, which the
// compiled first where then takes its answer from.
export function firstPure(xs: unknown, f: Fn, site: number, always?: boolean, runs?: number): unknown {
  if (!canShare() || inTurnHere(f, site, always)) return firstInOrder(xs, f);
  const i = firstDeciding(xs, f, site, true, always, runs);
  return sameKind(xs, i < 0 ? [] : [itemsOf(xs)[i]]);
}
export const firstInOrder = (xs: unknown, f: Fn): unknown => { const [i, x] = firstAlong(xs, f, true); return sameKind(xs, i < 0 ? [] : [x]); };

// A count of a search that only computes (C43): the search run in
// pieces, each keeping some items of its first two choices
// (choose.split), so its answers are the ones the whole search gives with
// those items, and their answers in order are the whole search's. The
// first piece runs here and says how many items the first choice has, and
// the second in it; the others are shared out (C43g deeper splits).
// The items a piece keeps at its next choice, [lo, hi), and at the one
// after; seen and seen2 how many the first two had.
let split = -1, splitHi = -1, split2 = -1, split2Hi = -1, seen = -1, seen2 = -1;
export function chooseSplit(l: unknown): unknown {
  if (split < 0) return l;
  const items = itemsOf(l), lo = split, hi = splitHi;
  split = split2; splitHi = split2Hi; split2 = -1; split2Hi = -1;
  if (seen < 0) seen = items.length; else seen2 = items.length;
  return sameKind(l, items.slice(lo, hi));
}
// A choice over a range's n items (range-choices.ts, C207s): its next
// item plus its end times 2^26, as range.of makes it, and split as above.
export function rangeSplit(n: number): number {
  if (split < 0) return n * 2 ** 26;
  const lo = Math.min(split, n), hi = Math.min(splitHi, n);
  split = split2; splitHi = split2Hi; split2 = -1; split2Hi = -1;
  if (seen < 0) seen = n; else seen2 = n;
  return hi * 2 ** 26 + lo;
}
// A search inside the one split: its choices whole, then the split as it was.
export const splitHold = (): unknown => { const j = [split, splitHi]; split = -1; return j; };
export const splitGive = (j: unknown): void => { [split, splitHi] = j as number[]; };
// How a search's answers are counted, gathered (in an array), or its first
// found (an array of it, or empty), given by core-rt.ts, which has FAIL.
type How = "count" | "all" | "first";
type Runs = Record<How, (search: unknown) => unknown>;
let runs: Runs = { count: () => 0, all: () => [], first: () => [] };
export const searchesBy = (r: Runs): void => { runs = r; };
// A piece: the first choice's items [a, b), the second's [c, d), or the
// whole search (null); the split of a search this one is inside kept for it.
type Piece = [number, number, number, number] | null;
function answers(search: unknown, p: Piece, how: How): unknown {
  const held = [split, splitHi, split2, split2Hi];
  [split, splitHi, split2, split2Hi] = p ?? [-1, -1, -1, -1];
  try { const v = runs[how](search); return how === "count" ? v : arrayOf(v as unknown[]); } finally { [split, splitHi, split2, split2Hi] = held; }
}
// The first piece: the first choice's first item, and the second's.
const FIRST: Piece = [0, 1, 0, 1];
// The pieces after it, for k items at the first choice and m at the
// second: one for each pair while the pairs are few (PAIRS); else some
// GROUPS of them, each `a` items of the first choice, or one of its items
// and `b` of the second's. Each piece makes both lists again, so a piece a
// pair took k * m * (k + m) steps: 2,000 items by 2,000 ran for minutes (I9071).
interface Plan { m: number; a: number; b: number; n: number }
const PAIRS = 256, GROUPS = 64;
export function planOf(k: number, m: number): Plan {
  if (k * m <= PAIRS) return { m, a: 1, b: 1, n: k * m - 1 };
  if (k < GROUPS) {
    const b = Math.ceil(m / Math.ceil(GROUPS / k));
    return { m, a: 1, b, n: k * Math.ceil(m / b) - (b > 1 ? 0 : 1) };
  }
  const a = Math.ceil(k / GROUPS);
  return { m, a, b: Infinity, n: (m > 1 ? 1 : 0) + Math.ceil((k - 1) / a) };
}
// Piece u of them, in the answers' order. The last items of a second
// choice go to its last piece, as it may have more than the first had.
export function piece(u: number, { m, a, b }: Plan): [number, number, number, number] {
  if (b === Infinity) {
    if (m > 1 && u-- === 0) return [0, 1, 1, Infinity];
    return [1 + u * a, 1 + (u + 1) * a, 0, Infinity];
  }
  const ways = Math.ceil(m / b), p = b > 1 ? u : u + 1, i = Math.floor(p / ways), j = p % ways;
  return [i, i + 1, i === 0 && j === 0 ? 1 : j * b, j === ways - 1 ? Infinity : (j + 1) * b];
}
// count's number, all's answers or first's (one or none), as an array.
export function searchPure(search: unknown, site: number, how: How, always?: boolean): unknown {
  // A search inside a piece of another (a first in an all's body) leaves
  // that one's counts as they were, its own pieces' too (I829).
  const outer = [seen, seen2];
  try { return searchPieces(search, site, how, always); } finally { [seen, seen2] = outer; }
}
function searchPieces(search: unknown, site: number, how: How, always?: boolean): unknown {
  const out = (v: unknown) => (how === "count" ? v : itemsOf(v));
  if (!canShare()) return out(answers(search, null, how));
  const outer = [seen, seen2];
  let first: unknown, k: number, m: number;
  seen = -1; seen2 = -1;
  try { first = answers(search, FIRST, how); k = seen; m = seen2; } finally { [seen, seen2] = outer; }
  // With one item or none at the second, that piece already had all of them.
  m = Math.max(1, m);
  if (k <= 1 && m <= 1 || (how === "first" && decides(first))) return out(first);
  const plan = planOf(Math.max(1, k), m), n = plan.n, t0 = performance.now(), send = () => { const g = encode(search, names!); return g === NO ? NO : { search: g, how, plan, ...(how === "first" ? { until: "first" as const } : {}) }; };
  const rest = how === "first" ? sharedUntil(n, (i) => answers(search, piece(i, plan), how), send, (search as Closure).code, always) : shared(n, (i) => answers(search, piece(i, plan), how), send, (search as Closure).code, always);
  perItem[site] = (performance.now() - t0) / n;
  if (how === "first") { const found = rest[rest.length - 1]; if (found instanceof Thrown) throw found.e; return found instanceof ArrayView && decides(found) ? itemsOf(found) : []; }
  return how === "all" ? [first, ...rest].flatMap((a) => itemsOf(a)) : rest.reduce((a: number, b) => a + (b as number), first as number);
}

// A map on a page's workers (C61 c′): a browser has no worker_threads,
// and the site no shared memory (GitHub Pages can't set the headers that
// give SharedArrayBuffer), so the main thread can't wait for workers in
// a call. A map in a page's handler (scalar.ts `map.away`) goes on by the
// rest of the handler instead: its runs are sent by postMessage to
// workers started from the page's own script, the main thread does its
// share, and the handler waits (a Pending held: the page shows nothing
// and takes no other event till the map is done, so nobody can tell it
// from the map run in turn). Its answer and its aborts are the map's in
// order, as `shared` gives them.
interface Web { script: string; workers: Worker[] | null }
let web: Web | undefined;
// Given by a page's script before its main (core-page.ts): its own text,
// which each worker runs, and its functions by name.
export function pageBranches(script: string | undefined, fns: Record<string, Fn>, closure: Module["closure"], Aborted: Module["Aborted"], workers?: number): void {
  mod = { url: "", fns, closure, Aborted };
  if (workers !== undefined) webHeld = workers;
  names = new Map(Object.entries(fns).map(([k, f]) => [f, k]));
  if (script !== undefined && typeof Worker === "function" && typeof Blob === "function") web = { script, workers: null };
}
const inPageWorker = () => typeof (globalThis as { document?: unknown }).document === "undefined" && typeof (globalThis as { importScripts?: unknown }).importScripts === "function";
// In a page's worker: answer each run sent, and say so (true: the script
// draws no page). A run is a map's items from i * size, or a search's piece.
export function pageWorker(): boolean {
  if (!inPageWorker() || !mod) return false;
  const self = globalThis as unknown as { onmessage: ((e: { data: WebJob }) => void) | null; postMessage(m: unknown): void };
  self.onmessage = ({ data: m }) => {
    const f = dec(m.f);
    for (const [i, xs] of m.runs) {
      let out: WebAnswer;
      const used = { n: 0 };
      try {
        const u = m.steps === null ? webUnit(m, f, xs) : counted(m.steps, () => webUnit(m, f, xs), used);
        const v = encode(u, names!);
        out = v === NO ? { job: m.job, i, again: true } : { job: m.job, i, v };
      } catch (e) {
        const reason = e instanceof mod!.Aborted ? encode((e as { reason: unknown }).reason, names!) : NO;
        out = e instanceof OutOfSteps ? { job: m.job, i, out: true } : reason !== NO ? { job: m.job, i, abort: reason, esc: (e as { esc: number }).esc } : { job: m.job, i, again: true };
      }
      self.postMessage({ ...out, used: used.n });
    }
  };
  return true;
}
interface WebJob { job: number; f: unknown; join?: unknown; runs: [number, unknown][]; how: AwayHow | How; plan?: Plan; steps: number | null }
// A run's answer, with the steps it spent under a page's budget; `out`: it ran out.
type WebAnswer = Answer & { used?: number; out?: true };
let webHeld: number | undefined;
const webSize = () => webHeld ?? Math.max(0, Math.min(7, ((globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator?.hardwareConcurrency ?? 1) - 1));
function startWeb(w: Web): Worker[] {
  const url = URL.createObjectURL(new Blob([w.script], { type: "text/javascript" }));
  const out: Worker[] = [];
  try { for (let i = 0, n = webSize(); i < n; i++) out.push(new Worker(url)); } catch { /* a page that may not start workers */ }
  return out;
}
// What a job on the page's workers is: a map, a keep, or a fold of the
// items' Ints (added, or the largest or smallest kept) from z.
type AwayHow = "map" | "keep" | FoldHow;
const isFold = (how: AwayHow): how is FoldHow => how !== "map" && how !== "keep";
// A run of the job's items here: a map's or keep's items, or a fold's Int.
const unitOf = (items: unknown[], f: Fn, how: AwayHow, join?: Fn): unknown => (isFold(how) ? together(items, f, how, join) : run(items, f, how === "keep"));
// A run of a job sent to a worker: a map's items, or a search's piece.
const webUnit = (m: WebJob, f: unknown, x: unknown): unknown => (m.how === "count" || m.how === "all" || m.how === "first" ? answers(f, piece(x as number, m.plan!), m.how) : unitOf((x as unknown[]).map(dec), f as Fn, m.how, m.join === undefined ? undefined : dec(m.join) as Fn));
// The map of xs by f, given to k: on the page's workers where there are
// any and the map is worth them, else here and at once.
// A record of Ints's fold (how "with", C42g) is put together by join.
// `on`: where the page's choices hold it (L280h): its workers from the
// first items, or the GPU where this site has a kernel and the browser
// WebGPU, whatever either took the last time.
// A list kept on the GPU read back (G13b), then given on.
function backThen(g: GpuItems, then: (list: unknown) => unknown): unknown {
  let got: unknown[] = [];
  const p = new Pending(g.items().then((xs) => { got = xs; }), "the GPU's items", false);
  p.resume = () => [then(toList(got as never[]))];
  p.hold = true;
  throw p;
}
export function mapAway(xs: unknown, f: Fn, fuel: unknown, site: number, how: AwayHow, z: unknown, join: Fn | undefined, k: (v: unknown) => unknown, on?: "workers" | "GPU", cut = RUNS): unknown {
  const unbudgeted = fuel === Infinity || fuel === undefined;
  // A list kept on the GPU (G13b): its kernel takes its buffer, its
  // answers kept there too while the frames draw with WebGPU; where that
  // can't be, its items come back and the map is as any other's.
  // And one its function captured (G32), where the kernel can't take it.
  const kept = (f as Closure).caps?.findIndex(isGpuItems) ?? -1;
  if (kept >= 0 && !(how === "map" && gpuSites[site]?.words?.list?.cap === kept && isGpuItems(xs))) return backThen((f as Closure).caps[kept] as GpuItems, (list) => { (f as Closure).caps[kept] = list; return mapAway(xs, f, fuel, site, how, z, join, k, on, cut); });
  if (isGpuItems(xs)) {
    const m = gpuSites[site], c = m?.words && how === "map" ? capWords(f, m.words.caps) : null;
    if (c) return gpuMap(xs, c, f, site, (vs) => k(toList(vs as never[])), (its) => k(mapInOrder(toList(its as never[]), f, false)), undefined, m.resident ? k : undefined);
    return backThen(xs, (list) => mapAway(list, f, fuel, site, how, z, join, k, on, cut));
  }
  const inTurn = () => (isFold(how) ? foldInOrder(xs, f, z as Int, how, join) : mapInOrder(xs, f, how === "keep"));
  if (canShare()) return k(!unbudgeted ? inTurn() : isFold(how) ? foldPure(xs, f, z as Int, how, site, join, false, cut) : mapPure(xs, f, site, how === "keep", false, cut));
  const w = web;
  const close = on === "GPU" && closeSites.has(site);
  if (!(w || close || (on === "GPU" && gpuHere(site))) || !unbudgeted) return k(inTurn());
  // A fold's items from the last, as the fold in turn meets them.
  const items = isFold(how) ? itemsOf(xs).reverse() : itemsOf(xs), t0 = performance.now();
  // A map whose answers can stay on the GPU (G13b), never timed: its
  // first SAMPLE items are timed here and it goes by them. Its whole
  // first run here, timed, was the page's start stall (376 ms at
  // 2,000,000 drops on Ersagun's GPU); its items are pure, so the sample's
  // answers are simply dropped. A map held there (`on`) needs no sample:
  // where each item reads the whole list it is most of a page's steps.
  if (perItem[site] === undefined && how === "map" && on === undefined && gpuSites[site]?.resident && items.length >= GPU_ITEMS && (globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu) {
    const s = performance.now();
    run(items.slice(0, SAMPLE), f, false);
    perItem[site] = (performance.now() - s) / SAMPLE;
  }
  // On the GPU (C61 d′), where this site has a kernel and it pays.
  // A fold's Ints added or kept there too (C42f), the empty list's last.
  // A record of Ints's (C42g) each field's, given back as a record like z.
  if (on === "GPU" ? gpuHere(site) : on !== "workers" && gpuWorth(site, items.length)) {
    const m = gpuSites[site], ids = how === "with" ? m.hows?.map((h) => IDENTITY[h]) : isFold(how) ? [IDENTITY[how]] : [];
    const a = m.words ? wordsOf(items, m.words.item) : int32s(items), c = m.words ? capWords(f, m.words.caps) : ids && capsOf(f, m, ids);
    if (a && c) return gpuMap({ items, words: a }, c, f, site, isFold(how) ? (vs) => k((vs as Int[]).reduce(both(how, join), z as Int)) : (vs) => k(sameKind(xs, vs)), () => k(inTurn()), how === "with" ? z : undefined, m.resident && how === "map" ? k : undefined);
  }
  if (close && !gpuHere(site)) { quickHere(items, f, site); return k(inTurn()); }
  if (!w) return k(inTurn());
  // Held on the workers: started now, for these items.
  if (on === "workers") w.workers ??= startWeb(w);
  // Before there are workers: here, timed, and workers started for the next.
  if (!w.workers) {
    const v = inTurn();
    perItem[site] = (performance.now() - t0) / Math.max(1, items.length);
    if (performance.now() - t0 > WORTH) w.workers = startWeb(w);
    return k(v);
  }
  if (!w.workers.length || !items.length) return k(inTurn());
  const g = encode(f, names!), j = join ? encode(join, names!) : undefined, es = g === NO || j === NO ? [NO] : items.map((x) => encode(x, names!));
  if (es.includes(NO)) return k(inTurn());
  const size = Math.max(1, Math.ceil(items.length / cut)), n = Math.ceil(items.length / size);
  return awayRuns(w.workers, n, { f: g, how, ...(j ? { join: j } : {}) }, (i) => es.slice(i * size, (i + 1) * size), (i) => unitOf(items.slice(i * size, (i + 1) * size), f, how, join), (values) => {
    perItem[site] = (performance.now() - t0) / Math.max(1, items.length);
    return k(isFold(how) ? (values as Int[]).reduce(both(how, join), z as Int) : sameKind(xs, (values as unknown[][]).flat()));
  }, () => { setStepsLeft(-1); throw new OutOfSteps(); });
}

// A page's maps on the GPU (C61 d′, gpu-maps.ts): each site's kernel,
// and what an item took there and on the CPU, to keep the quicker.
// `words` (G12): a map or keep of records, each leaf a 4-byte word.
type Leaf = { path: number[]; kind: "f32" | "i32" | "bool" };
interface GpuMap { close?: string; how: "map" | "keep" | "add" | "max" | "min" | "with"; result: "int" | "bool" | "words"; wgsl: string; caps: ("int" | "bool")[]; hows?: ("add" | "max" | "min")[]; words?: { item: Leaf[]; caps: Leaf[][]; out: Leaf[]; list?: { cap: number; item: Leaf[]; grid?: { cap: number; as: number; keeps?: true } } }; resident?: true; made?: true; pool?: number; sure?: true }
// A fold's kernel is its item's arm, given the rest's Int as the join's
// identity, first among what it captured (C42f, gpu-maps.ts); a record
// of Ints's each field's (C42g).
const IDENTITY = { add: 0, max: -2147483648, min: 2147483647 } as const;
let gpuSites: Record<number, GpuMap> = {};
const gpuPerItem: number[] = [];
export function pageGpu(sites: Record<number, GpuMap>): void {
  gpuSites = sites;
  closeSites = new Set(Object.entries(sites).filter(([, m]) => m.close).map(([s]) => Number(s)));
  refusedHere.clear();
  // A map whose answers stay on the GPU (G13b) is made for it: its
  // pipeline is asked for now, as the page loads, not at its first run
  // (rain's took 750 ms from its first tick, the first frame waiting on it).
  if (typeof document === "undefined" || !(globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu) return;
  for (const [site, m] of Object.entries(sites)) if (m.resident) void gpuOf().then((g) => { if (g) { pipeOf(g, Number(site), m.wgsl); passesOf(g, Number(site), m); } });
}
// `done`: the pipelines made, by site; `sure`: the sites whose kernel can't
// give an item back and spends no steps (gpu-maps.ts `sure`), once a run
// of theirs went through (G27a1).
type Gpu = { dev: GPUDeviceLike; pipes: Map<number | string, Promise<unknown>>; ready: Set<number>; spare: Map<string, GpuBuf[]>; done: Map<number | string, { getBindGroupLayout(i: number): unknown }>; sure: Set<number>; ahead: number; going: boolean; filed?: { of: WeakRef<GpuItems>; as: number; grid: GpuBuf }; laid?: { n: number; order: GpuBuf; age: number } };
// What of WebGPU this uses, typed loosely (the compiler has no DOM types).
type GPUDeviceLike = { pushErrorScope(f: string): void; popErrorScope(): Promise<unknown>; createBuffer(d: object): GpuBuf; createShaderModule(d: object): unknown; createComputePipelineAsync(d: object): Promise<{ getBindGroupLayout(i: number): unknown }>; createBindGroup(d: object): unknown; createCommandEncoder(): { beginComputePass(): { setPipeline(p: unknown): void; setBindGroup(i: number, g: unknown): void; dispatchWorkgroups(x: number, y: number): void; end(): void }; copyBufferToBuffer(a: GpuBuf, ao: number, b: GpuBuf, bo: number, n: number): void; clearBuffer(b: GpuBuf): void; finish(): unknown }; queue: { writeBuffer(b: GpuBuf, o: number, d: ArrayBufferView): void; submit(c: unknown[]): void; onSubmittedWorkDone(): Promise<void> } };
type GpuBuf = { mapAsync(m: number): Promise<void>; getMappedRange(): ArrayBuffer; unmap(): void; destroy(): void };
let gpu: Promise<Gpu | null> | undefined, gpuNow: Gpu | null = null;
// The page's one device, its frames' too (gpu-device.ts, G13); in hand
// once it came (gpuNow).
const gpuOf = (): Promise<Gpu | null> => (gpu ??= (async () => {
  const dev = await pageDevice<GPUDeviceLike>();
  return (gpuNow = dev ? { dev, pipes: new Map(), ready: new Set(), spare: new Map(), done: new Map(), sure: new Set(), ahead: 0, going: false } : null);
})());
// A kernel's pipeline, asked for once; in hand once made (done).
const pipeOf = (g: Gpu, key: number | string, code: string, entryPoint = "lab_main"): Promise<unknown> => {
  if (!g.pipes.has(key)) {
    const p = g.dev.createComputePipelineAsync({ layout: "auto", compute: { module: g.dev.createShaderModule({ code }), entryPoint } });
    g.pipes.set(key, p);
    void p.then((x) => { g.done.set(key, x); }, () => undefined);
  }
  return g.pipes.get(key)!;
};
// The buffers a site's runs use, made once (G27b): each run takes what it
// needs from what waits, of its size and use, and gives it back when done;
// a kept list's when no cell holds it (gpu-device.ts GpuItems). At most
// two of a kind wait; another is destroyed.
const kinds = new WeakMap<GpuBuf, string>();
function bufferOf(g: Gpu, site: number, size: number, usage: number): GpuBuf {
  const kind = `${site} ${size} ${usage}`, b = g.spare.get(kind)?.pop();
  if (b) return b;
  const made = g.dev.createBuffer({ size, usage });
  kinds.set(made, kind);
  return made;
}
function returned(g: Gpu, b: GpuBuf): void {
  const kind = kinds.get(b), waiting = kind === undefined ? undefined : g.spare.get(kind) ?? [];
  if (!waiting || waiting.length >= 2) { b.destroy(); return; }
  waiting.push(b);
  g.spare.set(kind!, waiting);
}
// WebGPU's usage flags, as numbers (GPUBufferUsage, GPUMapMode).
const STORAGE = 0x80, COPY_SRC = 0x4, COPY_DST = 0x8, UNIFORM = 0x40, MAP_READ = 0x1;
// The items as i32s, where each is an Int that fits.
function int32s(items: unknown[]): Int32Array | null {
  const a = new Int32Array(items.length);
  for (let i = 0; i < items.length; i++) { const x = items[i]; if (typeof x !== "number" || (x | 0) !== x) return null; a[i] = x; }
  return a;
}
// A leaf of a value: its fields along the path, a compiled record's fK
// or the evaluator's fields[K]. The names are made once: made at each
// read, packing 2 million drops spent half a second making and looking up
// names.
const FIELD_NAMES: string[] = [];
const fieldName = (k: number) => FIELD_NAMES[k] ??= `f${k}`;
const leafOf = (v: unknown, path: number[]): unknown => {
  // A Float32 in compiled code is its number (C373): the path's step into
  // its field is the number itself.
  for (const k of path) { if (typeof v !== "object" || v === null) return v; const r = v as { fields?: unknown[] } & Record<string, unknown>; v = r[fieldName(k)] ?? r.fields?.[k]; }
  return v;
};
// Values as words, a leaf each (G12): a Float32 an f32, an Int an i32
// where it fits, a Bool 1 or 0. Null where one isn't what the kernel takes.
function wordsOf(values: unknown[], leaves: Leaf[]): Uint32Array | null {
  const w = new Uint32Array(Math.max(1, values.length * leaves.length)), f = new Float32Array(w.buffer), n = new Int32Array(w.buffer), k = leaves.length;
  for (let i = 0; i < values.length; i++) {
    for (let j = 0; j < k; j++) {
      const l = leaves[j], x = leafOf(values[i], l.path);
      if (l.kind === "f32") { if (typeof x !== "number") return null; f[i * k + j] = x; }
      else if (l.kind === "i32") { if (typeof x !== "number" || (x | 0) !== x) return null; n[i * k + j] = x; }
      else w[i * k + j] = x === true || (x as { tag?: unknown } | null)?.tag === TRUE ? 1 : 0;
    }
  }
  return w;
}
// What a function captured as words, each capture's leaves after another's.
function capWords(f: Fn, caps: Leaf[][]): Uint32Array | null {
  const cs = (f as Closure).caps ?? [];
  if (cs.length !== caps.length) return null;
  const parts = cs.map((c, j) => wordsOf([c], caps[j]));
  if (parts.some((p) => !p)) return null;
  const out = new Uint32Array(Math.max(1, caps.reduce((a, c) => a + c.length, 0)));
  let at = 0;
  parts.forEach((p, j) => { out.set(p!.subarray(0, caps[j].length), at); at += caps[j].length; });
  return out;
}
// A value made like `like`, its leaves the words (G12): each record along
// the leaves' paths made again of its class, the rest kept.
function madeLike(like: unknown, leaves: Leaf[], words: Uint32Array, at: number, depth = 0): unknown {
  // A Float32 compiled code holds as its number (C373): its one leaf.
  if (leaves.length === 1 && (leaves[0].path.length === depth || (typeof like === "number" && leaves[0].path.length === depth + 1))) {
    const w = words[at], l = leaves[0];
    return l.kind === "f32" ? new Float32Array(new Uint32Array([w]).buffer)[0] : l.kind === "i32" ? w | 0 : w === 1;
  }
  const r = like as { fields?: unknown[] } & Record<string, unknown>, fs: unknown[] = [];
  const count = Object.prototype.hasOwnProperty.call(r, "fields") ? r.fields!.length : Object.keys(r).filter((x) => /^f\d+$/.test(x)).length;
  for (let k = 0; k < count; k++) fs.push(r[`f${k}`] ?? r.fields?.[k]);
  for (let k = 0, j = 0; k < count; k++) {
    const mine: Leaf[] = [];
    const start = j;
    while (j < leaves.length && leaves[j].path[depth] === k) mine.push(leaves[j++]);
    if (mine.length) fs[k] = madeLike(fs[k], mine, words, at + start, depth + 1);
  }
  return recordLike(like, fs);
}
// What the function captured, as i32s (a Bool 0 or 1), where each is
// what the kernel takes.
function capsOf(f: Fn, m: GpuMap, first: number[]): Int32Array | null {
  const caps = [...first, ...((f as Closure).caps ?? [])];
  if (caps.length !== m.caps.length) return null;
  const a = new Int32Array(Math.max(1, caps.length));
  for (let j = 0; j < caps.length; j++) {
    const x = caps[j];
    if (m.caps[j] === "bool") { if (typeof x !== "boolean") return null; a[j] = x ? 1 : 0; }
    else { if (typeof x !== "number" || (x | 0) !== x) return null; a[j] = x; }
  }
  return a;
}
// A record of the type of r, of these fields: as compiled JavaScript
// makes it (core-js.ts, a class of fields f0, f1, …), or as the runtime's
// data, fields and all.
function recordLike(r: unknown, fields: unknown[]): unknown {
  if (Object.prototype.hasOwnProperty.call(r, "fields")) return Object.assign(Object.create(Object.getPrototypeOf(r)), r, { fields });
  return new (r as { constructor: new (...a: unknown[]) => unknown }).constructor(...fields);
}
// Whether this site's map goes to the GPU now: one that took over 5 ms
// and had 1,000 items on the CPU tries it once, and keeps it while it is
// the quicker. Finding 4 said 20 ms and 10,000 items, but a handler's
// million steps take the CPU about 9 ms (collatz below 9000), so a map
// that big never comes.
const GPU_MS = 5, GPU_ITEMS = 1000, SAMPLE = 256;
function gpuWorth(site: number, n: number): boolean {
  if (!gpuSites[site] || !(globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu) return false;
  const cpu = perItem[site], tried = gpuPerItem[site];
  if (cpu === undefined || n < GPU_ITEMS) return false;
  // A map whose answers stay on the GPU while the frames draw there
  // (G13b) is timed there with its answers brought back and made again,
  // which its next run won't do: it goes as one never tried does.
  return tried === undefined || (gpuSites[site].resident && framesOnGpu()) ? cpu * n > GPU_MS : tried < cpu;
}
// The map or keep on the GPU: each item's answer and steps, an item the
// GPU gave back worked out here, in order; the steps spent from the
// handler's, the run out of them where in order their sum passes it.
// A record's fields (C42g, like: a record of the type) come k to an item.
// `given`: the items, as values and as words, or a list kept on the GPU
// (G13b), its buffer the kernel's items as it is. With `kept`, the
// answers stay on the GPU as such a list, given to kept, where none was
// given back, and the frames draw with WebGPU: then only each item's steps
// come back.
const AHEAD = 2;
// The list a kernel reads beside its items (G32, gpu-lists.ts): its
// buffer, the items' own (`ins`) where it is the list being mapped, a
// kept list's, or its words sent up; and its grid, filed by `file` before
// the kernel's pass. `mine`: the buffers to give back when it is done.
// `grid`: its grid, given back or, for the next map, kept (`filed`).
// `ins`: the kernel's items, where they are its list laid out by place.
interface Listed { n: number; bound: [number, GpuBuf][]; mine: GpuBuf[]; grid?: GpuBuf; ins?: GpuBuf; file(enc: ReturnType<GPUDeviceLike["createCommandEncoder"]>, job: GpuBuf): void }
const PASSES = ["lab_bounds", "lab_size", "lab_clear", "lab_file", "lab_sort", "lab_gather", "lab_count", "lab_up0", "lab_up1", "lab_up2", "lab_down2", "lab_down1", "lab_down0", "lab_place"];
// How many grids are filed before the list is laid out by place anew
// (G36), and the words of the cells' counts and their sums (gpu-lists.ts
// LEVELS).
const LAID = 32, TALLY = 5440 * 64 + 5440 + 128 + 4;
const NO_LIST: Listed = { n: 0, bound: [], mine: [], file: () => undefined };
function listed(g: Gpu, site: number, f: Fn, m: GpuMap, given: { items: unknown[] } | GpuItems, ins: GpuBuf, passes: { getBindGroupLayout(i: number): unknown }[], again = false): Listed | null {
  const l = m.words?.list;
  if (!l) return NO_LIST;
  const { dev } = g, xs = (f as Closure).caps[l.cap], mine: GpuBuf[] = [];
  let b: GpuBuf, n: number;
  if (isGpuItems(xs)) { b = xs === given ? ins : xs.buffer as GpuBuf; n = xs.n; }
  else {
    const items = itemsOf(xs), w = wordsOf(items, l.item);
    if (!w) return null;
    n = items.length;
    b = bufferOf(g, site, w.byteLength, STORAGE | COPY_DST);
    dev.queue.writeBuffer(b, 0, w);
    mine.push(b);
  }
  if (!l.grid) return { n, bound: [[6, b]], mine, file: () => undefined };
  type Bound = [number, { buffer: GpuBuf; offset?: number; size?: number }];
  const at = (binding: number, buffer: GpuBuf): Bound => [binding, { buffer }];
  const pass = (enc: ReturnType<GPUDeviceLike["createCommandEncoder"]>, run: [number, number, Bound[]][]) => {
    const p = enc.beginComputePass();
    for (const [j, groups, bound] of run) {
      p.setPipeline(passes[j]);
      p.setBindGroup(0, dev.createBindGroup({ layout: passes[j].getBindGroupLayout(0), entries: bound.map(([binding, resource]) => ({ binding, resource })) }));
      p.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    }
    p.end();
  };
  const an = Math.ceil(n / 64);
  // Its items laid out by place (G36), where it is the list being mapped
  // and the answers stay here: a copy, by an order kept from run to run.
  let copy: GpuBuf | null = null;
  if (again && xs === given && n) {
    if (g.laid?.n !== n) {
      if (g.laid) returned(g, g.laid.order);
      g.laid = { n, order: bufferOf(g, site, n * 8, STORAGE), age: 0 };
    }
    copy = bufferOf(g, site, n * l.item.length * 4, STORAGE);
    mine.push(copy);
  }
  const order = g.laid?.order, gathered = (job: GpuBuf): [number, number, Bound[]][] => (copy ? [[5, an, [at(3, job), at(6, b), at(11, order!), at(12, copy)]]] : []);
  // The grid the map before this one filed, where it left alone what this
  // list is filed by (G35): not filed again. Kept no longer than the next
  // list filed, whose buffer it may be.
  if (again && g.filed) {
    const { of, as, grid } = g.filed;
    if (as === l.grid.as && of.deref() === xs && copy) return { n, bound: [[6, copy], [7, grid], [11, order!]], mine, ins: copy, file: (enc, job) => pass(enc, gathered(job)) };
    returned(g, grid);
    delete g.filed;
  }
  // A cell an item, as many as the 128 MiB every WebGPU device binds hold.
  // Its items are bound by themselves (gpu-lists.ts), so they start where a
  // binding may, at a multiple of 256 bytes: `cut`.
  const most = Math.floor((134217728 / 4 - 8) / (l.grid.cap + 1)), cells = Math.min(Math.ceil((n + 72) / 64), Math.floor((most + 8) / 64)) * 64 - 8, cut = (8 + cells) * 4;
  const grid = bufferOf(g, site, (8 + cells * (l.grid.cap + 1)) * 4, STORAGE), span = bufferOf(g, site, 48, STORAGE | COPY_DST);
  mine.push(span);
  return { n, bound: [[6, copy ?? b], [7, grid], [11, copy ? order! : grid]], mine, grid, ...(copy ? { ins: copy } : {}), file: (enc, job) => {
    enc.clearBuffer(span);
    const counts: Bound = [8, { buffer: grid, size: cut }], rows: Bound = [10, { buffer: grid, offset: cut }];
    const ac = Math.ceil(cells / 64);
    pass(enc, [[0, an, [at(3, job), at(6, b), at(9, span)]], [1, 1, [at(3, job), at(8, grid), at(9, span)]]]);
    if (copy && g.laid!.age++ % LAID === 0) {
      const tally = bufferOf(g, site, TALLY * 4, STORAGE | COPY_DST), up = [ac, Math.ceil(ac / 64), Math.ceil(ac / 4096)].map((x) => Math.ceil(x / 64));
      mine.push(tally);
      enc.clearBuffer(tally);
      const sums = [at(13, tally)], each = [at(3, job), at(6, b), at(9, span), at(13, tally)];
      pass(enc, [[6, an, each], [7, up[0], sums], [8, up[1], sums], [9, up[2], sums], [10, up[2], sums], [11, up[1], sums], [12, up[0], sums], [13, an, [...each, at(14, order!)]]]);
    }
    pass(enc, [[2, ac, [counts, at(9, span)]], [3, an, [at(3, job), at(6, b), counts, at(9, span), rows]], [4, ac, [at(3, job), counts, at(9, span), rows, at(11, copy ? order! : span)]], ...gathered(job)]);
  } };
}
// Its grid's pipelines, asked for with the kernel's.
const passesOf = (g: Gpu, site: number, m: GpuMap): Promise<unknown>[] => (m.words?.list?.grid ? PASSES.map((e) => pipeOf(g, `${site} ${e}`, m.wgsl, e)) : []);
function gpuMap(given: { items: unknown[]; words: Int32Array | Uint32Array } | GpuItems, caps: Int32Array | Uint32Array, f: Fn, site: number, done: (vs: unknown[]) => unknown, inTurn: (items: unknown[]) => unknown, like?: unknown, kept?: (g: GpuItems) => unknown): unknown {
  // Each item's budget at most 2²⁴, which an f32 counts down exactly; one
  // that takes more is given back.
  const held = isGpuItems(given) ? given : null, m = gpuSites[site], left = stepsLeft(), budget = Math.min(left ?? 16777216, 16777216), n = held ? held.n : (given as { items: unknown[] }).items.length, t0 = performance.now(), k = m.words?.out.length ?? m.hows?.length ?? 1;
  let items: unknown[] | null = held ? null : (given as { items: unknown[] }).items;
  let out: Int32Array | undefined, spent: Float32Array | undefined, stayed: GpuItems | undefined, total = 0, ran = false, setup = 0, again = false;
  // A kernel that can't give an item back and spends no steps, its
  // answers kept (G27a1, GPU-DATA.md): nothing comes back, so the tick
  // goes on at once with them, once a run of it went through.
  const now = gpuNow, ready = now?.done.get(site);
  // At most AHEAD handlers' such runs not yet done on the GPU: past them a
  // tick waits as any does, so ticks never pile work onto a slower GPU. A
  // tick of several runs one after another (a liquid's steps) goes on with
  // them all, however many (`going`).
  if (now && ready && now.sure.has(site) && (now.going || now.ahead < AHEAD) && kept && m.words && framesOnGpu()) {
    const { dev } = now, bytes = Math.max(4, n * 4);
    dev.pushErrorScope("validation");
    let ins: GpuBuf;
    if (held) ins = held.buffer as GpuBuf;
    else { const w = (given as { words: Int32Array | Uint32Array }).words; ins = bufferOf(now, site, Math.max(4, w.byteLength), STORAGE | COPY_DST); dev.queue.writeBuffer(ins, 0, w); }
    const list = listed(now, site, f, m, given, ins, PASSES.flatMap((e) => now.done.get(`${site} ${e}`) ?? []), true)!;
    const outs = bufferOf(now, site, bytes * k, STORAGE | COPY_SRC), steps = bufferOf(now, site, 4, STORAGE | COPY_SRC);
    const capped = bufferOf(now, site, caps.byteLength, STORAGE | COPY_DST), job = bufferOf(now, site, 16, UNIFORM | COPY_DST), sum = bufferOf(now, site, 12, STORAGE | COPY_SRC | COPY_DST);
    dev.queue.writeBuffer(capped, 0, caps);
    const head = new ArrayBuffer(16);
    new Float32Array(head, 0, 1)[0] = budget; new Uint32Array(head, 4, 3).set([n, list.ins ? 2 : 0, list.n]);
    dev.queue.writeBuffer(job, 0, new Uint8Array(head));
    const bound: [number, GpuBuf][] = [[0, list.ins ?? ins], [1, outs], [2, steps], [3, job], ...(m.words.caps.some((c) => c.length) ? [[4, capped] as [number, GpuBuf]] : []), [5, sum], ...list.bound];
    const bg = dev.createBindGroup({ layout: ready.getBindGroupLayout(0), entries: bound.map(([binding, b]) => ({ binding, resource: { buffer: b } })) });
    const enc = dev.createCommandEncoder(), groups = Math.ceil(n / 64);
    enc.clearBuffer(sum);
    list.file(enc, job);
    const p = enc.beginComputePass();
    p.setPipeline(ready); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535)); p.end();
    dev.queue.submit([enc.finish()]);
    if (!now.going) {
      now.going = true;
      now.ahead++;
      queueMicrotask(() => { now.going = false; void dev.queue.onSubmittedWorkDone().then(() => now.ahead--, () => now.ahead--); });
    }
    // The queue runs in order: the next run's writes into these come after.
    for (const b of [job, capped, sum, steps, ...list.mine, ...(held ? [] : [ins])]) returned(now, b);
    const { grid } = list, by = m.words.list?.grid, stays = !!grid && !!by?.keeps && !!held && (f as Closure).caps[m.words.list!.cap] === held;
    if (grid && !stays) returned(now, grid);
    // A mistake shows after the tick went on: said, and the site's later
    // runs wait again.
    void dev.popErrorScope().then((wrong) => { if (wrong) { now.sure.delete(site); console.error(`the GPU's run of a map went wrong: ${(wrong as { message?: string }).message ?? wrong}`); } });
    const first = held ? null : items![0];
    const v = new GpuItems(outs, n, k, async () => readItems(outs, n, k, m.words!.out, first ?? (await held!.items())[0]), (b) => returned(now, b as GpuBuf));
    if (stays) now.filed = { of: new WeakRef(v), as: by!.as, grid: grid! };
    return kept(v);
  }
  // The items here, and the list the function captured (G32), for a run
  // that ends on the CPU.
  const toHere = async (list = true) => {
    if (held) items = await held.items();
    const caps = (f as Closure).caps ?? [];
    if (list) for (let j = 0; j < caps.length; j++) { const c = caps[j]; if (isGpuItems(c)) caps[j] = toList((c === held ? items! : await c.items()) as never[]); }
  };
  // Each item's words in, each answer's out (a record's leaves, G12).
  const answered = (async () => {
    const g = await gpuOf();
    if (!g) return;
    const { dev } = g;
    dev.pushErrorScope("validation");
    // A pipeline is made once: the wait for it isn't the run's, so it
    // isn't counted in what an item takes here, which decides whether
    // the next run comes here or stays on the CPU (on a GPU, rain's 100
    // ms first wait sent 200,000 drops back to the CPU for 3 s).
    const piped = async (key: number, code: string) => {
      const t = performance.now(), p = await pipeOf(g, key, code) as { getBindGroupLayout(i: number): unknown };
      if (!g.ready.has(key)) { g.ready.add(key); setup += performance.now() - t; }
      return p;
    };
    const pipe = await piped(site, m.wgsl);
    const filing = await Promise.all(passesOf(g, site, m)) as { getBindGroupLayout(i: number): unknown }[];
    // Kept only while the frames draw with WebGPU, asked once the kernel
    // is ready: a page's first tick comes as its frames open, and asked
    // before, its answers came back and were sent up again (450 ms at
    // 200,000 drops on Ersagun's GPU).
    const bytes = Math.max(4, n * 4), outBytes = bytes * k, stay = !!kept && !!m.words && framesOnGpu();
    let ins: GpuBuf;
    if (held) ins = held.buffer as GpuBuf;
    else { const w = (given as { words: Int32Array | Uint32Array }).words; ins = bufferOf(g, site, Math.max(4, w.byteLength), STORAGE | COPY_DST); dev.queue.writeBuffer(ins, 0, w); }
    const list = listed(g, site, f, m, given, ins, filing);
    if (!list) { await dev.popErrorScope(); return; }
    // Kept, no item's steps are written (G27c): the kernel sums them.
    const outs = bufferOf(g, site, outBytes, STORAGE | COPY_SRC), steps = bufferOf(g, site, stay ? 4 : bytes, STORAGE | COPY_SRC);
    const capped = bufferOf(g, site, caps.byteLength, STORAGE | COPY_DST);
    dev.queue.writeBuffer(capped, 0, caps);
    // Kept on the GPU, only the steps' sum comes back, then the steps and
    // answers only where an item was given back.
    const job = bufferOf(g, site, 16, UNIFORM | COPY_DST), back = bufferOf(g, site, stay ? 12 : outBytes + bytes, MAP_READ | COPY_DST);
    // A record kernel sums its items' steps as it runs (G27c, gpu-maps.ts
    // recordKernel), cleared first: a buffer from the pool holds the last
    // run's sum.
    const sum = m.words ? bufferOf(g, site, 12, STORAGE | COPY_SRC | COPY_DST) : null;
    const head = new ArrayBuffer(16);
    new Float32Array(head, 0, 1)[0] = budget; new Uint32Array(head, 4, 3).set([n, stay ? 0 : 1, list.n]);
    // The kernel writes every item's steps, −1 for one given back, so
    // nothing is sent for them (G13c); kept, it writes none.
    dev.queue.writeBuffer(job, 0, new Uint8Array(head));
    const bound: [number, GpuBuf][] = [[0, ins], [1, outs], [2, steps], [3, job]];
    if (m.words ? m.words.caps.some((c) => c.length) : m.caps.length) bound.push([4, capped]);
    if (sum) bound.push([5, sum]);
    bound.push(...list.bound);
    const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: bound.map(([binding, b]) => ({ binding, resource: { buffer: b } })) });
    const enc = dev.createCommandEncoder(), groups = Math.ceil(n / 64);
    if (sum) enc.clearBuffer(sum);
    list.file(enc, job);
    const p = enc.beginComputePass();
    p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535)); p.end();
    if (stay) enc.copyBufferToBuffer(sum!, 0, back, 0, 12);
    else {
      enc.copyBufferToBuffer(outs, 0, back, 0, outBytes);
      enc.copyBufferToBuffer(steps, 0, back, outBytes, bytes);
    }
    dev.queue.submit([enc.finish()]);
    const mine = [job, capped, back, ...list.mine, ...(list.grid ? [list.grid] : []), ...(sum ? [sum] : []), ...(held ? [] : [ins])];
    const wrong = await dev.popErrorScope();
    if (wrong) { for (const b of [...mine, steps, outs]) b.destroy(); await toHere(); return; }
    await back.mapAsync(MAP_READ);
    const all = back.getMappedRange().slice(0);
    back.unmap();
    for (const b of mine) returned(g, b);
    let gave = false;
    if (stay) {
      const [given, lo, hi] = new Uint32Array(all, 0, 3);
      gave = given > 0;
      total = hi * 4294967296 + lo;
    } else spent = new Float32Array(all, outBytes, n);
    returned(g, steps);
    ran = true;
    if (!stay) { returned(g, outs); out = new Int32Array(all, 0, n * k); await toHere(!!spent?.some((x) => x < 0)); return; }
    // Kept: the answers as a list on the GPU, made of the first item's
    // kind when read back.
    const first = held ? null : items![0];
    if (!gave) {
      if (m.sure) g.sure.add(site);
      stayed = new GpuItems(outs, n, k, async () => readItems(outs, n, k, m.words!.out, first ?? (await held!.items())[0]), (b) => returned(g, b as GpuBuf));
      return;
    }
    // An item given back: no item's steps were written, so the run is
    // done again on the CPU, from the items read back.
    returned(g, outs);
    again = true;
    await toHere();
  })().catch(() => undefined);
  const finish = (): unknown => {
    // No GPU after all: in turn, and never again here.
    if (again) return inTurn(items!);
    if (!ran || (!out && !stayed)) { gpuSites = { ...gpuSites }; delete gpuSites[site]; if (closeSites.has(site)) quickHere(items ?? [], f, site); return inTurn(items ?? []); }
    let used = 0;
    if (stayed) {
      if (left !== null) { used = total; if (used > left) { setStepsLeft(-1); throw new OutOfSteps(); } setStepsLeft(left - used); }
      gpuPerItem[site] = (performance.now() - t0 - setup) / Math.max(1, n);
      return kept!(stayed);
    }
    const its = items!, words = out!;
    const answers: unknown[] = [];
    for (let i = 0; i < n; i++) {
      let v: unknown;
      if (spent![i] < 0) {
        // Given back: worked out here, from the steps left.
        if (left === null) v = f(its[i]);
        else {
          const u = { n: 0 };
          try { v = counted(left - used, () => f(its[i]), u); } catch (e) { if (e instanceof OutOfSteps) { setStepsLeft(-1); throw e; } setStepsLeft(left - used - u.n); throw e; }
          used += u.n;
        }
      } else {
        if (left !== null) { used += spent![i]; if (used > left) { setStepsLeft(-1); throw new OutOfSteps(); } }
        v = m.how === "keep" ? words[i * k] === 1 : m.words ? madeLike(its[i], m.words.out, new Uint32Array(words.buffer, words.byteOffset), i * k) : like !== undefined ? recordLike(like, Array.from(words.subarray(i * k, i * k + k))) : words[i];
      }
      if (m.how === "keep") { if (v) answers.push(its[i]); } else answers.push(v);
    }
    if (left !== null) setStepsLeft(left - used);
    gpuPerItem[site] = (performance.now() - t0 - setup) / Math.max(1, n);
    return done(answers);
  };
  const p = new Pending(answered, "the GPU's run", false);
  p.resume = () => [finish()];
  p.hold = true;
  throw p;
}
// A list kept on the GPU made there (C376b, GPU-MADE-LISTS.md): the list of
// f(i) for i below n, written into its field kept on the GPU, made by the
// site's kernel (gpu-maps.ts `made`) with no item on the CPU, as one
// dispatch. The page waits for it once (the device, the kernel, and the
// 12 bytes saying whether an item was given back), then runs again from
// its start and is given the list made. Where it can't be made there (no
// WebGPU, few items, an item given back), `cpu` makes it as written. The
// list made keeps `cpu`, so a frame drawn without WebGPU reads its items
// here.
const madeDone = new Map<number, { n: number; v: GpuItems | null }>(), madeGoing = new Map<number, { n: number; p: Promise<void> }>();
export function madeOnGpu(site: number, n: unknown, f: Fn, like: unknown, cpu: () => unknown): unknown {
  const m = gpuSites[site], count = Number(n);
  if (!m?.made || !m.words || typeof document === "undefined" || !(count >= GPU_ITEMS) || !(globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu || !mayWait()) return cpu();
  const was = madeDone.get(site);
  if (was && was.n === count) {
    madeDone.delete(site);
    return was.v ?? cpu();
  }
  const going = madeGoing.get(site);
  if (going && going.n === count) throw new Pending(going.p, "the GPU's list", true);
  const caps = capWords(f, m.words.caps);
  if (!caps) return cpu();
  const k = m.words.out.length, left = stepsLeft(), budget = Math.min(left ?? 16777216, 16777216);
  const made = (async (): Promise<GpuItems | null> => {
    const g = await gpuOf();
    if (!g) return null;
    const { dev } = g;
    dev.pushErrorScope("validation");
    const pipe = await pipeOf(g, site, m.wgsl) as { getBindGroupLayout(i: number): unknown };
    const outs = bufferOf(g, m.pool ?? site, Math.max(4, count * 4) * k, STORAGE | COPY_SRC), steps = bufferOf(g, site, 4, STORAGE | COPY_SRC);
    const job = bufferOf(g, site, 16, UNIFORM | COPY_DST), sum = bufferOf(g, site, 12, STORAGE | COPY_SRC | COPY_DST), back = bufferOf(g, site, 12, MAP_READ | COPY_DST);
    const capped = bufferOf(g, site, caps.byteLength, STORAGE | COPY_DST);
    dev.queue.writeBuffer(capped, 0, caps);
    const head = new ArrayBuffer(16);
    new Float32Array(head, 0, 1)[0] = budget; new Uint32Array(head, 4, 2).set([count, 0]);
    dev.queue.writeBuffer(job, 0, new Uint8Array(head));
    const bound: [number, GpuBuf][] = [[1, outs], [2, steps], [3, job], [5, sum]];
    if (m.words!.caps.some((c) => c.length)) bound.push([4, capped]);
    const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: bound.map(([binding, b]) => ({ binding, resource: { buffer: b } })) });
    const enc = dev.createCommandEncoder(), groups = Math.ceil(count / 64);
    enc.clearBuffer(sum);
    const p = enc.beginComputePass();
    p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535)); p.end();
    enc.copyBufferToBuffer(sum, 0, back, 0, 12);
    dev.queue.submit([enc.finish()]);
    const mine = [job, capped, steps, sum];
    if (await dev.popErrorScope()) { for (const b of [...mine, back, outs]) b.destroy(); return null; }
    await back.mapAsync(MAP_READ);
    const [given, lo, hi] = new Uint32Array(back.getMappedRange().slice(0));
    back.unmap();
    for (const b of [...mine, back]) returned(g, b);
    // An item given back, or more steps than the handler has: made as
    // written, which says so as the CPU does.
    if (given > 0 || (left !== null && hi * 4294967296 + lo > left)) { returned(g, outs); return null; }
    if (left !== null) setStepsLeft(left - (hi * 4294967296 + lo));
    const v = new GpuItems(outs, count, k, () => readItems(outs, count, k, m.words!.out, like), (b) => returned(g, b as GpuBuf), cpu);
    // For a test: each list made, read back at once (its buffer is
    // written over once no cell holds it), and made again as written.
    (globalThis as { tersMadeLists?: { items: Promise<unknown[]>; cpu: () => unknown }[] }).tersMadeLists?.push({ items: v.items(), cpu });
    return v;
  })().catch(() => null).then((v) => { madeGoing.delete(site); madeDone.set(site, { n: count, v }); });
  madeGoing.set(site, { n: count, p: made });
  throw new Pending(made, "the GPU's list", true);
}
// A buffer's words, mapped back.
async function bufferWords(b: GpuBuf, bytes: number): Promise<ArrayBuffer> {
  const { dev } = (await gpuOf())!;
  const back = dev.createBuffer({ size: bytes, usage: MAP_READ | COPY_DST }), enc = dev.createCommandEncoder();
  enc.copyBufferToBuffer(b, 0, back, 0, bytes);
  dev.queue.submit([enc.finish()]);
  await back.mapAsync(MAP_READ);
  const all = back.getMappedRange().slice(0);
  back.unmap(); back.destroy();
  return all;
}
// A kept list's items, each made like `like` from its words.
async function readItems(b: GpuBuf, n: number, k: number, leaves: Leaf[], like: unknown): Promise<unknown[]> {
  const words = new Uint32Array(await bufferWords(b, Math.max(4, n * 4) * k));
  return Array.from({ length: n }, (_, i) => madeLike(like, leaves, words, i * k));
}

// A count or an all of a search on the page's workers (C61 c′4), as
// searchPure shares one on Node's: the first piece here, which says how
// many items its first two choices have, and the other pieces shared out,
// their counts added or their answers joined in order.
export function searchAway(search: unknown, fuel: unknown, site: number, how: How, k: (v: unknown) => unknown): unknown {
  const unbudgeted = fuel === Infinity || fuel === undefined;
  const out = (v: unknown) => k(how === "count" ? v : itemsOf(v));
  const inTurn = () => out(answers(search, null, how));
  if (canShare()) return k(unbudgeted ? searchPure(search, site, how) : how === "count" ? answers(search, null, how) : itemsOf(answers(search, null, how)));
  const w = web;
  if (!w || !unbudgeted) return inTurn();
  const t0 = performance.now();
  if (!w.workers) {
    const v = inTurn();
    if (performance.now() - t0 > WORTH) w.workers = startWeb(w);
    return v;
  }
  const g = w.workers.length ? encode(search, names!) : NO;
  if (g === NO) return inTurn();
  // The pieces spend more steps together than the search in turn (each
  // goes through the choices before its own again), so where they run out
  // the search runs in turn, from the steps it was given, to say.
  const left = stepsLeft(), again = () => { if (left !== null) setStepsLeft(left); return inTurn(); };
  const outer = [seen, seen2];
  let first: unknown, kk: number, m: number;
  const u0 = { n: 0 };
  seen = -1; seen2 = -1;
  try { first = left === null ? answers(search, FIRST, how) : counted(left, () => answers(search, FIRST, how), u0); kk = seen; m = seen2; }
  catch (e) { if (e instanceof OutOfSteps) return again(); throw e; }
  finally { [seen, seen2] = outer; }
  m = Math.max(1, m);
  // With one item or none at each, that piece was the whole search.
  if (left !== null) setStepsLeft(left - u0.n);
  if (kk <= 1 && m <= 1 || (how === "first" && decides(first))) return out(first);
  const plan = planOf(Math.max(1, kk), m), n = plan.n;
  // A first's answer: the first piece's in order that has one (C61 c′5).
  return awayRuns(w.workers, n, { f: g, how, plan }, (i) => i, (i) => answers(search, piece(i, plan), how), (rest) => {
    perItem[site] = (performance.now() - t0) / n;
    if (how === "first") { const found = rest[rest.length - 1]; return out(found !== undefined && decides(found) ? found : arrayOf([])); }
    return out(how === "all" ? arrayOf([first, ...rest].flatMap((a) => itemsOf(a))) : rest.reduce((a: number, b) => a + (b as number), first as number));
  }, again, how === "first" ? decides : undefined);
}

// A job's n runs on the page's workers (and here): run i sent as what
// `data` gives for it, or run here by `here`; `done` given their values in
// order, or `over` where, in order, they ran out of the steps they had.
// With `decided`, the job ends at the first run, in order, that decides
// it: the runs after it, as in turn, spend nothing and can't abort.
function awayRuns(helpers: Worker[], n: number, kind: Pick<WebJob, "f" | "join" | "how" | "plan">, data: (i: number) => unknown, unit: (i: number) => unknown, done: (values: unknown[]) => unknown, over: () => unknown, decided?: (v: unknown) => boolean): unknown {
  const id = ++job;
  // Run i to the helper i mod (workers + 1), the last of them this thread:
  // the costly runs of a picture (its middle rows) spread over all.
  const parts = helpers.length + 1, theirs: [number, unknown][][] = helpers.map(() => []);
  for (let i = 0; i < n; i++) if (i % parts < helpers.length) theirs[i % parts].push([i, data(i)]);
  // Under a page's budget (a handler's steps), every run gets what is left
  // and says what it spent; the job spends their sum, in order (finish).
  const left = stepsLeft(), used: number[] = new Array(n).fill(0), out: boolean[] = new Array(n).fill(false);
  const here = (i: number): unknown => {
    if (left === null) return unit(i);
    const u = { n: 0 };
    try { return counted(left, () => unit(i), u); } catch (e) { if (e instanceof OutOfSteps) { out[i] = true; return undefined; } throw e; } finally { used[i] = u.n; }
  };
  const values: unknown[] = new Array(n);
  let waiting = 0, ready!: () => void;
  const answered = new Promise<void>((r) => (ready = r));
  helpers.forEach((h, j) => {
    if (!theirs[j].length) return;
    waiting += theirs[j].length;
    h.onmessage = ({ data: r }: { data: WebAnswer }) => {
      if (r.job !== id) return;
      used[r.i] = r.used ?? 0;
      if (r.out) out[r.i] = true;
      values[r.i] = r.again ? AGAIN : "abort" in r ? new Thrown(new mod!.Aborted(dec(r.abort), r.esc!)) : dec(r.v);
      if (--waiting === 0) ready();
    };
    h.postMessage({ ...kind, job: id, runs: theirs[j], steps: left } satisfies WebJob);
  });
  // Here, none after one that decides: those after it aren't read.
  for (let i = 0, end = false; i < n && !end; i++) if (i % parts === helpers.length) { values[i] = attempt(() => here(i)); end = !!decided && !out[i] && !(values[i] instanceof Thrown) && decided(values[i]); }
  // In order, as running them in order would have: the first to abort is
  // the job's; one that failed on a worker otherwise runs here.
  const finish = (): unknown => {
    let spent = 0;
    for (let i = 0; i < n; i++) {
      if (values[i] === AGAIN) values[i] = attempt(() => here(i));
      // Out of steps at the run where, in order, the sum passes the budget.
      if (left !== null) { spent += used[i]; if (out[i] || spent > left) return over(); }
      if (values[i] instanceof Thrown) { if (left !== null) setStepsLeft(left - spent); throw (values[i] as Thrown).e; }
      if (decided?.(values[i])) { if (left !== null) setStepsLeft(left - spent); return done(values.slice(0, i + 1)); }
    }
    if (left !== null) setStepsLeft(left - spent);
    return done(values);
  };
  if (!waiting) return finish();
  const p = new Pending(answered, "the workers' runs", false);
  p.resume = () => [finish()];
  p.hold = true;
  throw p;
}
