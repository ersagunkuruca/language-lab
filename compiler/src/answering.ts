// Which functions really may have no answer (I2027 for C, I2030 for
// JavaScript). A definition not known to end is lowered as one that may
// have none, since a budget running out in it is no answer (scalar.ts). Where
// no budget is ever counted in it, it has none only if something in its body fails or aborts, or if a
// function it calls may have none: worked out from the calls, least first,
// so functions calling each other in turn, none of which can fail, all
// answer. A call of one is not checked, and it can be put in the loop it
// is part of (inline-small.ts inlineCalls).
//
// Not a function given as a value, one with several answers, or one that
// stops and goes on later: what calls those expects what their types say.

import { fails, kids, type CoreIR, type SExpr } from "./scalar.ts";

export function answering(ir: CoreIR): number {
  const { funcs } = ir;
  const held = new Set<number>();
  const later = (e: SExpr): boolean => {
    if (e.k === "closure") { held.add(e.fn); if (e.d !== undefined) held.add(e.d); }
    const own = e.k === "handle" || e.k === "released" || e.k === "search" || e.k === "choose" || ((e.k === "call" || e.k === "apply" || e.k === "world") && !!e.cps);
    return kids(e).map(later).some((x) => x) || own;
  };
  const stops = funcs.map((g) => later(g.body));
  const asked = funcs.flatMap((g, i) => (g.partial && !g.inner && !g.spends && !g.budgeted && !g.multi && !g.piece && !g.value && g.bail === undefined && !held.has(i) && !stops[i] ? [i] : []));
  // What an attempt tries may fail and be caught, by one of the runtime's
  // reads or the program's own fail; an abort goes on through it, and a
  // function called there that may have no answer may be one that aborts.
  const caught = (e: SExpr): boolean => e.k === "fail" || (e.k === "rt" && !e.host ? e.args.every(caught) : e.k !== "abort" && e.k !== "world" && !(e.k === "rt" && e.host) && !(e.k === "call" && funcs[e.fn].partial) && !(e.k === "apply" && e.t.partial) && kids(e).every(caught));
  const may = (e: SExpr): boolean => {
    if (e.k === "attempt") return !(caught(e.body) || !may(e.body)) || may(e.ok) || may(e.otherwise);
    if (e.k === "rt") try { return fails({ ...e, args: [] }, funcs) || e.args.some(may); } catch { return true; }
    return e.k === "fail" || e.k === "abort" || (e.k === "world" && e.aborts) || (e.k === "call" && !!funcs[e.fn].partial) || (e.k === "apply" && !!e.t.partial) || kids(e).some(may);
  };
  for (const i of asked) funcs[i].partial = false;
  for (let more = true; more; ) { more = false; for (const i of asked) if (!funcs[i].partial && may(funcs[i].body)) more = funcs[i].partial = true; }
  return asked.filter((i) => !funcs[i].partial).length;
}
