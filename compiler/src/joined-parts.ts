// A helper that gives a record back as its parts, joined into the loop that
// calls it (I3013, compiled JavaScript). call-parts.ts has such a helper
// give the first part as its answer and leave the others in the module's
// registers, for its caller to read straight after. In a loop that is a
// call and a trip through a shared array of Float64s for every item:
// glider's motes, drawn on or let out afresh, were half its run.
//
// Here the helper's body stands where its call did, and each place it
// answers sets the caller's own locals (`parts.to`) rather than the
// registers. No record is made, whichever branch answers: that is why this
// waits for call-parts.ts to have taken the record apart. Joined before
// that, a helper giving one of two records made one for every item, and
// glider took half as long again (GAPS.md, JP2). A helper giving anything
// else back stays a call, as V8 joins those itself where it is worth it.
//
// Changes no bit of any answer: the same is worked out in the same order.
// Prior art: LLVM's inliner followed by scalar replacement of aggregates
// (each returned part a phi).

import { loops, placeable, reached, stops, untail } from "./inline-small.ts";
import { size } from "./sexpr.ts";
import { mapKids, mapLocals, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";

// The largest body joined, and the largest loop made so: V8 leaves a very
// long function slow for longer.
const MAX_BODY = 400, MAX_LOOP = 1500;

type Let = Extract<SExpr, { k: "let" }>;
type Rt = Extract<SExpr, { k: "rt" }>;
type Call = Extract<SExpr, { k: "call" }>;
const OUT = "parts.out.", IN = "parts.in.";
const gives = (e: SExpr): e is Rt => e.k === "rt" && e.fn.startsWith(OUT);
const named = (x: SExpr) => x.k === "local" || x.k === "num" || x.k === "int" || x.k === "bool" || x.k === "text";
const slotsOf = (e: Rt) => e.fn.slice(OUT.length).split(".").map(Number);

// For each function, the registers every answer of it leaves parts in, or
// null where one of its answers leaves none. An answer that is a call
// leaves what that call leaves; a loop going round again adds nothing.
function registers(ir: CoreIR): (number[] | null)[] {
  const known: (number[] | null | undefined)[] = [];
  const of = (i: number): number[] | null => {
    if (known[i] !== undefined) return known[i]!;
    known[i] = null;
    const all = new Set<string>();
    const go = (e: SExpr): boolean => {
      switch (e.k) {
        case "let": return go(e.body);
        case "if": return go(e.then) && go(e.else);
        case "case": return e.arms.every((a) => !a || go(a));
        case "call": {
          if (e.cps) return false;
          if (e.fn === i) return true;
          const s = of(e.fn);
          return !!s && !!all.add(s.join());
        }
        default: return gives(e) && !!all.add(slotsOf(e).join());
      }
    };
    const f = ir.funcs[i];
    if (!f.value && go(f.body) && all.size === 1) known[i] = [...all][0].split(",").map(Number);
    return known[i]!;
  };
  return ir.funcs.map((_, i) => of(i));
}
const ends = (e: SExpr, to: (x: SExpr) => SExpr): SExpr => {
  switch (e.k) {
    case "let": return { ...e, body: ends(e.body, to) };
    case "if": return { ...e, then: ends(e.then, to), else: ends(e.else, to) };
    case "case": return { ...e, arms: e.arms.map((a) => a && ends(a, to)) };
    default: return to(e);
  }
};

export function joinedParts(ir: CoreIR, divergent: (i: number) => boolean): number {
  const reach = reached(ir), slots = registers(ir);
  const can = ir.funcs.map((g, i) => slots[i] !== null && size(g.body) <= MAX_BODY && placeable(g, i, reach, divergent, true));
  let n = 0;
  ir.funcs.forEach((f, fi) => {
    if (stops(f.body) || !loops(f.body, fi)) return;
    let room = MAX_LOOP - size(f.body);
    const go = (e: SExpr): SExpr => {
      const r = mapKids(e, go);
      return r.k === "let" ? joined(f, r) ?? r : r;
    };
    const fits = (v: SExpr): v is Call => v.k === "call" && !v.cps && v.fn !== fi && can[v.fn] && !reach[v.fn].has(fi) && size(ir.funcs[v.fn].body) <= room;
    // v's body where v stood, each of its answers handed to `to`.
    const placed = (v: Call, to: (x: SExpr) => SExpr): SExpr => {
      const g = ir.funcs[v.fn], at = g.locals.map((t) => f.locals.push(t) - 1);
      room -= size(g.body);
      return v.args.reduceRight<SExpr>((b, value, j) => ({ k: "let", i: at[j], value, body: b }), ends(mapLocals(untail(g.body), (i) => at[i]), to));
    };
    const joined = (f: SFunc, e: Let): SExpr | null => {
      const v = e.value;
      if (e.check || e.seeded || !fits(v) || v.tail) return null;
      const regs = slots[v.fn]!;
      // The registers read straight after the call.
      const to = new Map<number, number>();
      const part = (s: number, t: SFunc["locals"][number]) => { if (!to.has(s)) to.set(s, f.locals.push(t) - 1); return to.get(s)!; };
      const taken = (b: SExpr): SExpr => {
        if (b.k !== "let" || b.value.k !== "rt" || !b.value.fn.startsWith(IN)) return b;
        return { ...b, value: { k: "local", i: part(Number(b.value.fn.slice(IN.length)), f.locals[b.i]) }, body: taken(b.body) };
      };
      const body = taken(e.body);
      if ([...to.keys()].some((s) => !regs.includes(s))) return null;
      const read = new Set(to.keys());
      n++;
      const answer = (x: SExpr): SExpr => {
        // An answer that is a call: its registers read. (Put in place too, it
        // gained nothing in glider: the rare branch.)
        if (x.k === "call") {
          const first = f.locals.push(f.locals[e.i]) - 1;
          return { k: "let", i: first, value: x, body: { k: "rt", fn: "parts.to", args: [{ k: "local", i: first }, ...[...read].flatMap((s): SExpr[] => [{ k: "local", i: to.get(s)! }, { k: "rt", fn: IN + s, args: [] }])] } };
        }
        // A part nobody reads is still worked out where that takes more
        // than naming it, as it was.
        const r = x as Rt;
        return { ...r, fn: "parts.to", args: [r.args[0], ...slotsOf(r).flatMap((s, j): SExpr[] => { const v = r.args[j + 1]; return read.has(s) || !named(v) ? [{ k: "local", i: part(s, ir.partSlots![s - 1]) }, v] : []; })] };
      };
      return { ...e, value: placed(v, answer), body };
    };
    f.body = go(f.body);
  });
  return n;
}
