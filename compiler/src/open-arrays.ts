// Arrays a loop opens once though it does more with arrays than read them
// (I3009, compiled JavaScript). kept-arrays.ts keeps an array's buffer for
// a whole loop, but only where the loop touches no other array and changes
// none. Related posts' two loops did neither: one looks for the best five
// and now and then puts a post among them, one adds to an array of counts.
// So each of their reads asked again what the array is and which version
// its buffer holds, a third of the run.
//
// A buffer moves only when something reads another version of the array,
// changes it or pushes onto it. Here each round of the loop is followed in
// the order it runs. Until it does something that could do that (anything
// not known here, a call of a function that touches arrays, a read of an
// array not opened), its arrays are where they were when they were opened,
// and are read in their buffers. After it, the rest of the round reads as
// before, and the next round opens the arrays again. A round that did
// nothing of the kind goes straight on.
//
// An array nobody else holds that a round changes at one place and hands on
// (`array.replaceOwned` of the loop's own input, in that input's place) is
// written in its buffer too (core-js.ts), where replaceOwned would have
// written in place; where not, replaceOwned does it and the next round
// opens the arrays again. Written as a step of its own before the next
// round (`xs2 = replace in array(xs, i, x); loop(xs2, …)`, as a loop that
// gives back a tuple is, call-parts.ts), the same: its place and item are
// worked out there and the write waits for the round's end, where only
// next rounds read xs2, in xs's place.
//
// What is asked for an array's position is decided a statement at a time:
// a value that does something unknown anywhere in it reads nothing in
// place, as the printer may work out a value's parts before it.

import { ARRAY_READ, COLUMN_READ, NUMBERS_RT } from "./kept-arrays.ts";
import { kids, type CoreIR, type SExpr } from "./scalar.ts";

export interface Opened {
  // The inputs opened, in order, and which of them are written.
  arrays: number[];
  written: Set<number>;
  // Each read done in a buffer, and each write, to its input.
  reads: Map<SExpr, number>;
  writes: Map<SExpr, number>;
  // The next rounds that go on with the arrays as they are open.
  on: Set<SExpr>;
  // The writes that are steps before the next round, by the local each sets.
  steps: Map<number, Rt>;
}
type Rt = Extract<SExpr, { k: "rt" }>;
const OWNED = /^array\.replaceOwned\.a\d+$/;
// Texts' functions that take and give texts and numbers alone, and the
// step a round of a loop that may not end takes (C179).
export const QUIET_RT = /^(text\.(concat|equal|less|length|size|slice|code)|step\.taken)$/;

export function openedArrays(ir: CoreIR, fi: number, free: boolean[]): Opened | null {
  const f = ir.funcs[fi], n = f.params.length;
  const binds = new Map<number, number>();
  const bind = (e: SExpr) => { const i = e.k === "let" ? e.i : e.k === "attempt" ? e.res : e.k === "case" ? e.s : undefined; if (i !== undefined) binds.set(i, (binds.get(i) ?? 0) + 1); kids(e).forEach(bind); };
  bind(f.body);
  // An input, or a local set once to one.
  const of = new Map<number, number>(f.params.map((_, j) => [j, j]));
  const names = (e: SExpr) => { if (e.k === "let" && e.value.k === "local" && e.value.i < n && binds.get(e.i) === 1 && !e.check && !e.seeded) of.set(e.i, e.value.i); kids(e).forEach(names); };
  names(f.body);
  // An input a match or an attempt sets isn't what was opened.
  for (const j of binds.keys()) if (j < n) of.delete(j);
  const input = (e: SExpr | undefined) => (e?.k === "local" ? of.get(e.i) : undefined);
  const rowRead = (e: SExpr): boolean => e.k === "rt" && ARRAY_READ.test(e.fn) && !COLUMN_READ.test(e.fn);
  const reads = new Map<SExpr, number>(), writes = new Map<SExpr, number>(), on = new Set<SExpr>();
  // One node may stand in two places: what either refuses, both do.
  const not = new Set<SExpr>();
  // The inputs read as arrays.
  const arrayIn = new Set<number>();
  const seen = (e: SExpr) => { if (rowRead(e)) { const j = input((e as Rt).args[0]); if (j !== undefined) arrayIn.add(j); } kids(e).forEach(seen); };
  seen(f.body);
  // Whether e, worked out, may move an opened array's buffer.
  const moves = (e: SExpr): boolean => {
    switch (e.k) {
      case "rt":
        if (e.host) return true;
        if (rowRead(e)) { if (input(e.args[0]) === undefined) return true; }
        else if (!COLUMN_READ.test(e.fn) && !NUMBERS_RT.test(e.fn) && !QUIET_RT.test(e.fn)) return true;
        break;
      case "call": if (e.cps || !free[e.fn]) return true; break;
      // An array's fields are made once and kept: not beside a write.
      case "get": case "field": case "tag": if (input(e.rec) !== undefined && arrayIn.has(input(e.rec)!)) return true; break;
      case "attempt": if (e.spent || e.resumes) return true; break;
      case "num": case "int": case "bool": case "text": case "local": case "let": case "if": case "op": case "make": case "new": case "fail": case "zero": case "case": case "closure": break;
      default: return true;
    }
    return kids(e).some(moves);
  };
  const own = (a: SExpr, j?: number): a is Rt => a.k === "rt" && OWNED.test(a.fn) && !a.host && a.args.length === 3 && input(a.args[0]) !== undefined && (j === undefined || input(a.args[0]) === j);
  // Whether what follows a write of input j named r only hands r on in j's
  // place to next rounds, and does nothing before that that may move a buffer.
  const steps = new Map<number, Rt>();
  const reads1 = (e: SExpr, r: number): boolean => (e.k === "local" && e.i === r) || kids(e).some((x) => reads1(x, r));
  const waits = (e: SExpr, r: number, j: number): boolean => {
    const plain = (x: SExpr) => !reads1(x, r) && !moves(x);
    switch (e.k) {
      case "let": return (step(e)?.args.slice(1).every(plain) ?? plain(e.value)) && waits(e.body, r, j);
      case "if": return plain(e.cond) && waits(e.then, r, j) && waits(e.else, r, j);
      case "case": return plain(e.scrut) && e.arms.every((a) => !a || waits(a, r, j));
      case "attempt": return plain(e.body) && !e.spent && !e.resumes && waits(e.ok, r, j) && waits(e.otherwise, r, j);
      case "call": if (e.fn === fi && e.tail && !e.cps) return e.args.every((a, k) => (k === j ? a.k === "local" && a.i === r : own(a, k) ? a.args.slice(1).every(plain) : plain(a)));
    }
    return !reads1(e, r);
  };
  const step = (e: Extract<SExpr, { k: "let" }>): Rt | null => {
    const v = e.value;
    return own(v) && binds.get(e.i) === 1 && !e.check && !e.seeded && !v.args.slice(1).some(moves) && waits(e.body, e.i, input(v.args[0])!) ? v : null;
  };
  const take = (e: SExpr, open: boolean) => {
    if (e.k === "rt" && rowRead(e)) { const j = input(e.args[0]); if (open && j !== undefined) reads.set(e, j); else not.add(e); }
    if (e.k === "call" && e.fn === fi && e.tail) not.add(e);
    kids(e).forEach((x) => take(x, open));
  };
  // A value worked out where the arrays are open or not: open still?
  const value = (e: SExpr, open: boolean): boolean => { const still = open && !moves(e); take(e, still); return still; };
  const walk = (e: SExpr, open: boolean): void => {
    switch (e.k) {
      case "let": {
        const v = open ? step(e) : null;
        if (v) {
          v.args.slice(1).forEach((a) => take(a, true));
          writes.set(v, input(v.args[0])!); steps.set(e.i, v);
          walk(e.body, true); return;
        }
        walk(e.body, value(e.value, open)); return;
      }
      case "if": { const o = value(e.cond, open); walk(e.then, o); walk(e.else, o); return; }
      case "case": { const o = value(e.scrut, open); for (const a of e.arms) if (a) walk(a, o); return; }
      case "attempt": { const o = value(e.body, open) && !e.spent && !e.resumes; walk(e.ok, o); walk(e.otherwise, o); return; }
      case "call":
        if (e.fn === fi && e.tail && !e.cps) {
          const parts = e.args.flatMap((a, j) => (own(a, j) ? a.args.slice(1) : [a]));
          const still = open && !parts.some(moves);
          parts.forEach((a) => take(a, still));
          e.args.forEach((a, j) => { if (own(a, j)) { if (still) writes.set(a, j); else not.add(a); } });
          if (still) on.add(e); else not.add(e);
          return;
        }
    }
    value(e, open);
  };
  walk(f.body, true);
  // Read as open after a write some other place refuses: none of it.
  if ([...steps.values()].some((v) => not.has(v))) return null;
  for (const x of not) { reads.delete(x); writes.delete(x); on.delete(x); }
  if (!reads.size || !on.size) return null;
  const written = new Set(writes.values());
  const arrays = [...new Set([...reads.values(), ...written])].sort((a, b) => a - b);
  const stepOf = (a: SExpr) => { const v = a.k === "local" ? steps.get(a.i) : undefined; return v && writes.get(v); };
  // A next round that hands another array on in an opened one's place
  // opens again.
  for (const e of on) if (e.k === "call" && !arrays.every((j) => input(e.args[j]) === j || writes.has(e.args[j]) || stepOf(e.args[j]) === j)) on.delete(e);
  return on.size ? { arrays, written, reads, writes, on, steps } : null;
}
