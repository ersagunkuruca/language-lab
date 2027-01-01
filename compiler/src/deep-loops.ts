// A function going down an array item by item and working out its answer
// on the way back up (trek's `steepest(ls)`: `it = steepest(more)`, then
// `steeper(l, …)`) holds a frame of WebAssembly's stack per item, which
// Node's WASI and wasmtime hold some thousands of (C222, GAPS.md round 16
// R3). cons-onto.ts makes those whose way back up only conses loops
// before lowering (C252), and cons-loops.ts those that only and; this
// makes the rest: what the way back up needs is
// kept on the heap, in a frame of a data type of the pass's own, and two
// loops run the function, one down (f's own body, each call of itself
// pushing a frame) and one back up (popping a frame and running what came
// after that call). What runs, runs in the same order: what f works out
// before the call of itself on the way down, then the innermost answer,
// then what came after each call, the deepest first. As compiled
// JavaScript's generators do (C137c18), and scalar.ts framesOf for a fold
// of data; C has a 1 GiB stack.
//
// Taken: a function calling itself non-tail at most once on any path, as
// `let r = f(…)` with nothing of f after it but r's uses, its input there
// the rest of an array input of its own (or a field of a case on it, or
// an index into an array one on), so that it goes as deep as the array is
// long; or one going along a text it hands on, by another place in it (a
// JSON list read by descent, GR5).

import { freeLocals, kids, mapKids, mapLocals, OPS, type CoreIR, type DType, type LType, type SExpr, type SFunc } from "./scalar.ts";
import { runtime } from "./wasm-rt.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { PRELUDE_DEFS, writtenAs } from "../../ters/src/lang/prelude-ids.ts";
import { LIST } from "../../ters/src/lang/std.ts";

// The library's drop, and each stored List's own (`array drop`), by the
// job it does: a copy of neither is made from the other.
const DROPS = new Set([PRELUDE_DEFS.drop, ...LIBRARY.reps.filter((r) => r.of === LIST).flatMap((r) => r.impl[PRELUDE_DEFS.drop] ?? [])]);

type Call = SExpr & { k: "call" };
type Site = { at: SExpr & { k: "let" }; call: Call; live: number[] };

export function deepLoops(ir: CoreIR): number {
  let made = 0;
  const n = ir.funcs.length;
  for (let fi = 0; fi < n; fi++) if (deepLoop(ir, fi)) made++;
  return made;
}

// The kinds a body may hold: no handler, budget or search, which keep
// state in locals mapLocals doesn't move or go on after a call.
const OPAQUE = new Set(["handle", "budget", "search", "released"]);
// What only reads: given beside a call of f, it may be read after the call.
const READS = new Set(["local", "num", "int", "bool", "text", "zero", "field", "get", "new", "make"]);

// Two functions calling each other (I805: `ev(n) = … 1 + od(n - 1)`, od
// calling ev the same way): the other's body put in place of each call of
// it, so f calls itself and is taken as any other. Only one that calls f
// and not itself, with nothing that stops and goes on. Put back when f
// isn't taken.
function deepLoop(ir: CoreIR, fi: number): boolean {
  const f = ir.funcs[fi], body = f.body, locals = f.locals.length;
  if (f.multi || f.spends || f.budgeted) return false;
  const callsTo = (e: SExpr, g: number): boolean => (e.k === "call" && e.fn === g) || kids(e).some((x) => callsTo(x, g));
  const plain = (e: SExpr): boolean => !OPAQUE.has(e.k) && !((e.k === "call" || e.k === "apply") && e.cps) && kids(e).every(plain);
  const partner = (g: number) => g !== fi && !ir.funcs[g].multi && !ir.funcs[g].spends && !ir.funcs[g].budgeted && !ir.funcs[g].inner && (!ir.funcs[g].partial || !!f.partial) && callsTo(ir.funcs[g].body, fi) && !callsTo(ir.funcs[g].body, g) && plain(ir.funcs[g].body);
  const untailed = (e: SExpr): SExpr => mapKids(e.k === "call" || e.k === "apply" ? { ...e, tail: false } : e, untailed);
  let put = false;
  const inline = (e: SExpr): SExpr => {
    const r = mapKids(e, inline);
    if (r.k !== "call" || r.cps || !partner(r.fn)) return r;
    const g = ir.funcs[r.fn], at = g.locals.map((t) => f.locals.push(t) - 1);
    put = true;
    const inner = mapLocals(g.body, (i) => at[i]);
    return r.args.reduceRight<SExpr>((b, value, j) => ({ k: "let", i: at[j], value, body: b }), r.tail ? inner : untailed(inner));
  };
  if (!plain(f.body)) return deepLoopIn(ir, fi);
  // One that calls itself too (GR5: utf8's characters, a following byte
  // read by itself), when it isn't taken as it is.
  if (callsTo(f.body, fi) && deepLoopIn(ir, fi)) return true;
  f.body = inline(f.body);
  if (put && deepLoopIn(ir, fi)) return true;
  f.body = body;
  f.locals.length = locals;
  return false;
}

function deepLoopIn(ir: CoreIR, fi: number): boolean {
  const f = ir.funcs[fi];
  const calls = (e: SExpr): number => (e.k === "call" && e.fn === fi ? 1 : 0) + kids(e).reduce((s, x) => s + calls(x), 0);
  // A frame taken around a handler's answer (an operation answered at
  // once, I809) is plain unless it holds a call of f.
  const opaque = (e: SExpr) => OPAQUE.has(e.k) && !(e.k === "released" && !calls(e));
  let bad = false;
  const scan = (e: SExpr) => { if (opaque(e) || (e.k === "call" && e.fn === fi && e.cps)) bad = true; kids(e).forEach(scan); };
  scan(f.body);
  if (bad) return false;
  // Locals bound to what: the input a call goes down by.
  const bound = new Map<number, SExpr>();
  const binds = (e: SExpr) => { if (e.k === "let") bound.set(e.i, e.value); kids(e).forEach(binds); };
  binds(f.body);
  const scruts = new Map<number, number>();
  const cases = (e: SExpr) => { if (e.k === "case" && e.scrut.k === "local") scruts.set(e.s, e.scrut.i); kids(e).forEach(cases); };
  cases(f.body);
  const val = (e: SExpr): SExpr => (e.k === "local" && bound.has(e.i) ? val(bound.get(e.i)!) : e);
  // Or an index into an array going up by one (C335): trek's `steepest`
  // walked as `from` a position, an item of the array read at it.
  const one = (e: SExpr): boolean => (e.k === "int" && e.v === 1n) || (e.k === "rt" && e.fn === "i64.lit" && e.args[0]?.k === "int" && e.args[0].v === 1n);
  const atJ = (e: SExpr, j: number): boolean => (e.k === "local" && e.i === j) || (e.k === "rt" && e.fn === "i64.box" && atJ(e.args[0], j));
  // A field of a case on input j, or on such a field (a match of the
  // other function put in place, I805).
  const fieldDown = (e: SExpr, j: number): boolean => {
    const v = val(e);
    if (v.k !== "field" || v.rec.k !== "local" || v.t !== f.params[j]) return false;
    const src = val({ k: "local", i: scruts.get(v.rec.i) ?? v.rec.i });
    return src.k === "local" ? src.i === j : fieldDown(src, j);
  };
  const decr = (e: SExpr, j: number): boolean => { const v = val(e); return v.k === "rt" && (v.fn === "int.sub" || v.fn === "i64.sub") && !!v.args[0] && one(v.args[1]) && (atJ(v.args[0], j) || decr(v.args[0], j)); };
  const indexes = (j: number): boolean => { let r = false; const go = (e: SExpr) => { if (e.k === "rt" && /^array\.(at|get|atb|getb)\.a\d+$/.test(e.fn) && e.args[1] && atJ(e.args[1], j)) r = true; kids(e).forEach(go); }; go(f.body); return r; };
  // Input j's rest: array rest of it, or a field of a case on it.
  const down = (e: SExpr, j: number): boolean => {
    const v = val(e);
    if (v.k === "rt" && /^array\.(rest|drop|slice)\.a\d+$/.test(v.fn) && v.args[0]?.k === "local" && v.args[0].i === j) return true;
    if (v.k === "rt" && (v.fn === "int.add" || v.fn === "i64.add") && v.args[0]?.k === "local" && v.args[0].i === j && one(v.args[1]) && indexes(j)) return true;
    // Or the library's drop of it (`areas(drop(xs, 1))`), an array
    // or list as deep as it is long.
    if (v.k === "call" && DROPS.has(writtenAs(ir.funcs[v.fn].def)) && v.args[0]?.k === "local" && v.args[0].i === j && ir.funcs[v.fn].result === f.params[j]) return true;
    // Or a count going down by one (I802): `n + sum(n - 1)`, as deep as n.
    // Down by one more than once (`od(n - 1)`'s `ev(m - 1)`, I805) too.
    if (decr(v, j)) return true;
    return fieldDown(v, j);
  };
  // Or a text read on from another place (GR5, a list read by descent):
  // the text as it is, its position another, as deep as the text is long.
  const along = (c: Call): boolean => c.args.some((a, j) => f.params[j] === "text" && atJ(val(a), j))
    && c.args.some((a, j) => (f.params[j] === "int" || f.params[j] === "i64") && !atJ(val(a), j));
  const sites: Site[] = [];
  // Every path: control (let, if, case) with no call of f in what it
  // tests or binds, down to a leaf with none either, a call of f in tail
  // position, or `let r = f(…)` whose body has none.
  const ok = (e: SExpr): boolean => {
    switch (e.k) {
      case "let": {
        if (e.value.k === "call" && e.value.fn === fi && !e.value.cps && !e.value.args.some(calls)) {
          const c = e.value;
          if (!c.args.some((a, j) => down(a, j)) && !along(c)) return false;
          sites.push({ at: e, call: c, live: freeLocals(e.body).filter((i) => i !== e.i) });
          // What comes after may call f again (a tree's `size(a) +
          // size(b)`, I802): its frame is pushed on the way back up.
          return ok(e.body);
        }
        return !calls(e.value) && ok(e.body);
      }
      case "if": return !calls(e.cond) && ok(e.then) && ok(e.else);
      case "case": return !calls(e.scrut) && e.arms.every((x) => !x || ok(x));
      default:
        if (e.k === "call" && e.fn === fi && e.tail && !e.cps) return !e.args.some(calls);
        return !calls(e);
    }
  };
  // A call of f given straight to the one that ends a path, `larger(x,
  // highest(rest))`, is `let r = highest(rest) in larger(x, r)` where
  // what is given beside it only reads (C276, strings' `highest`): the
  // same order, since nothing beside it does anything.
  const locals = f.locals.length, body = f.body;
  const reads = (e: SExpr): boolean => READS.has(e.k) && kids(e).every(reads);
  const typeOfE = (x: SExpr): LType | null => {
    switch (x.k) {
      case "call": return !ir.funcs[x.fn].multi && !x.cps ? ir.funcs[x.fn].result : null;
      case "op": return OPS[x.op].t;
      case "rt": { if (x.host) return x.host.t; const r = runtime(x.fn).result; return r === "i32" || r === "int" || r === "f64" || r === "text" ? r : null; }
      case "new": case "make": return x.t;
      default: return null;
    }
  };
    const typeOf = (x: SExpr): LType | null => {
      switch (x.k) {
        case "call": return x.fn !== fi && !x.cps && !ir.funcs[x.fn].multi ? ir.funcs[x.fn].result : null;
        case "case": return x.result;
        case "if": return x.t;
        case "attempt": return x.t;
        case "released": return x.t;
        // A list written out, its items consed (`[n]`, where List is as
        // written, I9047c).
        case "new": case "make": case "list": return x.t;
        case "let": return typeOf(x.body);
        case "rt": case "op": return typeOfE(x);
        default: return null;
      }
    };
  const later = (x: SExpr): boolean => (x.k === "call" && !!x.cps) || opaque(x) || kids(x).some(later);
  // A let, if or match v with a call of f in it, lifted out of what it is
  // given to: `around` put in each of its branches.
  const lifted = (v: SExpr, around: (x: SExpr) => SExpr): SExpr | null => {
    if (!calls(v)) return null;
    if (v.k === "let") return hoist({ ...v, body: around(v.body) });
    if (v.k === "if" && !calls(v.cond)) return { ...v, then: hoist(around(v.then)), else: hoist(around(v.else)), t: f.result };
    if (v.k === "case") return hoist({ ...v, arms: v.arms.map((x) => x && around(x)), result: f.result });
    return null;
  };
  const hoist = (e: SExpr): SExpr => {
    switch (e.k) {
      case "let": {
        // A call of f inside a let, if or match that is the let's value.
        const out = lifted(e.value, (value) => ({ ...e, value }));
        if (out) return out;
        return { ...e, body: hoist(e.body) };
      }
      case "if": return { ...e, then: hoist(e.then), else: hoist(e.else) };
      case "case": {
        // What a match looks at is a call of f, or holds one (GR5, a
        // reader by descent: `match (match read(t, p) …) …`).
        if (e.scrut.k === "call" && e.scrut.fn === fi && !e.scrut.cps && !e.scrut.args.some(calls)) {
          const r = f.locals.push(f.result) - 1;
          return { k: "let", i: r, value: { ...e.scrut, tail: false }, body: hoist({ ...e, scrut: { k: "local", i: r } }) };
        }
        // A branch that answers a case known here goes to that case's arm
        // only, so a chain of them (`blank`, four characters tried in
        // turn) doesn't take every arm into every branch.
        const out = lifted(e.scrut, (scrut): SExpr => {
          const arm = scrut.k === "new" ? e.arms[scrut.c] : null;
          return !arm ? { ...e, scrut } : freeLocals(arm).includes(e.s) ? { k: "let", i: e.s, value: scrut, body: arm } : scrut.k === "new" && !scrut.args.length ? arm : { ...e, scrut };
        });
        return out ?? { ...e, arms: e.arms.map((x) => x && hoist(x)) };
      }
      default: {
        if (!(e.k === "call" || e.k === "rt" || e.k === "op" || e.k === "new" || e.k === "make") || (e.k === "call" && e.fn === fi) || calls(e) < 1) return e;
        // The one call of f inside a let, if or match given to it, what is
        // given before only reads (I805: `1 + od(n - 1)` with od put in
        // place): the let, if or match lifted out, `e` in each branch.
        // One given deeper, `1 + (2 + ev(m - 1))`, is lifted out of what
        // it is given to first.
        const jx = e.args.findIndex((x) => calls(x) > 0), a0 = e.args[jx];
        const ax = a0 && !(a0.k === "call" && a0.fn === fi) && a0.k !== "let" && a0.k !== "if" && a0.k !== "case" ? hoist(a0) : a0;
        // With calls of f given after it too (I806: two walks calling each
        // other twice a node, `sb(a) + sb(b)` with sb's match put in place
        // twice), the rest of e goes into each branch, which takes the
        // next apart the same way; what is given before that isn't only
        // read is worked out first, into a local, so the order stays.
        const lifts = ax && !(ax.k === "call" && ax.fn === fi) && (calls(e) === 1 || ax.k === "let" || ax.k === "if" || ax.k === "case");
        const pre = lifts ? e.args.slice(0, jx).map((x) => (reads(x) ? null : calls(x) || later(x) ? undefined : typeOf(x) ?? undefined)) : [];
        if (lifts && pre.every((x) => x !== undefined)) {
          const ls = pre.map((x) => (x === null ? -1 : f.locals.push(x) - 1));
          const at = (x: SExpr): SExpr => ({ ...e, args: e.args.map((y, i) => (i === jx ? x : ls[i] >= 0 ? { k: "local", i: ls[i] } : y)) } as SExpr);
          const bound = (x: SExpr): SExpr => ls.reduceRight<SExpr>((b, l, i) => (l < 0 ? b : { k: "let", i: l, value: e.args[i], body: b } as SExpr), x);
          const t = typeOf(e);
          if (ax.k === "let") return bound(hoist({ ...ax, body: at(ax.body) }));
          if (t !== null && ax.k === "if" && !calls(ax.cond)) return bound({ ...ax, then: hoist(at(ax.then)), else: hoist(at(ax.else)), t });
          if (t !== null && ax.k === "case" && !calls(ax.scrut)) return bound({ ...ax, arms: ax.arms.map((x) => x && hoist(at(x))), result: t });
          f.locals.length -= ls.filter((l) => l >= 0).length;
        }
        // Several calls of f given to one, each a call of f or a read: each
        // worked out into a local, left to right (I802).
        if (calls(e) > 1) {
          const own = (x: SExpr) => x.k === "call" && x.fn === fi && !x.cps && !x.args.some(calls);
          if (!e.args.every((x) => own(x) || reads(x))) return e;
          const rs = e.args.map((x) => (own(x) ? f.locals.push(f.result) - 1 : -1));
          const inner = { ...e, args: e.args.map((x, i) => (rs[i] >= 0 ? { k: "local", i: rs[i] } : x)) } as SExpr;
          return rs.reduceRight<SExpr>((body, r, i) => (r < 0 ? body : { k: "let", i: r, value: { ...(e.args[i] as Call), tail: false }, body } as SExpr), inner);
        }
        const j = e.args.findIndex((x) => x.k === "call" && x.fn === fi);
        // A call of another function given before it (`append([n],
        // build(n - 1))`'s list made of [n], I802) is worked out first,
        // into a local, so the order stays.
        // Or anything else of a type known here (a match's value, `(match
        // …) + areas(rest)`), with no call of f and nothing that goes on
        // after a call.
        const first = (x: SExpr, i: number) => i < j && !calls(x) && !later(x) && typeOf(x) !== null;
        // What is given after it is worked out after it, as before.
        if (j < 0 || !e.args.every((x, i) => i === j || reads(x) || first(x, i) || (i > j && !calls(x)))) return e;
        const before = e.args.map((x, i) => (first(x, i) && !reads(x) ? f.locals.push(typeOf(x)!) - 1 : -1));
        const r = f.locals.push(f.result) - 1;
        const inner = { k: "let", i: r, value: { ...(e.args[j] as Call), tail: false }, body: { ...e, args: e.args.map((x, i) => (i === j ? { k: "local", i: r } : before[i] >= 0 ? { k: "local", i: before[i] } : x)) } as SExpr } as SExpr;
        return before.reduceRight<SExpr>((body, l, i) => (l < 0 ? body : { k: "let", i: l, value: e.args[i].k === "call" ? { ...(e.args[i] as Call), tail: false } : e.args[i], body } as SExpr), inner);
      }
    }
  };
  // Each match lifted out takes what comes after it into each of its
  // branches: a body grown past a few times its size isn't taken.
  const size = (e: SExpr): number => 1 + kids(e).reduce((n, x) => n + size(x), 0);
  const was = size(body);
  f.body = hoist(f.body);
  if (size(f.body) > 4 * was + 200) { f.body = body; f.locals.length = locals; return false; }
  binds(f.body);
  if (!ok(f.body) || !sites.length) { f.body = body; f.locals.length = locals; return false; }
  const at = f.params.length, gi = ir.funcs.length, ui = gi + 1;
  // The frames: done, or one case per call, the locals what comes after
  // it reads, and the frames under it.
  const key = `${f.name}$frames.${fi}`;
  const frames: DType = { key, name: `${f.name}.frames`, def: f.def, cases: [{ variant: `${key}.done`, name: "done", fields: [] }], inner: true };
  sites.forEach((s, k) => frames.cases.push({ variant: `${key}.${k}`, name: `after${k}`, fields: [...s.live.map((i) => ({ name: `l${i}`, t: f.locals[i] })), { name: "next", t: frames }] }));
  ir.data.push(frames);
  const untail = (e: SExpr): SExpr => (e.k === "call" || e.k === "apply" ? { ...e, tail: false } : e);
  // g: down. f's inputs and the frames, then f's locals moved one on.
  const gShift = (i: number) => (i >= at ? i + 1 : i);
  const gLocals: LType[] = [...f.locals.slice(0, at), frames, ...f.locals.slice(at)];
  const S: SExpr = { k: "local", i: at };
  const up = (v: SExpr, s: SExpr): SExpr => ({ k: "call", fn: ui, args: [untail(v), s], tail: true });
  const toG = (e: SExpr): SExpr => {
    switch (e.k) {
      case "let": {
        const k = sites.findIndex((s) => s.at === e);
        if (k >= 0) {
          const s = sites[k];
          return { k: "call", fn: gi, args: [...s.call.args.map((a) => mapLocals(a, gShift)), { k: "new", t: frames, c: k + 1, args: [...s.live.map((i): SExpr => ({ k: "local", i: gShift(i) })), S] }], tail: true };
        }
        return { ...e, i: gShift(e.i), value: mapLocals(e.value, gShift), body: toG(e.body) };
      }
      case "if": return { ...e, cond: mapLocals(e.cond, gShift), then: toG(e.then), else: toG(e.else) };
      case "case": return { ...e, scrut: mapLocals(e.scrut, gShift), s: gShift(e.s), arms: e.arms.map((x) => x && toG(x)) };
      default:
        if (e.k === "call" && e.fn === fi) return { ...e, fn: gi, args: [...e.args.map((a) => mapLocals(a, gShift)), S], tail: true };
        return up(mapLocals(e, gShift), S);
    }
  };
  // u: up. The answer so far and the frames, then f's locals moved two
  // on, then the case's own.
  const uShift = (i: number) => i + 2;
  const uLocals: LType[] = [f.result, frames, ...f.locals];
  const sAt = uLocals.push(frames) - 1;
  const V: SExpr = { k: "local", i: 0 }, F: SExpr = { k: "local", i: 1 };
  const toU = (e: SExpr, next: SExpr): SExpr => {
    switch (e.k) {
      case "let": {
        // A call of f after one: down again, its frame on top of next.
        const k = sites.findIndex((s) => s.at === e);
        if (k >= 0) {
          const s = sites[k];
          return { k: "call", fn: gi, args: [...s.call.args.map((a) => mapLocals(a, uShift)), { k: "new", t: frames, c: k + 1, args: [...s.live.map((i): SExpr => ({ k: "local", i: uShift(i) })), next] }], tail: true };
        }
        return { ...e, i: uShift(e.i), value: mapLocals(e.value, uShift), body: toU(e.body, next) };
      }
      case "if": return { ...e, cond: mapLocals(e.cond, uShift), then: toU(e.then, next), else: toU(e.else, next) };
      case "case": return { ...e, scrut: mapLocals(e.scrut, uShift), s: uShift(e.s), arms: e.arms.map((x) => x && toU(x, next)) };
      default:
        if (e.k === "call" && e.fn === fi) return { ...e, fn: gi, args: [...e.args.map((a) => mapLocals(a, uShift)), next], tail: true };
        return { k: "call", fn: ui, args: [untail(mapLocals(e, uShift)), next], tail: true };
    }
  };
  const field = (c: number, i: number): SExpr => ({ k: "field", rec: { k: "local", i: sAt }, t: frames, c, i });
  const uBody: SExpr = { k: "case", scrut: F, s: sAt, t: frames, result: f.result, arms: [V, ...sites.map((s, k): SExpr => {
    const next = field(k + 1, s.live.length);
    const after = { k: "let", i: uShift(s.at.i), value: V, body: toU(s.at.body, next) } as SExpr;
    return s.live.reduceRight<SExpr>((body, i, j) => ({ k: "let", i: uShift(i), value: field(k + 1, j), body }), after);
  })] };
  const g: SFunc = { ...f, name: `${f.name}$down`, params: [...f.params, frames], locals: gLocals, body: toG(f.body), inner: true };
  const u: SFunc = { ...f, name: `${f.name}$up`, params: [f.result, frames], locals: uLocals, body: uBody, inner: true };
  ir.funcs.push(g, u);
  f.body = { k: "call", fn: gi, args: [...f.params.map((_, i): SExpr => ({ k: "local", i })), { k: "new", t: frames, c: 0, args: [] }], tail: true };
  return true;
}
