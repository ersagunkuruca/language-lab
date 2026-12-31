// Small pure functions put in place where they're called (C194), so that
// sharing (share-calls.ts, C189) reaches across them: break's `moved` works
// out `speed` itself and calls `travelled`, which works it out again; with
// `travelled` in place, both are the same call in one function, made once.
//
// Changes no bit of any answer: what's put in place only computes. A
// function is small when its body is lets and a pure expression (no
// attempt, loop or effect), of at most SMALL nodes, and it doesn't call
// itself. Its inputs become lets of the caller, and its lets the caller's.
// Then copies go (scalar.ts tidied).
// One pass, callers in order: a function put in place had its own small
// calls put in place first when it comes earlier.

import { kids, mapKids, mapLocals, tidied, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";
import { isPiece } from "./split-deep.ts";
import { PURE_OPS, pureFuncs, pureTree, SAFE_RT } from "./share-calls.ts";
import { COLUMN_READ } from "./kept-arrays.ts";
import { originalOf, PRELUDE_DEFS, typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";
import { calls, size } from "./sexpr.ts";

// Kept a call of its own: its answers are kept with its inputs on a page
// (memo-calls.ts addedMemoFuncs, C354d), or a part of a definition cut
// for being too deep (split-deep.ts).
const keptCall = (def: string) => isPiece(def) || typedOriginalOf(originalOf(def)) === PRELUDE_DEFS["set tree added all"];

const SMALL = 40;
// Lets and a pure expression.
const plainBody = (e: SExpr, pure: Set<number>): boolean =>
  e.k === "let" ? !e.check && !e.seeded && pureTree(e.value, pure) && plainBody(e.body, pure) : pureTree(e, pure);

// In a loop (a function calling itself last), a small function that uses
// the runtime's reads and Ints is put in place too (C303): mnist's `at or
// 0`, `first(xs item at i, else 0)`, and `n ≤ 0`. There the printer reads
// an array the loop keeps from its buffer and counts its positions as
// numbers (kept-arrays.ts), which it can do only for what the loop's own
// body does. Lets, branches and attempts of pure expressions and the
// runtime's functions that only read and compute.
const readTree = (e: SExpr, pure: Set<number>, tried = false): boolean => {
  switch (e.k) {
    case "rt": return !e.host && (SAFE_RT(e.fn) || COLUMN_READ.test(e.fn)) && e.args.every((a) => readTree(a, pure, tried));
    // An attempt's body may have no answer (columns' `item at`, C304c).
    case "attempt": return !e.spent && !e.resumes && readTree(e.body, pure, true) && kids(e).every((a) => a === e.body || readTree(a, pure, tried));
    case "fail": return tried;
    case "let": return !e.check && !e.seeded && readTree(e.value, pure, tried) && readTree(e.body, pure, tried);
    case "if": return kids(e).every((a) => readTree(a, pure, tried));
    case "call": return !e.cps && !e.tail && pure.has(e.fn) && e.args.every((a) => readTree(a, pure, tried));
    case "op": return PURE_OPS.has(e.op) && e.args.every((a) => readTree(a, pure, tried));
    case "make": case "new": return e.args.every((a) => readTree(a, pure, tried));
    default: return pureTree(e, pure);
  }
};
export const loops = (e: SExpr, fi: number): boolean => (e.k === "call" && e.fn === fi && e.tail) || kids(e).some((k) => loops(k, fi));

export const stops = (e: SExpr): boolean => (e.k === "call" && !!e.cps) || e.k === "handle" || kids(e).some(stops);
// `inLoops`: only those using the runtime, only into loops, run after
// the passes that read a loop's calls as they are written (columns.ts,
// the flock's and greenhouse's loops over arrays of records).
const MANY = 20;
export function inlineSmall(ir: CoreIR, inLoops = false): number {
  const pure = pureFuncs(ir);
  const small = ir.funcs.map((g, i) => !inLoops && !keptCall(g.def) && pure.has(i) && !g.inner && size(g.body) <= SMALL && plainBody(g.body, pure) && !calls(g.body, i));
  const reader = ir.funcs.map((g, i) => inLoops && !keptCall(g.def) && !g.inner && size(g.body) <= SMALL && readTree(g.body, pure) && !calls(g.body, i));
  let changed = 0;
  ir.funcs.forEach((f, fi) => {
    // Not into a function that may stop and go on later (a call that keeps
    // the rest, a handler, an inner function such as a handler's body):
    // what it holds across a stop is saved in a frame laid out when lowered,
    // and a let added now may not be in it (open-file.test's `byte items`,
    // put into a handled body, read none).
    if (f.inner || stops(f.body)) return;
    const loop = loops(f.body, fi);
    if (inLoops && !loop) return;
    // One called from very many places stays a call: `json read`'s tree of
    // escapes falls back on the same reader of one character at two hundred
    // of its ends, and was twice as large with it at each (I3014).
    const places = new Map<number, number>();
    const count = (e: SExpr): void => { if (e.k === "call") places.set(e.fn, (places.get(e.fn) ?? 0) + 1); kids(e).forEach(count); };
    count(f.body);
    const put = (e: SExpr): SExpr => {
      const r = mapKids(e, put);
      if (r.k !== "call" || r.cps || r.tail || r.fn === fi || !(small[r.fn] || (loop && reader[r.fn])) || places.get(r.fn)! > MANY) return r;
      const g = ir.funcs[r.fn];
      // Each of g's locals (its inputs first) a new local of f.
      const at = g.locals.map((t) => f.locals.push(t) - 1);
      changed++;
      return r.args.reduceRight<SExpr>((body, value, j) => ({ k: "let", i: at[j], value, body }), mapLocals(untail(g.body), (i) => at[i]));
    };
    const before = changed;
    f.body = put(f.body);
    // An input given a local is that local (tidied), so the same call
    // reads the same locals wherever it was written.
    if (changed > before) f.body = tidied(f, fi).body;
  });
  return changed;
}

// The functions each function's body may come to call.
export function reached(ir: CoreIR): Set<number>[] {
  const reach = ir.funcs.map(() => new Set<number>());
  const direct = (e: SExpr, out: Set<number>) => { if (e.k === "call" || e.k === "closure") out.add(e.fn); if (e.k === "closure" && e.d !== undefined) out.add(e.d); kids(e).forEach((k) => direct(k, out)); };
  ir.funcs.forEach((f, i) => direct(f.body, reach[i]));
  for (let grew = true; grew; ) { grew = false; for (const r of reach) for (const j of [...r]) for (const k of reach[j]) if (!r.has(k)) { r.add(k); grew = true; } }
  return reach;
}
// Nothing in e is kept, counted or may stop and go on later. `own`: a
// `fail` that an attempt in e is around (`tried`) is as good as anything.
export const plain = (e: SExpr, own: boolean, tried = false): boolean => {
  switch (e.k) {
    case "cap": case "handle": case "released": case "budget": case "search": case "choose": return false;
    case "fail": return tried;
    case "attempt": return !e.resumes && plain(e.body, own, own) && plain(e.ok, own, tried) && plain(e.otherwise, own, tried);
    case "world": if (e.suspends || e.cps) return false; break;
    case "call": case "apply": if (e.cps) return false; break;
  }
  return kids(e).every((k) => plain(k, own, tried));
};
// Whether a call of g may be g's body where it stands: g isn't itself
// something counted or kept (inlineCalls, below), nor reaches itself.
export const placeable = (g: SFunc, i: number, reach: Set<number>[], divergent: (i: number) => boolean, attempts = false): boolean =>
  !keptCall(g.def) && !g.partial && !g.spends && !g.budgeted && !g.multi && !g.piece && !g.value && g.bail === undefined && !divergent(i) && !reach[i].has(i) && plain(g.body, attempts);
// Calls that were g's last aren't last any more where g's body is put.
export const untail = (e: SExpr): SExpr => { const r = mapKids(e, untail); return (r.k === "call" || r.k === "apply") && r.tail ? { ...r, tail: false } : r; };

// Calls put in place for the printed JavaScript (Ersagun 2026-11-16: "why
// so many functions where we could inline lots of function calls and get
// rid of the stack burden?"): a function called from one place only,
// whatever it does, after every other pass, so the code doesn't grow (the
// function is no longer printed, core-js.ts reachedFuncs). Its inputs
// become lets of the caller, in order, so what it does is done as before,
// in the same order. Not a function whose call is itself something
// counted or kept: one that may not finish (each call takes a step from
// a page's budget), spends fuel, has no answer (partial), gives several,
// is a definition's value worked out once, reads a closure's captures, or
// can stop and go on later (handlers, waits, the rest of a search); nor one
// that reaches itself. Rounds until nothing more is put in place.
// Into a fold's own loop too (G3d): the flock's `met`, called once for
// each neighbour, is put in its loop over a cell's birds.
// Small functions called from several places stay calls: put in each
// place they made the pages bigger (dice 29.5 to 31.0 KB, spacetime 165 to
// 179 KB) and no run faster, as V8 puts a small function in place itself
// once it's called often (countdown, collatz, divisors, queens, 11 runs:
// the same times within 1-6%, either way).
// `cycles`: only those of functions calling each other last (below), for a
// target whose own compiler puts the rest in place (C).
export function inlineCalls(ir: CoreIR, divergent: (i: number) => boolean, cycles = false): number {
  const reach = reached(ir);
  const can = ir.funcs.map((g, i) => !cycles && !g.inner && placeable(g, i, reach, divergent));
  // Two functions calling each other last, one called only by the other
  // (C372: the hail bench's `lived` calling `logged` calling `lived`):
  // that one put in place, so the other calls itself last and is a loop.
  // As printed, each call kept a frame, and with it every round's values:
  // a tick's hail, and through its stones' old version every version
  // after it, 20 MB a tick. Called last only, from its one caller. One that
  // may not finish takes its step where it was put (`step.taken`), so a
  // page's budget counts as before. Longer chains too (I5000: fannkuch's `orders`,
  // `turned orders` and `counted`): it may call any of its cycle, last, as
  // each such call is then its caller's last.
  const tailOnly = (e: SExpr, j: number): boolean => {
    if ((e.k === "call" || e.k === "closure") && reach[e.fn]?.has(j) && !(e.k === "call" && e.tail && !e.cps)) return false;
    return kids(e).every((k) => tailOnly(k, j));
  };
  // One with no answer at times (partial) only into one that may have
  // none too, at a call no attempt is around (a no answer of its goes on
  // to the caller's caller, as it did).
  const cycled = ir.funcs.map((g, i) => !keptCall(g.def) && !g.inner && !g.spends && !g.budgeted && !g.multi && !g.piece && !g.value && g.bail === undefined && reach[i].has(i) && plain(g.body, false));
  let changed = 0;
  for (let round = 0; round < 8; round++) {
    const sites = new Map<number, number>();
    // (And what each function calls: one calling nothing that can be put
    // in place isn't walked again.)
    const callees = ir.funcs.map(() => new Set<number>());
    let at = 0;
    const count = (e: SExpr) => { if (e.k === "call") { sites.set(e.fn, (sites.get(e.fn) ?? 0) + 1); callees[at].add(e.fn); } if (e.k === "closure") sites.set(e.fn, Infinity); kids(e).forEach(count); };
    ir.funcs.forEach((f, i) => { at = i; count(f.body); });
    const before = changed;
    ir.funcs.forEach((f, fi) => {
      const tried = new Set<SExpr>();
      const under = (e: SExpr, inside: boolean): void => { if (inside && e.k === "call") tried.add(e); kids(e).forEach((k) => under(k, inside || e.k === "attempt" || e.k === "budget" || e.k === "search")); };
      under(f.body, false);
      const inCycle = (j: number, at?: SExpr) => j !== fi && cycled[j] && sites.get(j) === 1 && tailOnly(ir.funcs[j].body, j) && (!ir.funcs[j].partial || (!!f.partial && (!at || !tried.has(at))));
      if (![...callees[fi]].some((j) => j !== fi && ((can[j] && sites.get(j) === 1) || inCycle(j)))) return;
      if (stops(f.body)) return;
      const put = (e: SExpr): SExpr => {
        const r = mapKids(e, put);
        if (r.k !== "call" || r.cps || r.fn === fi) return r;
        const cycle = r.tail && inCycle(r.fn, e);
        if (!cycle && (!can[r.fn] || reach[r.fn].has(fi))) return r;
        const g = ir.funcs[r.fn];
        if (sites.get(r.fn) !== 1) return r;
        // Natively, an input given a local as it is, is that local (I2027), so
        // what reads the loop's own inputs after this sees them read and
        // stepped (untagged-ints.ts). Each is set only as a round starts.
        const same = r.args.map((v, j) => cycle && cycles && v.k === "local" && f.locals[v.i] === g.locals[j]);
        const at = g.locals.map((t, j) => (same[j] ? (r.args[j] as { i: number }).i : f.locals.push(t) - 1));
        changed++;
        let body = mapLocals(r.tail ? g.body : untail(g.body), (i) => at[i]);
        if (cycle && divergent(r.fn)) body = { k: "let", i: f.locals.push("f64") - 1, value: { k: "rt", fn: "step.taken", args: [] }, body };
        return r.args.reduceRight<SExpr>((b, value, j) => (same[j] ? b : { k: "let", i: at[j], value, body: b }), body);
      };
      const was = changed;
      const body = put(f.body);
      if (changed > was) {
        f.body = body;
        f.body = tidied(f, fi).body;
        for (const j of [...reach[fi]]) for (const k of reach[j]) reach[fi].add(k);
      }
    });
    if (changed === before) break;
  }
  return changed;
}
