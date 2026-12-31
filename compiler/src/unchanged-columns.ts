// Columns an item keeps aren't written back (I3015, compiled JavaScript). An
// array of records is an array per field (columns.ts), and a loop that makes
// each item anew from the one that was there writes every field of it, those
// it keeps too: glider's motes, most of which only drift, wrote six columns
// a tick where two had changed.
//
// Where a field's new value is the one just read from the same place of the
// same array, it isn't written. Which fields those are may hang on the way
// taken: a mote let out afresh writes all six. So where the item is what a
// choice gave, the write goes to the end of each of the choice's ways, and
// each writes what that way changed.
//
// The write is in place already, so nobody else holds the array (owned-
// arrays.ts), and what isn't written is the very number that is there.
// Anything done with the array between the read and the write, other than
// reading it, and the fields count as changed.

import { isFloat32, kids, mapKids, type CoreIR, type SExpr } from "./scalar.ts";
import { found, isLocal, size } from "./sexpr.ts";

type Rt = Extract<SExpr, { k: "rt" }>;
type Case = Extract<SExpr, { k: "case" }>;
// A local's value: column `k` of array `a` at `j` (all locals), as read.
interface Read { a: number; j: number; k: string }
type Known = ReadonlyMap<number, Read>;

const GET = /^array\.cget(\d+)\.a\d+$/, READS = /^array\.c(get\d+|length|in)\.a\d+$/, SET = /^array\.cset([\d_]+)(\.a\d+)$/;
// The most ways a write goes to, and the largest rest of the item's making
// that goes with it.
const WAYS = 4, REST = 80;

// A Float32 and its number are one value here.
const bare = (e: SExpr): SExpr => ((e.k === "get" || (e.k === "make" && e.into === undefined)) && isFloat32(e.t) ? bare(e.k === "get" ? e.rec : e.args[0]) : e);
const readOf = (e: SExpr, known: Known): Read | undefined => {
  const x = bare(e);
  if (x.k === "local") return known.get(x.i);
  const m = x.k === "rt" && GET.exec(x.fn);
  if (!m) return undefined;
  const [a, j] = (x as Rt).args;
  return a.k === "local" && j.k === "local" ? { a: a.i, j: j.i, k: m[1] } : undefined;
};
// Whether e does anything with array a but read it.
const touches = (e: SExpr, a: number): boolean =>
  isLocal(e, a) || (e.k === "rt" && READS.test(e.fn) && isLocal(e.args[0], a) ? e.args.slice(1) : kids(e)).some((x) => touches(x, a));
// What is still known once e is done.
const after = (e: SExpr, known: Known): Known => {
  const lost = new Set([...new Set([...known.values()].map((r) => r.a))].filter((a) => touches(e, a)));
  return lost.size ? new Map([...known].filter(([, r]) => !lost.has(r.a))) : known;
};
const bound = (i: number, value: SExpr, known: Known): Known => {
  const r = readOf(value, known), now = new Map([...after(value, known)].filter(([x, k]) => x !== i && k.a !== i && k.j !== i));
  if (r && r.a !== i && r.j !== i) now.set(i, r);
  return now;
};

// The write without the fields known to be as they were.
function thinned(e: Rt, known: Known): SExpr {
  const m = SET.exec(e.fn)!, [a, j, ...vs] = e.args;
  if (a.k !== "local" || j.k !== "local") return e;
  const ks = m[1].split("_"), changed = ks.map((k, i) => { const r = readOf(vs[i], known); return !(r && r.a === a.i && r.j === j.i && r.k === k); });
  if (changed.every((x) => x)) return e;
  const left = ks.filter((_, i) => changed[i]);
  return left.length ? { ...e, fn: `array.cset${left.join("_")}${m[2]}`, args: [a, j, ...vs.filter((_, i) => changed[i])] } : a;
}
const writes = (e: SExpr) => found(e, (x) => x.k === "rt" && SET.test(x.fn));
// How many ways e ends, where every one of them gives its parts; or 0.
const ways = (e: SExpr): number => {
  switch (e.k) {
    case "let": return ways(e.body);
    case "if": { const a = ways(e.then), b = a && ways(e.else); return b && a + b; }
    case "case": { const all = e.arms.map((x) => (x ? ways(x) : null)); return all.includes(0) ? 0 : all.reduce<number>((n, x) => n + (x ?? 0), 0); }
    default: return e.k === "rt" && e.fn === "parts.to" ? 1 : 0;
  }
};
// lets of plain values down to one write of plain values.
const toWrite = (e: SExpr): Rt | null => (e.k === "let" ? (!e.check && !e.seeded && bare(e.value).k === "local" ? toWrite(e.body) : null) : e.k === "rt" && SET.test(e.fn) && e.args.every((x) => bare(x).k === "local") ? e : null);

export function unchangedColumns(ir: CoreIR): number {
  let n = 0;
  for (const f of ir.funcs) {
    if (!writes(f.body)) continue;
    const go = (e: SExpr, known: Known): SExpr => {
      switch (e.k) {
        case "let": {
          const w = !e.check && !e.seeded ? toWrite(e.body) : null, m = w ? ways(e.value) : 0;
          if (w && m > 1 && m <= WAYS && size(e.body) <= REST) {
            const t = f.locals[(w.args[0] as Extract<SExpr, { k: "local" }>).i];
            const was = n;
            const sent = (x: SExpr, known: Known): SExpr => {
              switch (x.k) {
                case "let": return { ...x, value: go(x.value, known), body: sent(x.body, bound(x.i, x.value, known)) };
                case "if": { const k = after(x.cond, known); return { ...x, then: sent(x.then, k), else: sent(x.else, k), t }; }
                case "case": { const k = after(x.scrut, known); return { ...x, arms: x.arms.map((a) => a && sent(a, k)), result: t } as Case; }
                default: {
                  // Each part set, as `parts.to` sets it, then the write.
                  const to = x as Rt, sets: [number, SExpr][] = [[e.i, to.args[0]]];
                  for (let j = 1; j < to.args.length; j += 2) sets.push([(to.args[j] as Extract<SExpr, { k: "local" }>).i, to.args[j + 1]]);
                  return go(sets.reduceRight<SExpr>((body, [i, value]) => ({ k: "let", i, value, body }), e.body), known);
                }
              }
            };
            if (w.args[0].k === "local") {
              const r = sent(e.value, known);
              if (n > was) return r;
            }
          }
          return { ...e, value: go(e.value, known), body: go(e.body, bound(e.i, e.value, known)) };
        }
        case "if": { const k = after(e.cond, known); return { ...e, cond: go(e.cond, known), then: go(e.then, k), else: go(e.else, k) }; }
        case "case": { const k = after(e.scrut, known); return { ...e, scrut: go(e.scrut, known), arms: e.arms.map((a) => a && go(a, k)) }; }
        case "rt": {
          if (!SET.test(e.fn)) break;
          const r = thinned(e, e.args.slice(1).reduce((k, x) => after(x, k), known));
          if (r !== e) { n++; return r; }
          break;
        }
        // Worked out one after another, each once.
        case "call": case "op": case "make": case "new": case "apply": break;
        // Whatever else, which may run a part of it again.
        default: return mapKids(e, (x) => go(x, new Map()));
      }
      let k = known;
      return mapKids(e, (x) => { const r = go(x, k); k = after(x, k); return r; });
    };
    f.body = go(f.body, new Map());
  }
  return n;
}
