// A record's field read and written by the same choice, in one place (OB1,
// GAPS.md "Order book"). An order book has a Map of orders for each side,
// and two small functions: `side of(b, s)` gives a side's, and `with
// side(b, s, m)` is the book with that side's changed. So
//
//   with side(b, s, put(side of(b, s), at, w))
//
// held the whole book, that side's Map with it, while the Map was changed:
// natively the tree's path was copied for its second holder, and in
// JavaScript and WebAssembly a hash table beside it made a new version of
// itself. Here the choice is made once, around both:
//
//   match s; buying -> book(put(b.bids, at, w), b.asks, …); selling -> …
//
// so each field goes one way and the Map changed has one holder. And a
// record made only for its fields to go into another (`with live(with
// side(b, …), remove key(b.live, id))`) isn't made: a field the second
// writes is not taken from the first.
//
// Nothing else changes: each input is worked out once, in the order it was;
// only reads of fields move. It is case-of-known-case and case-of-case, as in
// Simon Peyton Jones and André Santos, "A transformation-based optimiser
// for Haskell" (1998), for these two shapes alone, where they free a value.

import { stops } from "./inline-small.ts";
import { isArray, isData, isRecord, isTable, kids, mapKids, mapLocals, tidied, type CoreIR, type LType, type RType, type SExpr, type SFunc } from "./scalar.ts";
import { size } from "./sexpr.ts";
import { PURE_OPS } from "./share-calls.ts";

type Make = Extract<SExpr, { k: "make" }>;
type Call = Extract<SExpr, { k: "call" }>;
// A choice among a function's inputs: input `on`, looked at by a match or
// an if (null: no choice, one arm), and what each arm gives.
interface Choice<T> { on: number; by: SExpr | null; arms: (T | null)[] }

// The inputs written again in each arm: at most so many arms and nodes.
const ARMS = 4, NODES = 80;

// Something an update may write in place, or that may be freed.
const held = (t: LType | undefined, seen = new Set<object>()): boolean => {
  if (typeof t !== "object" || seen.has(t)) return false;
  seen.add(t);
  if (isArray(t) || isTable(t)) return true;
  if (isRecord(t)) return t.fields.some((f) => held(f.t, seen));
  return isData(t) && t.cases.some((c) => c.fields.length > 0);
};
const plainRecord = (t: LType | undefined): t is RType => isRecord(t as LType) && !(t as RType).mutable;
const constant = (e: SExpr) => e.k === "num" || e.k === "int" || e.k === "bool" || e.k === "text";
// Read again anywhere: it only reads what doesn't change.
const settled = (e: SExpr): boolean => e.k === "local" || constant(e) || (e.k === "new" && !e.args.length) || (e.k === "get" && settled(e.rec));
const alike = (a: SExpr, b: SExpr): boolean =>
  a.k === "local" ? b.k === "local" && a.i === b.i : a.k === "new" ? b.k === "new" && !a.args.length && !b.args.length && a.c === b.c && a.t.key === b.t.key : a.k === "get" && b.k === "get" && a.i === b.i && a.t.key === b.t.key && alike(a.rec, b.rec);

const choice = <T extends SExpr>(e: SExpr, ps: number, is: (x: SExpr) => x is T): Choice<T> | null => {
  if (is(e)) return { on: -1, by: null, arms: [e] };
  if (e.k === "if" && !e.check && e.cond.k === "local" && e.cond.i < ps && is(e.then) && is(e.else)) return { on: e.cond.i, by: e, arms: [e.then, e.else] };
  if (e.k === "case" && e.scrut.k === "local" && e.scrut.i < ps && e.arms.length <= ARMS && e.arms.every((a) => a === null || is(a))) return { on: e.scrut.i, by: e, arms: e.arms as (T | null)[] };
  return null;
};
// Called as it is written, with one answer each time.
const simple = (g: SFunc) => !g.inner && !g.partial && !g.spends && !g.budgeted && !g.multi && !g.piece && !g.value && g.bail === undefined && g.params.length > 0;

type Read = Extract<SExpr, { k: "get" }>;
// `side of`: a field of one input, by another. `rec`: which input.
const readerOf = (g: SFunc): (Choice<Read> & { rec: number }) | null => {
  if (!simple(g)) return null;
  const c = choice(g.body, g.params.length, (x): x is Read => x.k === "get" && x.rec.k === "local" && x.rec.i < g.params.length && held(x.t.fields[x.i]?.t));
  if (!c?.by) return null;
  const recs = new Set(c.arms.flatMap((a) => (a ? [(a.rec as { i: number }).i] : [])));
  return recs.size === 1 ? { ...c, rec: [...recs][0] } : null;
};
// What a field may be given besides: its inputs, their fields, and what is
// only worked out from those (`s.n + 1`).
const simply = (a: SExpr, n: number): boolean =>
  constant(a) || (a.k === "local" && a.i < n) || (a.k === "get" && a.rec.k === "local" && a.rec.i < n)
  || (((a.k === "op" && PURE_OPS.has(a.op)) || (a.k === "rt" && !a.host && /^int\.(add|sub|mul|neg|less|equal)$/.test(a.fn)) || a.k === "new" || (a.k === "make" && a.into === undefined)) && a.args.every((x) => simply(x, n)));
// `with side`: one input with some fields others.
const writerOf = (g: SFunc): (Choice<Make> & { rec: number }) | null => {
  if (!simple(g) || !plainRecord(g.result)) return null;
  const n = g.params.length, own = g.result.key;
  const c = choice(g.body, n, (x): x is Make => x.k === "make" && x.into === undefined && x.t.key === own && x.args.every((a) => simply(a, n)));
  if (!c) return null;
  // The record it is made from: every field kept is that one's.
  const from = new Set(c.arms.flatMap((m) => (m ? m.args.flatMap((a, i) => (a.k === "get" && a.t.key === own && a.i === i ? [(a.rec as { i: number }).i] : [])) : [])));
  if (from.size !== 1) return null;
  const rec = [...from][0];
  // Used only by its fields.
  const whole = (a: SExpr): boolean => (a.k === "local" && a.i === rec) || (a.k !== "get" && kids(a).some(whole));
  return c.arms.every((m) => !m || !m.args.some(whole)) && c.on !== rec ? { ...c, rec } : null;
};

const bound = (e: SExpr, out: number[] = []): number[] => {
  switch (e.k) {
    case "let": out.push(e.i); break;
    case "case": out.push(e.s); break;
    case "attempt": case "search": out.push(e.res); break;
    case "apply": out.push(e.tmp); break;
    case "list": out.push(e.item, e.acc); break;
    case "handle": out.push(e.reason, e.save, ...(e.frame !== undefined ? [e.frame] : [])); break;
    case "budget": out.push(e.save, e.res); break;
    case "released": if (e.st !== undefined) out.push(e.st); break;
  }
  kids(e).forEach((k) => bound(k, out));
  return out;
};

export function recordUpdates(ir: CoreIR): number {
  const readers = ir.funcs.map(readerOf), writers = ir.funcs.map(writerOf);
  if (!writers.some((w) => w)) return 0;
  let changed = 0;
  ir.funcs.forEach((f, fi) => {
    // (As inline-small.ts: one that may stop and go on has its locals laid
    // out in a frame already.)
    let any = false;
    const look = (e: SExpr): void => { if (e.k === "call" && writers[e.fn]) any = true; else kids(e).forEach(look); };
    look(f.body);
    if (!any || f.inner || stops(f.body)) return;
    const fresh = (t: LType) => f.locals.push(t) - 1;
    // Its own locals again, for a second place.
    const again = (e: SExpr): SExpr => {
      const to = new Map(bound(e).map((i) => [i, fresh(f.locals[i])]));
      return to.size ? mapLocals(e, (i) => to.get(i) ?? i) : e;
    };
    // e, a record, where each way through it ends in one made: `then` of
    // the fields it is made of, each read again freely.
    const made = (e: SExpr): boolean => (e.k === "make" ? e.into === undefined && plainRecord(e.t) : e.k === "let" ? made(e.body) : e.k === "case" ? e.arms.every((a) => !a || made(a)) : e.k === "if" && !e.check && made(e.then) && made(e.else));
    const ends = (e: SExpr): number => (e.k === "let" ? ends(e.body) : e.k === "case" ? e.arms.reduce((n, a) => n + (a ? ends(a) : 0), 0) : e.k === "if" ? ends(e.then) + ends(e.else) : 1);
    const into = (e: SExpr, t: LType, then: (fields: SExpr[], nth: number) => SExpr, nth = { n: 0 }): SExpr => {
      switch (e.k) {
        case "let": return { ...e, body: into(e.body, t, then, nth) };
        case "case": return { ...e, result: t, arms: e.arms.map((a) => a && into(a, t, then, nth)) };
        case "if": return { ...e, t, then: into(e.then, t, then, nth), else: into(e.else, t, then, nth) };
        case "make": {
          const lets: [number, SExpr][] = [];
          const fields = e.args.map((a, i): SExpr => { if (settled(a)) return a; const j = fresh(e.t.fields[i].t); lets.push([j, a]); return { k: "local", i: j }; });
          return lets.reduceRight<SExpr>((b, [i, value]) => ({ k: "let", i, value, body: b }), then(fields, nth.n++));
        }
        default: throw new Error(`record updates: ${e.k} is no record made`);
      }
    };
    // A call of a writer put in place, where that frees something.
    const place = (e: Call): SExpr => {
      const w = writers[e.fn], g = ir.funcs[e.fn];
      if (!w || e.cps) return e;
      const t = g.result as RType, rec = e.args[w.rec], on = w.by ? e.args[w.on] : null;
      const others = e.args.filter((_, j) => j !== w.rec);
      if (on && !settled(on)) return e;
      const same = (x: SExpr): x is Call => {
        const r = x.k === "call" && !x.cps ? readers[x.fn] : null;
        return !!r && !!w.by && !!on && r.by!.k === w.by.k && r.arms.length === w.arms.length && alike((x as Call).args[r.rec], rec) && alike((x as Call).args[r.on], on);
      };
      const seen = (x: SExpr): boolean => same(x) || kids(x).some(seen);
      const written = (m: Make | null) => !!m && m.args.some((a, i) => !(a.k === "get" && a.i === i && a.rec.k === "local" && a.rec.i === w.rec) && held(t.fields[i].t));
      const whole = settled(rec);
      // A record held by name: worth it where an input reads it by the
      // same choice. One made here: where a field it holds is written over.
      if (whole ? !others.some(seen) : !(made(rec) && e.args.slice(0, w.rec).every(settled) && w.arms.some(written))) return e;
      const copies = w.arms.filter((a) => a).length * (whole ? 1 : ends(rec));
      if (copies > ARMS || (copies > 1 && others.reduce((n, a) => n + size(a), 0) > NODES)) return e;
      let first = true;
      // One arm: the inputs in order, each reader's field its own, then the
      // record made of them and `fields`.
      const arm = (k: number, fields: (i: number) => SExpr): SExpr | null => {
        const m = w.arms[k];
        if (!m) return null;
        const known = (x: SExpr): SExpr => {
          if (!same(x)) return mapKids(x, known);
          const r = readers[x.fn]!, a = r.arms[k]!;
          return fields(a.i);
        };
        const lets: [number, SExpr][] = [];
        const ins = e.args.map((a, j): SExpr => {
          if (j === w.rec) return { k: "num", v: 0 };
          const v = known(first ? a : again(a));
          if (settled(v)) return v;
          const i = fresh(g.params[j]);
          lets.push([i, v]);
          return { k: "local", i };
        });
        first = false;
        const given = (a: SExpr): SExpr => (a.k === "local" ? ins[a.i] : a.k === "get" ? ((a.rec as { i: number }).i === w.rec ? fields(a.i) : { ...a, rec: ins[(a.rec as { i: number }).i] }) : mapKids(a, given));
        const args = m.args.map(given);
        return lets.reduceRight<SExpr>((b, [i, value]) => ({ k: "let", i, value, body: b }), { ...m, args });
      };
      const chosen = (fields: (i: number) => SExpr): SExpr => {
        if (!w.by || !on) return arm(0, fields)!;
        if (w.by.k === "if") return { ...w.by, cond: on, then: arm(0, fields)!, else: arm(1, fields)! };
        const c = w.by as Extract<SExpr, { k: "case" }>;
        // `with side(b, buying, …)`: known already.
        if (on.k === "new" && w.arms[on.c]) return arm(on.c, fields)!;
        return { ...c, scrut: on, s: fresh(g.params[w.on]), arms: c.arms.map((_, k) => arm(k, fields)) };
      };
      changed++;
      if (whole) return chosen((i) => ({ k: "get", rec, t, i }));
      return into(rec, t, (fs) => chosen((i) => fs[i]));
    };
    const go = (e: SExpr): SExpr => { const r = mapKids(e, go); return r.k === "call" ? place(r) : r; };
    const before = changed, body = go(f.body);
    if (changed > before) { f.body = body; f.body = tidied(f, fi).body; }
  });
  return changed;
}
