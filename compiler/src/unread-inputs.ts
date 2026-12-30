// A loop's input it only hands on to its next turn, never reading it: gone,
// from the loop and from its calls (I3006). A fold over an array made a loop
// starts from its nil case's value and still carried what that case reads,
// so `fold xs { nil → counts, cons(x, rest) with s → replace in array(s, …) }`
// held `counts` twice as it began, and its first write copied the array
// (related-posts' `counted`, once a tag).
//
// Only an input that can hold something (a list, an array, a record), of a
// loop the lowering made and only ever calls, given a value already named: a
// call that works one out is left as it is.

import { kids, mapKids, mapLocals, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";

export function unreadInputs(ir: CoreIR): number {
  const { funcs } = ir;
  // By function, the inputs that may go.
  const gone = new Map<number, Set<number>>();
  funcs.forEach((f, fi) => {
    if (!f.inner || f.multi || f.answer !== undefined || f.value) return;
    const mine = new Set(f.params.flatMap((t, i) => (typeof t === "object" ? [i] : [])));
    let turns = false;
    const walk = (e: SExpr): void => {
      if (!mine.size) return;
      if (e.k === "local") { mine.delete(e.i); return; }
      // An input given a new value inside is read by what follows.
      if (e.k === "let") mine.delete(e.i);
      if (e.k === "call" && e.fn === fi) {
        turns = true;
        e.args.forEach((a, i) => { if (!(a.k === "local" && a.i === i)) walk(a); });
        return;
      }
      kids(e).forEach(walk);
    };
    walk(f.body);
    if (turns && mine.size) gone.set(fi, mine);
  });
  if (!gone.size) return 0;
  const named = (e: SExpr): boolean => e.k === "local" || (e.k === "get" && named(e.rec));
  const check = (e: SExpr): void => {
    if (e.k === "closure") { gone.delete(e.fn); if (e.d !== undefined) gone.delete(e.d); }
    if (e.k === "call") {
      const g = gone.get(e.fn);
      if (g) { if (e.cps) gone.delete(e.fn); else for (const i of [...g]) if (!named(e.args[i])) g.delete(i); }
    }
    kids(e).forEach(check);
  };
  for (const f of funcs) check(f.body);
  for (const [fi, g] of gone) if (!g.size) gone.delete(fi);
  if (!gone.size) return 0;
  const calls = (e: SExpr): boolean => (e.k === "call" && gone.has(e.fn)) || kids(e).some(calls);
  const rw = (e: SExpr): SExpr => {
    const r = mapKids(e, rw), g = r.k === "call" ? gone.get(r.fn) : undefined;
    return g && r.k === "call" ? { ...r, args: r.args.filter((_, i) => !g.has(i)) } : r;
  };
  let n = 0;
  funcs.forEach((f, fi) => {
    if (calls(f.body)) f.body = rw(f.body);
    const g = gone.get(fi);
    if (!g) return;
    n += g.size;
    without(f, g);
  });
  return n;
}

// f without these inputs, its other locals numbered down.
function without(f: SFunc, g: ReadonlySet<number>): void {
  const at = new Map<number, number>();
  f.locals.forEach((_, i) => { if (!g.has(i)) at.set(i, at.size); });
  f.body = mapLocals(f.body, (i) => at.get(i)!);
  f.params = f.params.filter((_, i) => !g.has(i));
  f.locals = f.locals.filter((_, i) => !g.has(i));
  // (By a local's number, with gaps: only some have one.)
  if (f.binders) { const b: SFunc["binders"] = []; f.binders.forEach((x, i) => { if (!g.has(i)) b[at.get(i)!] = x; }); f.binders = b; }
}
