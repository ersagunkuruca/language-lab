// Records given to a call and given back by it, as their parts (C387,
// compiled JavaScript). The greenhouse's flock sums its neighbours in a
// loop over a cell's moths inside a loop over the cells: the sums, a
// record of three Vecs and a count, go into the inner loop whole and come
// back whole, so one is made for every neighbour met (67% of greenhouse's
// bytes, 72% of flock's). Here a function given a record it reads only by
// its parts takes the parts instead, and a function whose answer its
// callers read only by its parts gives the parts back: the first as its
// answer, the rest in the module's part registers (`parts.out`), read
// straight after the call (`parts.in`). The function keeps its name and
// inputs as a wrapper for calls from outside; the work is in a new one.
// What is left, a record made and read only by its parts, chosen-parts.ts
// takes apart, and a loop's record made afresh each round loop-records.ts.
// Prior art: GHC's worker/wrapper split (unboxed arguments, constructed
// product results), and multiple return values through registers.

import type { CoreIR, LType, RType, SExpr, SFunc } from "./scalar.ts";
import { isFloat32, isRecord, kids, mapKids, mapLocals } from "./scalar.ts";
import { PURE_OPS } from "./share-calls.ts";
import { typeAt } from "./sexpr.ts";

const MAX_LEAVES = 16;
const splittable = (t: LType): t is RType => isRecord(t) && !t.mutable && t.fields.length > 0 && !isFloat32(t);
// A record's parts that aren't records, by path; a record inside it taken
// apart too.
const leafPaths = (t: RType): number[][] => t.fields.flatMap((x, i) => (splittable(x.t) ? leafPaths(x.t).map((p) => [i, ...p]) : [[i]]));
const getAt = (e: SExpr, t: LType, path: number[]): SExpr =>
  path.reduce<{ e: SExpr; t: LType }>(({ e, t }, i) => ({ e: { k: "get", rec: e, t: t as RType, i }, t: (t as RType).fields[i].t }), { e, t }).e;
// A record made of its parts again (where one is needed whole).
const remade = (t: RType, leaf: (path: number[]) => SExpr, at: number[] = []): SExpr =>
  ({ k: "make", t, args: t.fields.map((x, i) => (splittable(x.t) ? remade(x.t, leaf, [...at, i]) : leaf([...at, i]))) });
const trivial = (e: SExpr): boolean => e.k === "local" || e.k === "num" || e.k === "int" || e.k === "bool" || e.k === "text" || (e.k === "get" && trivial(e.rec));
// An input that only computes and always answers, so it may be worked out
// after another input's lets.
const plain = (e: SExpr): boolean =>
  e.k === "local" || e.k === "num" || e.k === "int" || e.k === "text" || e.k === "bool"
  || (e.k === "op" && PURE_OPS.has(e.op) && e.args.every(plain))
  || (e.k === "rt" && !e.host && /^int\.(add|sub|mul|neg|less|equal)$/.test(e.fn) && e.args.every(plain))
  || (e.k === "get" && plain(e.rec));
// The locals an expression binds.
const binds = (e: SExpr): number[] => {
  switch (e.k) {
    case "let": return [e.i];
    case "case": return [e.s];
    case "attempt": case "search": return [e.res];
    case "apply": return [e.tmp];
    case "list": return [e.item, e.acc];
    case "handle": return [e.reason, e.save, ...(e.frame !== undefined ? [e.frame] : [])];
    case "budget": return [e.save, e.res];
    case "released": return e.st !== undefined ? [e.st] : [];
    default: return [];
  }
};
const callsIn = (e: SExpr, out: SExpr[] = []): SExpr[] => { if (e.k === "call") out.push(e); kids(e).forEach((k) => callsIn(k, out)); return out; };
const tailIn = (e: SExpr): boolean => ((e.k === "call" || e.k === "apply") && e.tail) || kids(e).some(tailIn);

// Where a record comes from inside a function: an input taken apart, or
// a call's answer given back as parts.
// `at`: the call, where its answer may yet be needed whole.
type Src = { k: "param"; p: number } | { k: "call"; g: number; at?: SExpr };
type Key = string;
const pkey = (g: number, p: number): Key => `${g}/${p}`;

// The registers, while callParts runs: one for each place after the first
// and type, so WebAssembly and C hold each in a global of its own type.
let slots: Map<string, number> = new Map();
let slotTypes: LType[] = [];
const slot = (t: LType, j: number): number => {
  const key = `${j}:${typeof t === "string" ? t : t.key}`;
  let k = slots.get(key);
  if (k === undefined) { k = slotTypes.push(t); slots.set(key, k); }
  return k;
};

export function callParts(ir: CoreIR, handedToo = false): number {
  slotTypes = ir.partSlots ?? [];
  slots = new Map();
  try { return callPartsIn(ir, handedToo); } finally { ir.partSlots = slotTypes.length ? slotTypes : undefined; slots = new Map(); slotTypes = []; }
}
function callPartsIn(ir: CoreIR, handedToo: boolean): number {
  const fs = ir.funcs;
  // `let x = (let a = v in b) in c` as `let a = v in let x = b in c`, so a
  // call naming x is seen.
  const flat = (e: SExpr): SExpr => {
    const r = mapKids(e, flat);
    if (r.k === "let" && r.value.k === "let" && !r.value.check && !r.value.seeded) { const v = r.value; return flat({ ...v, body: { ...r, value: v.body } }); }
    return r;
  };
  fs.forEach((f) => { f.body = flat(f.body); });
  // Functions handed out as values, or called for several answers: their
  // answers stay whole. In JavaScript (`handedToo`) one handed out gives
  // its parts back too where it is called by name, a closure calling its
  // wrapper (C396: strings' FFT items, a complex number made for each,
  // its λ called by the loop filling them, closure-args.ts).
  const handed = new Set<number>(), cps = new Set<number>();
  const look = (e: SExpr) => { if (e.k === "closure") handed.add(e.fn); if (e.k === "call" && e.cps) cps.add(e.fn); kids(e).forEach(look); };
  fs.forEach((f) => look(f.body));
  // (One that may fail still takes its inputs as parts: its answer, or
  // its failing, is the worker's, C400.)
  const eligible = (g: SFunc, i: number, inputs = false) => !g.budgeted && !g.multi && (inputs || !g.partial) && !g.value && !g.piece && g.answer === undefined && g.bail === undefined && !cps.has(i) && g.params.length > 0;
  const leaves = (t: RType) => leafPaths(t).length;
  // Functions that may call themselves other than as their loop's next
  // round: their answers stay whole, as one may be run on the heap copy
  // (core-js.ts), where something else may run between a call and the
  // reads of its registers.
  const recursive = recursiveFuncs(fs);
  const PS = new Set<Key>(), S = new Set<number>();
  // The calls of a function giving parts back whose answer is needed
  // whole all the same (put in a record, given back whole): each makes
  // the record from the parts where it is, as before, and the function
  // stays split while some other call reads it by its parts.
  const whole = new Set<SExpr>();
  fs.forEach((g, i) => {
    if (!eligible(g, i, true)) return;
    g.params.forEach((t, p) => { if (splittable(t) && leaves(t) <= MAX_LEAVES) PS.add(pkey(i, p)); });
    if (!eligible(g, i)) return;
    if (splittable(g.result) && (handedToo || !handed.has(i)) && !recursive.has(i) && leaves(g.result) <= MAX_LEAVES) S.add(i);
  });
  // The inputs and answers taken apart: what holds where everything else
  // taken apart is, and pays somewhere (a record made goes in or comes out).
  for (let round = 0; round < 50; round++) {
    let changed = false;
    // Each function's uses checked against what is taken apart now.
    for (;;) {
      const drop = { ps: new Set<Key>(), s: new Set<number>() };
      fs.forEach((f, k) => check(fs, f, k, PS, S, drop, whole));
      if (!drop.ps.size && !drop.s.size) break;
      drop.ps.forEach((x) => PS.delete(x));
      drop.s.forEach((x) => S.delete(x));
      changed = true;
    }
    // A function giving parts back that no call reads by its parts: whole.
    const read = new Set<number>();
    const reads = (e: SExpr) => { if (e.k === "call" && !e.cps && S.has(e.fn) && !whole.has(e)) read.add(e.fn); kids(e).forEach(reads); };
    fs.forEach((f) => reads(f.body));
    for (const x of [...S]) if (!read.has(x)) { S.delete(x); changed = true; }
    // Then only what pays: a record made, reaching it.
    const fresh = freshness(fs, PS, S);
    for (const x of [...PS]) if (!fresh.ps.has(x)) { PS.delete(x); changed = true; }
    for (const x of [...S]) if (!fresh.s.has(x)) { S.delete(x); changed = true; }
    if (!changed) break;
  }
  const split = (g: number) => S.has(g) || fs[g].params.some((_, p) => PS.has(pkey(g, p)));
  const n0 = fs.length;
  const workers = new Map<number, number>();
  for (let g = 0; g < n0; g++) if (split(g)) workers.set(g, fs.length + workers.size);
  if (!workers.size) return 0;
  const made: SFunc[] = [];
  for (const [g, w] of workers) {
    const f = fs[g];
    // The worker: its inputs those not taken apart and the parts of those
    // that are; its locals after them as they were.
    const params: LType[] = [], at = new Map<number, number>(), leafOf = new Map<number, number[]>();
    f.params.forEach((t, p) => {
      if (PS.has(pkey(g, p))) { const ls = leafPaths(t as RType).map((q) => params.push(typeAt(t, q)) - 1); leafOf.set(p, ls); }
      else at.set(p, params.push(t) - 1);
    });
    const shift = params.length;
    const locals = [...params, ...f.locals];
    const re = (i: number) => at.get(i) ?? shift + i;
    const wf: SFunc = {
      def: f.def, name: `${f.name}.parts`, params, result: S.has(g) ? typeAt(f.result, leafPaths(f.result as RType)[0]) : f.result,
      locals, body: { k: "num", v: 0 }, spends: f.spends, budgeted: f.budgeted, inner: true, ...(f.partial ? { partial: true } : {}),
      ...(f.binders ? { binders: f.binders.reduce<string[]>((b, id, i) => { if (id && !leafOf.has(i)) b[re(i)] = id; return b; }, []) } : {}),
    };
    const sources = new Map<number, { t: RType; leaf: Map<string, number> }>();
    for (const [p, ls] of leafOf) {
      const t = f.params[p] as RType;
      sources.set(re(p), { t, leaf: new Map(leafPaths(t).map((q, j) => [q.join("."), ls[j]])) });
    }
    // Its calls are new ones: those needed whole are so here too, else one
    // whose record is written in place would be taken apart, and the write
    // would find no record (I2032).
    const own = mapLocals(f.body, re), were = callsIn(f.body);
    callsIn(own).forEach((c, j) => { if (whole.has(were[j])) whole.add(c); });
    wf.body = rewrite(fs, wf, own, S.has(g), PS, S, workers, sources, f.result, whole);
    made.push(wf);
    // The wrapper, for calls from outside.
    const args: SExpr[] = f.params.flatMap((t, p): SExpr[] => (leafOf.has(p) ? leafPaths(t as RType).map((q) => getAt({ k: "local", i: p }, t, q)) : [{ k: "local", i: p }]));
    f.locals = [...f.params];
    if (f.binders) f.binders = f.binders.slice(0, f.params.length);
    const call: SExpr = { k: "call", fn: w, args, tail: !S.has(g) };
    f.body = S.has(g) ? given(f, call, f.result as RType, (ls) => remade(f.result as RType, (q) => ls.get(q.join("."))!)) : call;
    f.spends = false;
  }
  for (let k = 0; k < n0; k++) if (!workers.has(k)) fs[k].body = rewrite(fs, fs[k], fs[k].body, false, PS, S, workers, new Map(), fs[k].result, whole);
  fs.push(...made);
  return workers.size;
}

// A call given back as parts: its first part the call's answer, the rest
// read from the registers straight after it, as lets around `body`.
function given(f: SFunc, call: SExpr, t: RType, body: (leaf: Map<string, SExpr>) => SExpr): SExpr {
  const ps = leafPaths(t);
  const ls = ps.map((q) => f.locals.push(typeAt(t, q)) - 1);
  const m = new Map(ps.map((q, j): [string, SExpr] => [q.join("."), { k: "local", i: ls[j] }]));
  return ls.reduceRight<SExpr>((b, i, j) => ({ k: "let", i, value: j === 0 ? call : partIn(t, j), body: b }), body(m));
}

// Does f, as things stand, use what is taken apart only by its parts?
// What doesn't hold goes in `drop`.
function check(fs: SFunc[], f: SFunc, k: number, PS: Set<Key>, S: Set<number>, drop: { ps: Set<Key>; s: Set<number> }, wholeCalls: Set<SExpr>) {
  const alias = new Map<number, { src: Src; path: number[] }>();
  f.params.forEach((_, p) => { if (PS.has(pkey(k, p))) alias.set(p, { src: { k: "param", p }, path: [] }); });
  const whole = (src: Src) => { if (src.k === "param") drop.ps.add(pkey(k, src.p)); else if (src.at) wholeCalls.add(src.at); else drop.s.add(src.g); };
  const chain = (x: SExpr): { src: Src; path: number[] } | null => {
    if (x.k === "local") return alias.get(x.i) ?? null;
    if (x.k === "get") { const c = chain(x.rec); return c && { src: c.src, path: [...c.path, x.i] }; }
    return null;
  };
  const isS = S.has(k);
  // ctx: "end" (f's answer), "part" (an input taken apart), "other".
  const walk = (e: SExpr, ctx: "end" | "part" | "other") => {
    const c = chain(e);
    if (c) {
      if (splittable(typeAt(srcType(fs, f, c.src), c.path)) && ctx === "other") whole(c.src);
      if (ctx === "end" && !(isS && c.path.length === 0)) { if (splittable(typeAt(srcType(fs, f, c.src), c.path))) whole(c.src); }
      return;
    }
    for (const b of binds(e)) if (alias.has(b) && e.k !== "let") whole(alias.get(b)!.src);
    switch (e.k) {
      case "let": {
        if (alias.has(e.i)) whole(alias.get(e.i)!.src);
        const v = chain(e.value);
        if (v && !e.check && !e.seeded && splittable(f.locals[e.i])) { alias.set(e.i, v); walk(e.body, ctx); return; }
        if (e.value.k === "call" && !e.value.cps && S.has(e.value.fn) && !e.check && !e.seeded) {
          callArgs(e.value);
          alias.set(e.i, { src: { k: "call", g: e.value.fn, at: e.value }, path: [] });
          walk(e.body, ctx);
          return;
        }
        walk(e.value, "other"); walk(e.body, ctx);
        return;
      }
      case "if": walk(e.cond, "other"); walk(e.then, ctx === "end" ? "end" : ctx); walk(e.else, ctx === "end" ? "end" : ctx); return;
      case "case": walk(e.scrut, "other"); e.arms.forEach((a) => a && walk(a, ctx === "end" ? "end" : ctx)); return;
      case "call": {
        callArgs(e);
        if (S.has(e.fn) && !e.cps) {
          // Given back as parts: fine as f's answer if f gives parts back
          // too, or as a part's input; where it's needed whole, made there.
          if (ctx === "end" ? !(isS && (fs[e.fn].result as RType).key === (f.result as RType).key && e.tail) : ctx !== "part") wholeCalls.add(e);
        } else if (ctx === "end" && isS && e.tail) drop.s.add(k);
        return;
      }
      case "make": if (e.into !== undefined && alias.has(e.into)) whole(alias.get(e.into)!.src); break;
    }
    // An answer worked out some other way: fine, read by its parts, unless
    // a call in it is the loop's next round.
    if (ctx === "end" && isS && tailIn(e)) drop.s.add(k);
    kids(e).forEach((x) => walk(x, "other"));
  };
  const callArgs = (e: Extract<SExpr, { k: "call" }>) => e.args.forEach((a, q) => (PS.has(pkey(e.fn, q)) && !e.cps ? walkPart(a) : walk(a, "other")));
  // An input taken apart: a record made, a choice of them, anything.
  const walkPart = (a: SExpr) => {
    if (chain(a)) return;
    if (a.k === "let" && !alias.has(a.i)) { const v = chain(a.value); if (v && !a.check && !a.seeded && splittable(f.locals[a.i])) { alias.set(a.i, v); walkPart(a.body); return; } walk(a.value, "other"); walkPart(a.body); return; }
    if (a.k === "if") { walk(a.cond, "other"); walkPart(a.then); walkPart(a.else); return; }
    if (a.k === "make" && a.into === undefined) { a.args.forEach((x, i) => (splittable(a.t.fields[i].t) ? walkPart(x) : walk(x, "other"))); return; }
    walk(a, "part");
  };
  walk(f.body, "end");
}

// The functions that reach themselves by calls, a loop's next round left
// out.
function recursiveFuncs(fs: SFunc[]): Set<number> {
  const calls = fs.map((f, i) => {
    const out = new Set<number>();
    const walk = (e: SExpr) => { if (e.k === "call" && !(e.fn === i && e.tail)) out.add(e.fn); kids(e).forEach(walk); };
    walk(f.body);
    return out;
  });
  const rec = new Set<number>();
  fs.forEach((_, i) => {
    const seen = new Set<number>(), todo = [...calls[i]];
    while (todo.length) { const j = todo.pop()!; if (j === i) { rec.add(i); break; } if (seen.has(j)) continue; seen.add(j); todo.push(...calls[j]); }
  });
  return rec;
}

function srcType(fs: SFunc[], f: SFunc, src: Src): LType {
  return src.k === "param" ? f.params[src.p] : fs[src.g].result;
}

// What pays: an input taken apart that some call gives a record made (or
// another taken apart that does), an answer given back as parts that is
// made somewhere (or comes from one that is).
function freshness(fs: SFunc[], PS: Set<Key>, S: Set<number>): { ps: Set<Key>; s: Set<number> } {
  const ps = new Set<Key>(), s = new Set<number>();
  for (let changed = true; changed;) {
    changed = false;
    const addP = (x: Key) => { if (PS.has(x) && !ps.has(x)) { ps.add(x); changed = true; } };
    const addS = (x: number) => { if (S.has(x) && !s.has(x)) { s.add(x); changed = true; } };
    fs.forEach((f, k) => {
      const alias = new Map<number, Src>();
      f.params.forEach((_, p) => { if (PS.has(pkey(k, p))) alias.set(p, { k: "param", p }); });
      const root = (x: SExpr): Src | null => (x.k === "local" ? alias.get(x.i) ?? null : x.k === "get" ? root(x.rec) : null);
      const paying = (src: Src) => (src.k === "param" ? ps.has(pkey(k, src.p)) : s.has(src.g));
      // Locals named a record made (taken apart where they're read by
      // parts, chosen-parts.ts: C403's pair of a bird and its neighbours).
      const made = new Set<number>();
      // A value with a record made among its ends, or one that pays.
      const fresh = (e: SExpr): boolean => {
        const r = root(e);
        if (r) return paying(r);
        switch (e.k) {
          case "local": return made.has(e.i);
          case "make": return e.into === undefined;
          case "let": return fresh(e.body);
          case "if": return fresh(e.then) || fresh(e.else);
          case "case": return e.arms.some((a) => !!a && fresh(a));
          case "call": return s.has(e.fn);
          default: return false;
        }
      };
      const walk = (e: SExpr) => {
        if (e.k === "let") {
          const r = root(e.value);
          if (r) alias.set(e.i, r);
          else if (e.value.k === "call" && S.has(e.value.fn)) alias.set(e.i, { k: "call", g: e.value.fn });
          else if (e.value.k === "make" && e.value.into === undefined) made.add(e.i);
          // Or named again (the glider's motes: a row of the columns made,
          // then named as the map's item, G30b).
          else if (e.value.k === "local" && made.has(e.value.i)) made.add(e.i);
        }
        if (e.k === "call" && !e.cps) e.args.forEach((a, q) => { if (fresh(a)) addP(pkey(e.fn, q)); });
        kids(e).forEach(walk);
      };
      walk(f.body);
      if (S.has(k) && fresh(f.body)) addS(k);
    });
  }
  return { ps, s };
}

// f's body with what is taken apart as parts. `isS`: it gives its answer
// back as parts. `sources`: its inputs taken apart, each part's local by
// path. `res`: its answer's type as it was.
function rewrite(fs: SFunc[], f: SFunc, body: SExpr, isS: boolean, PS: Set<Key>, S: Set<number>, workers: Map<number, number>, sources: Map<number, { t: RType; leaf: Map<string, number> }>, res: LType, whole: Set<SExpr>): SExpr {
  // A call giving its answer back as parts, read by them here.
  const parted = (e: SExpr): e is Extract<SExpr, { k: "call" }> => e.k === "call" && !e.cps && S.has(e.fn) && !whole.has(e);
  // A local naming a source, or a part of one.
  const alias = new Map<number, { t: RType; leaf: Map<string, SExpr>; path: number[] }>();
  for (const [i, s] of sources) alias.set(i, { t: s.t, leaf: new Map([...s.leaf].map(([q, l]) => [q, { k: "local", i: l } as SExpr])), path: [] });
  const chain = (x: SExpr): { t: RType; leaf: Map<string, SExpr>; path: number[] } | null => {
    if (x.k === "local") return alias.get(x.i) ?? null;
    if (x.k === "get") { const c = chain(x.rec); return c && { ...c, path: [...c.path, x.i] }; }
    return null;
  };
  // A part read: its leaf, or a read inside a leaf.
  const read = (c: { t: RType; leaf: Map<string, SExpr>; path: number[] }): SExpr => {
    for (let j = c.path.length; j >= 0; j--) {
      const l = c.leaf.get(c.path.slice(0, j).join("."));
      if (l && j > 0) return getAt(l, typeAt(c.t, c.path.slice(0, j)), c.path.slice(j));
    }
    // A record inside: made again from its leaves (where it's needed whole).
    const t = typeAt(c.t, c.path) as RType;
    return remade(t, (q) => c.leaf.get([...c.path, ...q].join("."))!);
  };
  const tmp = (t: LType) => f.locals.push(t) - 1;
  type Let = { i: number; value: SExpr };
  const wrap = (lets: Let[], b: SExpr): SExpr => lets.reduceRight<SExpr>((x, l) => ({ k: "let", i: l.i, value: l.value, body: x }), b);
  // The leaves of a value of type t, in order, with the lets they need
  // first; each leaf trivial.
  const leavesOf = (e: SExpr, t: RType, lets: Let[]): SExpr[] => {
    const c = chain(e);
    if (c) return leafPaths(t).map((q) => read({ ...c, path: [...c.path, ...q] }));
    if (e.k === "let") {
      const v = chain(e.value);
      if (v && !e.check && !e.seeded && splittable(f.locals[e.i])) { alias.set(e.i, v); return leavesOf(e.body, t, lets); }
      if (!e.check && !e.seeded && parted(e.value)) {
        const rt = fs[e.value.fn].result as RType, ps = leafPaths(rt), ls = ps.map((q) => tmp(typeAt(rt, q)));
        const call = e.value;
        ls.forEach((i, j) => lets.push({ i, value: j === 0 ? callOf(call, false) : partIn(rt, j) }));
        alias.set(e.i, { t: rt, leaf: new Map(ps.map((q, j): [string, SExpr] => [q.join("."), { k: "local", i: ls[j] }])), path: [] });
        return leavesOf(e.body, t, lets);
      }
      if (!e.check && !e.seeded) { lets.push({ i: e.i, value: rw(e.value) }); return leavesOf(e.body, t, lets); }
    }
    if (e.k === "make" && e.into === undefined && e.t.key === t.key) {
      return e.args.flatMap((x, i) => {
        const ft = t.fields[i].t;
        if (splittable(ft)) return leavesOf(x, ft, lets);
        const v = rw(x);
        if (trivial(v)) return [v];
        const j = tmp(ft); lets.push({ i: j, value: v }); return [{ k: "local", i: j } as SExpr];
      });
    }
    if (parted(e) && (fs[e.fn].result as RType).key === t.key) {
      const ps = leafPaths(t), ls = ps.map((q) => tmp(typeAt(t, q)));
      ls.forEach((i, j) => lets.push({ i, value: j === 0 ? callOf(e, false) : partIn(t, j) }));
      return ls.map((i): SExpr => ({ k: "local", i }));
    }
    const j = tmp(t); lets.push({ i: j, value: rw(e) });
    return leafPaths(t).map((q) => getAt({ k: "local", i: j }, t, q));
  };
  // A call of something taken apart: its inputs in order as lets where
  // they do more than read, those taken apart as their leaves.
  const callOf = (e: Extract<SExpr, { k: "call" }>, tail: boolean): SExpr => {
    const wi = workers.get(e.fn);
    if (wi === undefined || e.cps) return { ...e, args: e.args.map(rw), tail };
    const lets: Let[] = [], args: SExpr[] = [];
    e.args.forEach((a, q) => {
      if (PS.has(pkey(e.fn, q))) { args.push(...leavesOf(a, fs[e.fn].params[q] as RType, lets)); return; }
      // Kept in the call where it only computes: a loop's `i + 1` stays
      // its step (kept-arrays.ts counts it).
      const v = rw(a);
      if (trivial(v) || plain(v)) { args.push(v); return; }
      const j = tmp(fs[e.fn].params[q]); lets.push({ i: j, value: v }); args.push({ k: "local", i: j });
    });
    return wrap(lets, { k: "call", fn: wi, args, tail });
  };
  // The loop's next round given a choice of records: the call in each
  // branch, so no record is made for it (C381, the flock's sums: a
  // neighbour met adds to them, one too far leaves them as they were).
  const into = (e: Extract<SExpr, { k: "call" }>): SExpr | null => {
    const q = e.args.findIndex((a, q) => PS.has(pkey(e.fn, q)) && branched(a));
    if (q < 0 || !e.args.slice(q + 1).every(plain)) return null;
    const lets: Let[] = [];
    const before = e.args.slice(0, q).map((a, j): SExpr => { const v = rw(a); if (trivial(v)) return v; const i = tmp(fs[e.fn].params[j]); lets.push({ i, value: v }); return { k: "local", i }; });
    const go = (a: SExpr): SExpr => {
      if (a.k === "let" && !a.check && !a.seeded) {
        const v = chain(a.value);
        if (v && splittable(f.locals[a.i])) { alias.set(a.i, v); return go(a.body); }
        return { k: "let", i: a.i, value: rw(a.value), body: go(a.body) };
      }
      if (a.k === "if") return { ...a, cond: rw(a.cond), then: go(a.then), else: go(a.else), t: lt };
      return callOf({ ...e, args: [...before, a, ...e.args.slice(q + 1)] }, true);
    };
    return wrap(lets, go(e.args[q]));
  };
  const branched = (a: SExpr): boolean => (a.k === "let" ? branched(a.body) : a.k === "if");
  const rw = (e: SExpr): SExpr => {
    const c = chain(e);
    if (c) return read(c);
    switch (e.k) {
      case "let": {
        const v = chain(e.value);
        if (v && !e.check && !e.seeded && splittable(f.locals[e.i])) { alias.set(e.i, v); return rw(e.body); }
        if (parted(e.value) && !e.check && !e.seeded) {
          const t = fs[e.value.fn].result as RType, call = callOf(e.value, false);
          return given(f, call, t, (leaf) => { alias.set(e.i, { t, leaf, path: [] }); return rw(e.body); });
        }
        break;
      }
      case "call": {
        if (e.cps || !workers.has(e.fn)) break;
        if (S.has(e.fn)) { const t = fs[e.fn].result as RType; return given(f, callOf(e, false), t, (leaf) => remade(t, (q) => leaf.get(q.join("."))!)); }
        return callOf(e, e.tail);
      }
    }
    return mapKids(e, rw);
  };
  // A let on the way to f's answer: a part's name dropped, a call giving
  // parts back read into lets, the rest kept; then `go` on its body.
  const letThen = (e: Extract<SExpr, { k: "let" }>, go: (x: SExpr) => SExpr): SExpr | null => {
    if (e.check || e.seeded) return null;
    const v = chain(e.value);
    if (v && splittable(f.locals[e.i])) { alias.set(e.i, v); return go(e.body); }
    if (parted(e.value)) {
      const t = fs[e.value.fn].result as RType;
      return given(f, callOf(e.value, false), t, (leaf) => { alias.set(e.i, { t, leaf, path: [] }); return go(e.body); });
    }
    return { ...e, value: rw(e.value), body: go(e.body) };
  };
  // f's answer: given back as parts, the next round's call passing them on.
  const lt = isS ? typeAt(res, leafPaths(res as RType)[0]) : res;
  const end = (e: SExpr): SExpr => {
    if (e.k === "let") { const r = letThen(e, end); if (r) return r; }
    if (e.k === "if") return { ...e, cond: rw(e.cond), then: end(e.then), else: end(e.else), t: lt };
    if (e.k === "case") { const scrut = rw(e.scrut); return { ...e, scrut, arms: e.arms.map((a) => a && end(a)), result: lt }; }
    if (e.k === "call" && e.tail && parted(e)) return into(e) ?? callOf(e, true);
    const lets: Let[] = [], xs = leavesOf(e, res as RType, lets);
    return wrap(lets, { k: "rt", fn: ["parts.out", ...leafPaths(res as RType).slice(1).map((q, j) => slot(typeAt(res, q), j + 1))].join("."), args: xs });
  };
  // Not giving parts back: the next round's call with a choice of records
  // pushed into the choice all the same.
  const loopEnd = (e: SExpr): SExpr => {
    if (e.k === "let") { const r = letThen(e, loopEnd); if (r) return r; }
    if (e.k === "if") return { ...e, cond: rw(e.cond), then: loopEnd(e.then), else: loopEnd(e.else) };
    if (e.k === "case") { const scrut = rw(e.scrut); return { ...e, scrut, arms: e.arms.map((a) => a && loopEnd(a)) }; }
    if (e.k === "call" && e.tail && !e.cps && workers.has(e.fn) && !S.has(e.fn)) return into(e) ?? callOf(e, true);
    return rw(e);
  };
  return isS ? end(body) : loopEnd(body);
}

// Part j of a record given back as parts, read from its register. In
// compiled JavaScript the registers are the module's lets: V8 makes a box for a Float64 written to
// one, but reads it as that box, so passing it on to another call makes
// none. An object whose fields keep their Float64s in place, or a
// Float64Array, gave 45% more bytes in greenhouse: a Float64 read from one
// is boxed again at every call it is passed to.
const partIn = (t: RType, j: number): SExpr => ({ k: "rt", fn: `parts.in.${slot(typeAt(t, leafPaths(t)[j]), j)}`, args: [] });
