// Ints known small, worked out as JavaScript numbers (C267, compiled
// JavaScript): an Int is a JS number while it is small (|x| < 2^48,
// int.ts) and a BigInt past it, so each sum and product checks its
// answer and remainder works on either. Where the program shows both
// inputs and the answer are small, `+`, `-`, `*` and `%` are enough: the
// flock's cell of a point, `(cz * 12 + cy) * 12 + cx` with each a
// remainder by 12, worked out 27 times for each bird each tick.
//
// Each Int gets a range [lo, hi] where one can be found: a literal is its
// own; a remainder by a positive literal k is in [0, k − 1] (Ints' is the
// floor's, never negative for a positive k); sums, differences and
// products of ranges are ranges; a branch, an attempt or a call is the
// join of what it can give. A function's inputs join what its calls give
// them, worked out again until nothing changes; one handed out as a value,
// or called from outside, takes anything. A range still growing after a
// few rounds (a loop's count) is no range.
// Prior art: interval analysis (Cousot and Cousot 1977) with widening;
// V8's own range analysis does this within a function for its Smis.

import type { CoreIR, LType, Op, SExpr, SFunc } from "./scalar.ts";
import { kids, mapKids } from "./scalar.ts";
import { TREE_SIZES } from "../../ters/src/lang/prelude-ids.ts";

type Range = readonly [number, number];
// undefined: nothing yet (no value reaches it); null: any Int.
type R = Range | null | undefined;
const SMALL = 2 ** 28;
const join = (a: R, b: R): R => (a === undefined ? b : b === undefined ? a : a === null || b === null ? null : [Math.min(a[0], b[0]), Math.max(a[1], b[1])]);
const same = (a: R, b: R) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
const small = (r: R): r is Range => !!r && r[0] > -SMALL && r[1] < SMALL;
const known = (r: R) => (r === undefined ? null : r);
const mul = (a: Range, b: Range): Range => { const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]]; return [Math.min(...p), Math.max(...p)]; };
// A shader's Int operations, as the runtime's.
const OP_RT: Partial<Record<Op, string>> = { iadd: "int.add", isub: "int.sub", imul: "int.mul", ineg: "int.neg", iabs: "int.abs", irem: "int.remainder" };
const kLit = (e: SExpr) => (e.k === "int" && e.v > 0n && e.v < 1n << 31n ? Number(e.v) : null);

// What the rounds found: each function's locals and result, and where
// asked, each record's Int fields (G27d).
type Found = { locals: Map<number, R>[]; results: R[]; value: (fi: number, e: SExpr, env: Map<number, R>) => R };

// `fields`: "collect" joins each make's Int fields into `out` and reads a
// field as its join; a Map reads a field as the range given (a kernel's,
// worked out from the program's own makes); none reads a field as any.
function analyse(funcs: SFunc[], roots: Set<number>, fields?: "collect" | ReadonlyMap<string, R[]>, out?: Map<string, R[]>): Found | null {
  const n = funcs.length;
  // Functions handed out as values or called from outside take anything.
  const open = new Set<number>(roots);
  const called = new Set<number>();
  // And who calls whom, so a round reads again only a function whose
  // inputs or callees' results changed: the same rounds, in less time.
  const callers: Set<number>[] = funcs.map(() => new Set());
  let at = 0;
  const scan = (e: SExpr) => { if (e.k === "closure") { open.add(e.fn); if (e.d !== undefined) open.add(e.d); } if (e.k === "call") { called.add(e.fn); callers[e.fn].add(at); if (e.cps) open.add(e.fn); } kids(e).forEach(scan); };
  funcs.forEach((f, i) => { at = i; scan(f.body); });
  funcs.forEach((f, i) => { if (!called.has(i) || f.multi || f.piece) open.add(i); });
  const params: R[][] = funcs.map((f, i) => f.params.map(() => (open.has(i) ? null : undefined)));
  const results: R[] = funcs.map(() => undefined);
  const locals: Map<number, R>[] = funcs.map(() => new Map());
  let next: R[][] = params.map((p) => [...p]);
  // A record's Int fields, by its case: what every make gave so far.
  const collected = fields === "collect" ? (out ?? new Map<string, R[]>()) : undefined, table = collected ?? (fields === "collect" ? undefined : fields);
  let made = new Map<string, R[]>();
  const fieldOf = (variant: string, i: number): R => (table ? (table.get(variant)?.[i] ?? (fields === "collect" ? undefined : null)) : null);
  const make = (variant: string, ts: { t: LType }[], xs: R[]) => {
    if (fields !== "collect") return;
    const was = made.get(variant) ?? ts.map(() => undefined as R);
    made.set(variant, ts.map((f, j) => (f.t === "int" || f.t === "int32" ? join(was[j], xs[j]) : null)));
  };
  const value = (fi: number, e: SExpr, env: Map<number, R>): R => {
    const v = (x: SExpr) => value(fi, x, env);
    switch (e.k) {
      case "int": { const x = Number(e.v); return Math.abs(x) < SMALL ? [x, x] : null; }
      case "local": return env.has(e.i) ? env.get(e.i) : null;
      case "let": env.set(e.i, v(e.value)); return v(e.body);
      case "if": v(e.cond); return join(v(e.then), v(e.else));
      case "case": { v(e.scrut); env.set(e.s, null); return e.arms.map((a) => (a ? v(a) : undefined)).reduce(join, undefined); }
      case "attempt": { env.set(e.res, v(e.body)); return join(v(e.ok), v(e.otherwise)); }
      case "fail": return undefined;
      // A baked file's Int words (C406) are the answer its definition as
      // written makes, and that body stays in the program, under the
      // decoder (bake-file.ts withDecoder): its makes give the fields'
      // ranges, so a word read back into a record adds none. Only for the
      // fields: as a number in the code it is any Int.
      case "world": e.args.forEach(v); return e.op === "bakedInt32" && fields === "collect" ? undefined : null;
      case "call": {
        const xs = e.args.map(v);
        xs.forEach((x, j) => { if (!open.has(e.fn)) next[e.fn][j] = join(next[e.fn][j], x); });
        return results[e.fn];
      }
      case "make": { const xs = e.args.map(v); make(e.t.variant, e.t.fields, xs); return null; }
      case "new": { const xs = e.args.map(v); make(e.t.cases[e.c].variant, e.t.cases[e.c].fields, xs); return null; }
      case "get": v(e.rec); return fieldOf(e.t.variant, e.i);
      case "field": v(e.rec); return fieldOf(e.t.cases[e.c].variant, e.i);
      case "rt": case "op": {
        const xs = e.args.map(v);
        const [a, b] = xs.map(known);
        switch (e.k === "rt" ? e.fn : OP_RT[e.op]) {
          case "int.add": return a && b ? [a[0] + b[0], a[1] + b[1]] : null;
          case "int.sub": return a && b ? [a[0] - b[1], a[1] - b[0]] : null;
          case "int.neg": return a ? [-a[1], -a[0]] : null;
          case "int.abs": return a ? [a[0] > 0 ? a[0] : a[1] < 0 ? -a[1] : 0, Math.max(-a[0], a[1])] : null;
          case "int.mul": return a && b ? mul(a, b) : null;
          case "int.remainder": { const k = kLit(e.args[1]); return k ? [0, k - 1] : null; }
          default: return null;
        }
      }
      default: kids(e).forEach(v); return null;
    }
  };
  // (A call's inputs are joined into its callee's each round: one not
  // read again gives what it gave, which they hold already.)
  let dirty = new Set<number>(funcs.keys());
  for (let round = 0; round < 12; round++) {
    next = params.map((p) => [...p]);
    made = new Map();
    let changed = false;
    const later = new Set<number>();
    funcs.forEach((f, fi) => {
      if (!dirty.has(fi)) return;
      const env = new Map<number, R>();
      f.params.forEach((_, j) => env.set(j, params[fi][j]));
      const r = value(fi, f.body, env);
      const w = join(results[fi], r);
      if (!same(w, results[fi])) {
        results[fi] = round > 6 ? null : w; changed = true;
        // A caller after it reads the new result this round, one before
        // it the next, as when every function is read each round.
        for (const c of callers[fi]) (c > fi ? dirty : later).add(c);
      }
      locals[fi] = env;
    });
    for (let i = 0; i < n; i++) for (let j = 0; j < params[i].length; j++) {
      const w = join(params[i][j], next[i][j]);
      if (!same(w, params[i][j])) { params[i][j] = round > 6 ? null : w; changed = true; later.add(i); }
    }
    // A field grown is read again everywhere (fields grow seldom).
    if (collected) for (const [k, xs] of made) {
      const was = collected.get(k) ?? xs.map(() => undefined as R), w = xs.map((x, j) => join(was[j], x));
      if (!w.every((x, j) => same(x, was[j]))) { collected.set(k, round > 6 ? w.map(() => null) : w); changed = true; funcs.forEach((_, i) => later.add(i)); }
    }
    dirty = later;
    if (!changed) break;
    if (round === 11) return null;
  }
  return { locals, results, value };
}

// Each record's Int fields' ranges (G27d), the join of every make's in the
// program, by the record's case: what a GPU kernel's item can hold, so its
// Int checks can be left out where they can't trip. A record comes only
// from a make in the program (the runtime makes none of the program's own
// records); a range still growing, or a field no make shows, is no range.
export function fieldRanges(ir: CoreIR, roots: Set<number>): Map<string, (Range | null)[]> {
  const out = new Map<string, R[]>();
  if (!analyse(ir.funcs, roots, "collect", out)) return new Map();
  return new Map([...out].map(([k, xs]) => [k, xs.map((x) => (x === undefined ? null : x))]));
}

// A GPU kernel's Int operations (G27d) whose inputs and answer are known
// to stay within 32 bits marked `small`, so wgsl.ts writes the plain
// operator and neither a budget's check nor no answer: `fields` the
// program's (fieldRanges), `roots` the kernel's entries.
export function kernelRanges(funcs: SFunc[], roots: Set<number>, fields: ReadonlyMap<string, (Range | null)[]>): number {
  const found = analyse(funcs, roots, fields);
  if (!found) return 0;
  const I32 = 2 ** 31;
  const fits = (r: R): r is Range => !!r && r[0] >= -I32 && r[1] < I32;
  let count = 0;
  funcs.forEach((f, fi) => {
    const env = found.locals[fi];
    const go = (e: SExpr): SExpr => {
      const x = mapKids(e, go);
      if (x.k !== "op" || e.k !== "op") return x;
      const r = (y: SExpr) => found.value(fi, y, new Map(env));
      const ins = e.args.map(r);
      const plain = ["iadd", "isub", "imul", "ineg", "iabs"].includes(e.op) ? ins.every(fits) && fits(r(e))
        // Ints' remainder is the floor's: from a number not negative by a
        // positive literal, the operator's.
        : e.op === "irem" ? !!ins[0] && ins[0][0] >= 0 && fits(ins[0]) && kLit(e.args[1]) !== null
        // An Int as a Float32, exact within 2²⁴.
        : e.op === "itof" ? !!ins[0] && ins[0][0] >= -(2 ** 24) && ins[0][1] <= 2 ** 24
        : false;
      if (!plain) return x;
      count++;
      return { ...x, small: true };
    };
    f.body = go(f.body);
  });
  return count;
}

// WebAssembly's Int operations whose inputs and answer are known to be
// i31s (I2037), marked `small`, so wasm.ts asks nothing of them. What a
// Map's or a Set's node holds as its size is known (TREE_SIZES): the nodes
// under it, each its own object of at least 20 bytes with its fields, so
// 2^28 of them are over 5 GB, past the 4 GB of a browser's heap and Node's
// own default. Three times that, what the balance asks, is still an i31.
const NODES: Range = [0, 2 ** 28 - 1];
export function i31Ranges(ir: CoreIR, roots: Set<number>): number {
  const fields = new Map([...TREE_SIZES].map(([variant, i]) => [variant, Array.from({ length: i + 1 }, (_, j): R => (j === i ? NODES : null))]));
  const found = analyse(ir.funcs, roots, fields);
  if (!found) return 0;
  const fits = (r: R): r is Range => !!r && r[0] >= -(2 ** 30) && r[1] < 2 ** 30;
  let count = 0;
  ir.funcs.forEach((f, fi) => {
    const r = (e: SExpr) => found.value(fi, e, new Map(found.locals[fi]));
    const go = (e: SExpr): SExpr => {
      const x = mapKids(e, go);
      if (x.k !== "rt" || e.k !== "rt" || !/^int\.(add|sub|mul|less|equal)$/.test(e.fn) || !e.args.every((a) => fits(r(a))) || (/^int\.(add|sub|mul)$/.test(e.fn) && !fits(r(e)))) return x;
      count++;
      return { ...x, small: true };
    };
    f.body = go(f.body);
  });
  return count;
}

export function intRanges(ir: CoreIR, roots: Set<number>): number {
  const found = analyse(ir.funcs, roots);
  if (!found) return 0;
  const { locals, value } = found;
  // Each sum, difference, product and remainder of small Ints giving a
  // small Int, as the JavaScript operator.
  let count = 0;
  ir.funcs.forEach((f, fi) => {
    const env = locals[fi];
    const r = (e: SExpr): R => {
      switch (e.k) {
        case "int": { const x = Number(e.v); return Math.abs(x) < SMALL ? [x, x] : null; }
        case "local": return env.get(e.i) ?? null;
        case "rt": return value(fi, e, new Map(env));
        default: return null;
      }
    };
    const go = (e: SExpr): SExpr => {
      const x = mapKids(e, go);
      if (x.k === "rt" && e.k === "rt" && /^int\.(add|sub|mul)$/.test(x.fn) && x.args.length === 2 && small(r(e.args[0])) && small(r(e.args[1])) && small(r(e))) { count++; return { ...x, fn: `${x.fn}Small` }; }
      // `first(remainder(a, k), else …)`, a and k small: never none. A
      // literal k that isn't small stays checked: past int.ts's bound it is a
      // BigInt in the JavaScript (I823).
      if (x.k === "attempt" && x.body.k === "rt" && x.body.fn === "int.remainder" && x.ok.k === "local" && x.ok.i === x.res && kLit(x.body.args[1]) && small(r(x.body.args[1])) && e.k === "attempt" && e.body.k === "rt" && small(r(e.body.args[0]))) {
        count++;
        return { ...x.body, fn: (r(e.body.args[0]) as Range)[0] >= 0 ? "int.remainderSmallUp" : "int.remainderSmall" };
      }
      return x;
    };
    f.body = go(f.body);
  });
  return count;
}
