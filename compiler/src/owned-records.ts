// A record rebuilt from its own fields, written in place where nobody else
// can see the one it was made from (C93 s5, IN-PLACE.md): machine's
// `set register` and `stepped` make a Machine from the last one's fields
// with one or two changed, every step.
//
// holders.ts says, per value (C327f), which `make`s are given fields of
// one local of their type whose record nobody else holds, the make
// counting as giving the local away. Each such make writes the changed
// fields into that local's value (core-js.ts prints it, keeping a value
// made outside, which isn't one of its classes, or a kept constant, as
// it was). one-holder.ts decided by type: one Depot held twice kept every
// Depot a copy.
//
// What is read of a value after it was changed elsewhere, as `stepped`
// reads `machine.pc` after `executed` took `machine`, was read before: each
// function reads the fields of such a local where the local is bound, so
// a field always says what it said when the value was named. That holds
// only where every field read is of a local bound by a parameter or a let:
// a closure captures a copy, and a type read through a match or another
// value's field is left as it was.

import type { Code, Id } from "../../ters/src/model.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { settle } from "./ir-again.ts";
import { holders, type Holders } from "./holders.ts";
import { distinctTakes, movedChecks } from "./item-takes.ts";
import { kids, mapKids, type CoreIR, type LType, type RType, type SExpr, type SFunc } from "./scalar.ts";
import { found, nodesReplaced, replaceNodes } from "./sexpr.ts";

const isD = (t: LType | undefined, d: RType) => typeof t === "object" && t !== null && "variant" in t && t.key === d.key;

export function ownedRecords(ir: CoreIR, code: Code, info: Info, names: Record<Id, string>, main: Id, shared?: () => Holders): number {
  let n = 0;
  const roots = ir.funcs.flatMap((g, i) => (g.def === main && !g.inner ? [i] : []));
  // Two items taken out of an array and put back, on both sides of a
  // check that their indices differ (C404, item-takes.ts).
  const checked = distinctTakes(ir);
  settle(`records ${main}`, ir);
  let h = (shared && !checked ? shared : () => holders(ir, roots))();
  // A copy of a function for the calls giving it a record nobody else
  // holds, where its other calls don't (C386: the hail's `kicked`, given
  // stone b taken out of the stones and stone a still held by them).
  if (h.split.size) { splitCalls(ir, h.split); settle(`split records ${main}`, ir); h = holders(ir, roots); }
  const into = h.into;
  const types = ir.records.filter((d) => !d.mutable && d.fields.length
    && ir.funcs.some((f) => found(f.body, (e) => e.k === "make" && e.t.key === d.key && rootOf(e, d) !== null)) && readable(ir, d));
  // Every type's makes in one walk: `into` knows them by node, and a walk
  // makes the nodes again.
  const byKey = new Map(types.map((d) => [d.key, d])), wrote = new Set<RType>();
  for (const f of ir.funcs) f.body = inPlace(f.body, byKey, (m, d) => { if (!into.has(m)) return false; n++; wrote.add(d); return true; });
  for (const d of types) {
    if (!wrote.has(d)) continue;
    for (const f of ir.funcs) { copyCaptures(ir, f, d); snapshot(f, d); }
  }
  if (wrote.size) ir.written = new Set([...(ir.written ?? []), ...wrote]);
  return n;
}

// Each function some calls are split off to, copied once for them.
function splitCalls(ir: CoreIR, split: Map<SExpr, number[]>): void {
  const copies = new Map<number, number>(), to = new Map<SExpr, (e: SExpr) => SExpr>();
  // Each node of a copy its own: what is known of a node is known by it.
  const deep = (e: SExpr): SExpr => { const x = mapKids(e, deep); return x === e ? { ...e } : x; };
  for (const e of split.keys()) {
    if (e.k !== "call") continue;
    let c = copies.get(e.fn);
    if (c === undefined) {
      const g = ir.funcs[e.fn];
      c = ir.funcs.push({ ...g, locals: [...g.locals], body: deep(nodesReplaced(to)(g.body)) }) - 1;
      copies.set(e.fn, c);
    }
    const fn = c;
    to.set(e, (x) => ({ ...x, fn }) as SExpr);
  }
  // (In the functions there were: a copy has the calls split before it.)
  const made = ir.funcs.splice(ir.funcs.length - copies.size);
  movedChecks(replaceNodes(ir, to));
  ir.funcs.push(...made);
}


// The local whose fields a `make` of d is made from, when all of those of
// its type are one local's (and there is one).
function rootOf(e: Extract<SExpr, { k: "make" }>, d: RType): number | null {
  let got: number | null = null;
  for (const a of e.args) {
    if (a.k !== "get" || a.t.key !== d.key) continue;
    if (a.rec.k !== "local") return null;
    if (got !== null && got !== a.rec.i) return null;
    got = a.rec.i;
  }
  return got;
}

// Every field of d read is of a local a parameter or a let binds, or of a
// closure's capture; a closure captures one of d only from a local (or
// its own capture), and a match never binds one.
function readable(ir: CoreIR, d: RType): boolean {
  for (const f of ir.funcs) {
    const lets = new Set<number>();
    const walk = (e: SExpr): boolean => {
      if (e.k === "let") lets.add(e.i);
      if (e.k === "get" && e.t.key === d.key && !(e.rec.k === "cap" || (e.rec.k === "local" && (e.rec.i < f.params.length || lets.has(e.rec.i))))) return false;
      if (e.k === "closure" && e.caps.some((c) => c.k !== "local" && c.k !== "cap" && isD(typeOfCap(ir, e, c), d))) return false;
      if (e.k === "case" && isD(f.locals[e.s], d)) return false;
      return kids(e).every(walk);
    };
    if (!walk(f.body)) return false;
  }
  return true;
}
const typeOfCap = (ir: CoreIR, e: Extract<SExpr, { k: "closure" }>, c: SExpr): LType | undefined => ir.shapes[e.shape]?.caps[e.caps.indexOf(c)];

// A closure capturing a local of d captures a copy, made of the fields as
// they were when the local was named (snapshot): the closure may run after
// the value was written in place.
function copyCaptures(ir: CoreIR, f: SFunc, d: RType): void {
  const go = (e: SExpr): SExpr => {
    const x = mapKids(e, go);
    if (x.k !== "closure") return x;
    return { ...x, caps: x.caps.map((c) => (c.k === "local" && isD(f.locals[c.i], d) ? { k: "make", t: d, args: d.fields.map((_, i) => ({ k: "get", rec: c, t: d, i })) } : c)) };
  };
  f.body = go(f.body);
  void ir;
}

// The `make`s of these types in e made from fields of one local, that
// holders says may be written into it: last in its function, or anywhere the local isn't used
// after (C386: the hail's kick of stone b put in place in the replace
// that puts it back), its fields read where it was named (snapshot).
type Make = Extract<SExpr, { k: "make" }>;
function inPlace(e: SExpr, types: Map<string, RType>, may: (m: Make, d: RType) => boolean): SExpr {
  const x = mapKids(e, (k) => inPlace(k, types, may));
  const d = x.k === "make" ? types.get(x.t.key) : undefined;
  if (!d || x.k !== "make" || e.k !== "make") return x;
  const y = rootOf(x, d);
  if (y === null || !may(e, d)) return x;
  const same = x.args.flatMap((a, i) => (a.k === "get" && a.t.key === d.key && a.i === i ? [i] : []));
  return { ...x, into: y, same };
}

// Each local of d whose fields f reads has them read where it is bound:
// a parameter's at the start, a let's at the start of its body.
function snapshot(f: SFunc, d: RType): void {
  const reads = new Map<number, Map<number, number>>(); // local -> field -> snapshot local
  const collect = (e: SExpr) => {
    if (e.k === "get" && e.t.key === d.key && e.rec.k === "local") {
      const m = reads.get(e.rec.i) ?? new Map<number, number>();
      if (!m.has(e.i)) { m.set(e.i, f.locals.length); f.locals.push(d.fields[e.i].t); }
      reads.set(e.rec.i, m);
    }
    kids(e).forEach(collect);
  };
  collect(f.body);
  if (!reads.size) return;
  const bindings = (y: number, body: SExpr): SExpr => {
    const m = reads.get(y);
    if (!m) return body;
    return [...m].reduceRight<SExpr>((acc, [i, s]) => ({ k: "let", i: s, value: { k: "get", rec: { k: "local", i: y }, t: d, i }, body: acc }), body);
  };
  const swap = (e: SExpr): SExpr => {
    if (e.k === "get" && e.t.key === d.key && e.rec.k === "local") return { k: "local", i: reads.get(e.rec.i)!.get(e.i)! };
    if (e.k === "let") { const value = swap(e.value); return { ...e, value, body: bindings(e.i, swap(e.body)) }; }
    return mapKids(e, swap);
  };
  let body = swap(f.body);
  for (let y = f.params.length - 1; y >= 0; y--) body = bindings(y, body);
  f.body = body;
}

// For a target whose records are structs with no classes (WebAssembly, C56):
// each `make` written into a local becomes its changed fields, every input
// first (into new locals), then each written with `set`, the local its
// value; the record's fields become mutable. Gives how many it wrote so.
export function intoAsSets(ir: CoreIR): number {
  let n = 0;
  for (const f of ir.funcs) {
    const go = (e: SExpr): SExpr => {
      const x = mapKids(e, go);
      if (x.k !== "make" || x.into === undefined) return x;
      n++;
      const changed = x.args.flatMap((a, i) => (x.same?.includes(i) ? [] : [{ a, i, at: (f.locals.push(x.t.fields[i].t), f.locals.length - 1) }]));
      const into: SExpr = { k: "local", i: x.into };
      const sets = changed.reduceRight<SExpr>((acc, c) => ({ k: "set", rec: into, t: x.t, i: c.i, value: { k: "local", i: c.at }, then: acc }), into);
      return changed.reduceRight<SExpr>((acc, c) => ({ k: "let", i: c.at, value: c.a, body: acc }), sets);
    };
    f.body = go(f.body);
  }
  for (const d of ir.written ?? []) d.mutable = true;
  return n;
}
