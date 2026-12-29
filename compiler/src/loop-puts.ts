// A small function that replaces items of the array it is given, put in
// place in the loops that call it (fannkuch's `swapped`, called for every
// pair a flip turns around). The array such a loop goes round with is then
// changed by the loop itself, so the C printer can keep it open: where its
// items are and who holds it, asked once and not at each read and replace
// (c.ts `opened`). As a call, the array went in and came back a new value
// each time.
//
// Its inputs become lets of the loop, in order, so what it does is done as
// before. Not one whose call is itself something counted or kept
// (inline-small.ts inlineCalls says which), or that calls or goes round
// anything of its own.

import { isArray, kids, mapKids, mapLocals, tidied, type CoreIR, type SExpr } from "./scalar.ts";
import { calls, found, size } from "./sexpr.ts";

const SMALL = 60;

export function loopPuts(ir: CoreIR): number {
  // A replace in an array it was given, as its answer.
  const puts = (e: SExpr): number => {
    if (e.k === "let") return puts(e.body);
    if (e.k !== "rt" || !/^array\.replaceAt\.a\d+$/.test(e.fn)) return -1;
    return e.args[0].k === "local" ? e.args[0].i : puts(e.args[0]);
  };
  const plain = (e: SExpr): boolean =>
    (["let", "local", "num", "bool", "int", "if", "op"].includes(e.k) || (e.k === "rt" && !e.host) || (e.k === "attempt" && !e.resumes && !e.spent)) && kids(e).every(plain);
  const can = ir.funcs.map((g) => {
    if (g.inner || g.partial || g.spends || g.budgeted || g.multi || g.piece || g.value || g.bail !== undefined || !isArray(g.result) || size(g.body) > SMALL) return false;
    const at = puts(g.body);
    return at >= 0 && at < g.params.length && plain(g.body);
  });
  if (!can.includes(true)) return 0;
  let made = 0;
  ir.funcs.forEach((f, fi) => {
    if (!found(f.body, (e) => e.k === "call" && e.fn === fi && !!e.tail) || !can.some((c, g) => c && calls(f.body, g))) return;
    const put = (e: SExpr): SExpr => {
      const r = mapKids(e, put);
      if (r.k !== "call" || r.cps || !can[r.fn]) return r;
      // An input given a local as it is reads that local: one is set again
      // only as a round ends, and nothing here ends one.
      const g = ir.funcs[r.fn], at = g.locals.map((t, j) => { const a = r.args[j]; return j < g.params.length && a.k === "local" ? a.i : f.locals.push(t) - 1; });
      made++;
      return r.args.reduceRight<SExpr>((body, value, j) => (value.k === "local" ? body : { k: "let", i: at[j], value, body }), mapLocals(g.body, (i) => at[i]));
    };
    f.body = put(f.body);
    f.body = tidied(f, fi).body;
  });
  return made;
}
