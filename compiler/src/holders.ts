// One holder, decided per value (C327f, the holders half of
// ALLOCATIONS-2026-11-24's per-value analysis), on the lowered IR every
// printer reads. A `replace at` whose array nobody else can see again is
// written in place (`replaceOwned`), whatever other arrays of its type do.
// one-holder.ts decides by type, for the whole program, so one array of a
// type with two holders keeps every replace of that type a version
// (mnist's gradient beside its parameters, C334).
//
// Two questions, both by the order the code runs:
//
// - **Where the value came from** (its holders on arrival): a new array
//   (`empty`, `of`, a range) has one; a replace, push or push front gives
//   back the one it was given; a record made here holds what it was made
//   of, field by field; a call gives what its function gives back on every
//   path; a parameter has what every call of its function gives it, when
//   its only callers are direct calls in the program. An array has its
//   items' holders too, as a list does: an item read from a slot that is
//   then replaced (a map in place) has what the array gave it. Anything else
//   (read out of data, captured, from the runtime or the world) may have
//   more than one.
// - **Whether the local holding it is used once** (linear, with borrows):
//   a local may be read (an item, a length, given to a function that only
//   reads it) any number of times, then given away once (replaced, put in
//   data, given to a function that keeps or changes it, answered); nothing
//   may use it after. A record taken apart gives each field away
//   separately. The two arms of an `if` or a match are separate paths;
//   everything else (a search's body and what it does otherwise, a
//   handler and its body) is one path, so a value changed in a search
//   that ran out isn't read again by what is tried next.
//
// Values start as having one holder and only move to more (a fixpoint, as
// in Perceus's and Lean 4's borrow inference over a program's functions).

import { replaceNodes } from "./sexpr.ts";
import { isArray, isTable, isData, isFn, isRecord, kids, type CoreIR, type LType, type SExpr, type SFunc } from "./scalar.ts";
import { bodyFacts } from "./body-facts.ts";
import { itemTakes } from "./item-takes.ts";
import { originalOf } from "../../ters/src/lang/prelude-ids.ts";
import { TREES } from "../../ters/src/lang/library.ts";

// The library's `array append` (array-list.ts): what it gives holds the
// items of both arrays it was given, and nothing else (C386: the hail's
// stones and the new ones laid on, whose items have one holder each).
let appendDef: string | undefined;
const isAppend = (def: string) => originalOf(def) === (appendDef ??= Object.entries(TREES.names ?? {}).find(([, n]) => n === "array append")?.[0] ?? "");

// The abstract holders of a value: one ("U"), maybe more ("S"), not yet
// known ("T", the start of the fixpoint), a record's, field by field, or
// a value of a data type (a list) with one holder, `it` what is in it
// (each item, and whatever its cases hold but more of the type).
type AV = "T" | "U" | "S" | { f: AV[] } | { it: AV };
// (An array with one holder is { it }, what its items have.)

const meet = (a: AV, b: AV): AV => {
  if (a === "T") return b;
  if (b === "T") return a;
  if (a === "S" || b === "S") return "S";
  if (a === "U" && b === "U") return "U";
  if (typeof a === "object" && typeof b === "object") {
    if ("f" in a && "f" in b && a.f.length === b.f.length) return { f: a.f.map((x, i) => meet(x, b.f[i])) };
    if ("it" in a && "it" in b) return { it: meet(a.it, b.it) };
  }
  return "S";
};
const same = (a: AV, b: AV): boolean => {
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  if ("f" in a && "f" in b) return a.f.length === b.f.length && a.f.every((x, i) => same(x, b.f[i]));
  return "it" in a && "it" in b && same(a.it, b.it);
};
// Kept a few levels deep: a type holding another that holds it would
// nest without end.
const capped = (v: AV, n = 6): AV => (typeof v !== "object" ? v : n === 0 ? "S" : "f" in v ? { f: v.f.map((x) => capped(x, n - 1)) } : { it: capped(v.it, n - 1) });
// What a call may lend its answer, as the caller then knows it shared: a
// local, or a local's field.
const lendable = (a: SExpr) => a.k === "local" || ((a.k === "get" || a.k === "field") && a.rec.k === "local");
const fieldsOf = (r: AV): AV[] | null => (typeof r === "object" && "f" in r ? r.f : null);
// One holder: a table's, or an array's (with what its items have).
const one = (v: AV | undefined) => v === "U" || (typeof v === "object" && "it" in v);
const uses = (e: SExpr, a: number): boolean => (e.k === "local" && e.i === a) || kids(e).some((k) => uses(k, a));
// Whether e replaces the item at local j of local a before anything else
// happens to a, on every path: through lets, and a call's inputs, the
// replace one of them and a in no other.
const replacedAt = (e: SExpr, a: number, j: number): boolean => {
  const at = (x: SExpr) => x.k === "rt" && (op(x) === "replaceAt" || op(x) === "replaceOwned") && x.args[0]?.k === "local" && x.args[0].i === a && x.args[1]?.k === "local" && x.args[1].i === j && !x.args.slice(1).some((y) => uses(y, a));
  if (at(e)) return true;
  if (e.k === "let") return !uses(e.value, a) && replacedAt(e.body, a, j);
  if (e.k === "call") { const ks = e.args.filter((x) => uses(x, a)); return ks.length === 1 && replacedAt(ks[0], a, j); }
  return false;
};

// Holding nothing written in place (no array, table or record, in it or
// in what it holds): it may be held anywhere (a number, a text, a list of
// texts, a function, whose captures are read as shared).
const writable = (t: LType, seen: Set<object>): boolean => {
  if (typeof t !== "object") return t === "host";
  if (isArray(t) || isTable(t) || isRecord(t)) return true;
  if (!isData(t) || seen.has(t)) return false;
  seen.add(t);
  return t.cases.some((c) => c.fields.some((x) => writable(x.t, seen)));
};
const plainOf = new Map<LType, boolean>();
const plain = (t: LType | undefined) => {
  if (t === undefined) return false;
  let p = plainOf.get(t);
  if (p === undefined) plainOf.set(t, (p = !writable(t, new Set())));
  return p;
};

const flat = (t: LType | undefined) => t !== undefined && isRecord(t) && t.fields.every((x) => plain(x.t));
// The local a record is made from fields of, when every field of its type
// it is given is that local's.
const fieldOf = (a: SExpr, key: string, y?: number) => a.k === "get" && a.t.key === key && a.rec.k === "local" && (y === undefined || a.rec.i === y);
const rebuilds = (e: SExpr & { k: "make" }): number | null => {
  const ys = e.args.flatMap((a) => (a.k === "get" && a.t.key === e.t.key ? [a.rec.k === "local" ? a.rec.i : -1] : []));
  return ys.length && ys.every((y) => y >= 0 && y === ys[0]) ? ys[0] : null;
};

const ARRAY_OP = /^array\.(\w+)\.a\d+$/;
// Only reading the array given first.
// A rest, a drop or a slice is another view on the buffer, which a replace
// in place sees (the runtime marks the buffer shared when it's made).
const READS = new Set(["length", "lengthb", "get", "getb", "at", "atb", "first", "items", "has", "peek", "rest", "drop", "slice", "t:has", "t:size", "t:at", "t:atb", "t:atv", "t:entries", "t:keys"]);
// The runtime's maps on the threads (core-js.ts map.worth, map.pure, and
// c.ts's par:*) read the array they're given and make a new one; its keep,
// all, any and first there only read theirs (C371: the hail's touches
// kept by a function that reads the stones).
const READS_RT = /^((map|keep|all|any|first)\.(worth|pure)$|par:)/;
// Making a new one.
const MAKES = new Set(["empty", "of", "ofItems", "from", "range", "rangeF", "copies", "concat", "stridedProducts", "stridedProductsDual", "t:empty"]);
// Giving back the one given first, changed.
const PASSES = new Set(["replaceAt", "replaceOwned", "push", "pushOwned", "pushFront", "pushFrontOwned", "t:put", "t:remove", "t:putOwned", "t:removeOwned"]);
// A table's (a map's or a hash set's, C63h) runtime functions, as `t:…`:
// a put or a remove gives back the table it was given, changed; the rest
// read it (an old version read again is rerooted, std.ts, but reads as
// it did).
const TABLE_OP = /^table\.(\w+)\.t\d+(?:\.e\d+)?(?:\.a\d+)?$/;
const op = (e: SExpr): string | null => {
  if (e.k !== "rt") return null;
  const a = ARRAY_OP.exec(e.fn);
  if (a) return a[1];
  const t = TABLE_OP.exec(e.fn);
  return t ? `t:${t[1]}` : null;
};

export interface Holders {
  // The replaces, pushes, puts and removes whose array or table has one
  // holder, the last to use it.
  owned: Set<SExpr>;
  // Whether what function i is given as input j always has one holder.
  one: (i: number, j: number) => boolean;
  // The records made from fields of one local of their type that has one
  // holder, none of those fields read again (owned-records.ts writes such
  // a make into the local when it is last in its function).
  into: Set<SExpr>;
  // Calls giving a record with one holder as input j to a function that
  // makes a record from its fields, where the function's other calls give
  // it records held elsewhere (C386): a copy of the function for these
  // calls may write into what it is given.
  split: Map<SExpr, number[]>;
}

// takes: functions whose first input is to be counted as given away, not
// read (owned-arrays.ts's maps, asking whether each map could write into
// the array it was given).
// kept: whether a definition with no inputs, giving an array or a table, is
// worked out once and kept (C371, I1611): what is written in place then is
// safe with the printer keeping that array: as keptConstants said
// (owned-arrays.ts), or where it wasn't asked, none is.
export function holders(ir: CoreIR, roots: number[] = [], takes = new Set<number>(), kept: (g: SFunc) => boolean = (g) => g.fresh === false): Holders {
  const makesNew = (g: SFunc) => (isArray(g.result) || isTable(g.result)) && !kept(g);
  const { funcs } = ir;
  // Items taken out of an array and put back changed (item-takes.ts).
  const items = itemTakes(ir, plain);
  const facts = bodyFacts(ir);
  const appended = funcs.map((g) => isAppend(g.def));
  // Functions only called directly: their parameters come from their
  // calls. Others (roots, closures' code, the runtime's) get anything.
  const outside = new Set<number>(roots);
  const called = new Set<number>();
  // Function types whose closures the runtime, the world or a root may be
  // handed (so may call): any type inside what they're given.
  const loose = new Set<string>();
  const seen = new Set<object>();
  const looseIn = (t: LType | null | undefined): void => {
    if (!t || typeof t !== "object" || seen.has(t)) return;
    seen.add(t);
    if (isFn(t)) { loose.add(t.key); t.params.forEach(looseIn); looseIn(t.result); return; }
    if (isRecord(t)) t.fields.forEach((x) => looseIn(x.t));
    else if (isData(t)) t.cases.forEach((c) => c.fields.forEach((x) => looseIn(x.t)));
    else if ("item" in t) looseIn(t.item);
    else if ("keyT" in t) { looseIn(t.keyT as LType); looseIn(t.value); }
  };
  // What a function's body says of others, by itself: its calls, `both`s
  // and closures (with their types and derivatives), the functions the
  // runtime is handed by their numbers, and what it hands out.
  type Said = { both: number[]; fns: number[]; called: number[]; codes: [number, string][]; outside: number[]; loose: string[]; types: (LType | null | undefined)[]; results: number[] };
  const saidOf = (g: SFunc): Said => {
    const s: Said = { both: [], fns: [], called: [], codes: [], outside: [], loose: [], types: [], results: [] };
    // What a value handed out may hold, from what it is made of: a
    // closure, or any of the types of the locals, calls and fields it reads
    // (a literal holds none; what the runtime or the world gives is theirs).
    const handed = (a: SExpr): void => {
      switch (a.k) {
        case "closure": s.loose.push(a.t.key); return;
        case "local": s.types.push(g.locals[a.i]); return;
        case "call": s.results.push(a.fn); return;
        case "apply": s.types.push(a.t.result); return;
        case "get": s.types.push(a.t.fields[a.i]?.t); return;
        case "field": s.types.push(a.t.cases[a.c]?.fields[a.i]?.t); return;
        case "cap": s.types.push(ir.shapes[a.shape]?.caps[a.i]); return;
        case "let": return handed(a.body);
        case "if": handed(a.then); return handed(a.else);
        case "case": a.arms.forEach((x) => x && handed(x)); return;
        // Made by the runtime from what it was given, already counted.
        case "rt": case "world": case "op": return;
      }
      kids(a).forEach(handed);
    };
    const look = (e: SExpr): void => {
      if (e.k === "rt" && e.fn === "both.pure") { const c = e.args[0]; s.both.push(c?.k === "closure" ? c.fn : -1); }
      if (e.k === "call") { s.called.push(e.fn); s.fns.push(e.fn); }
      if (e.k === "closure") { s.codes.push([e.fn, e.t.key]); s.fns.push(e.fn); if (e.d !== undefined) s.outside.push(e.d); }
      // A function the runtime is handed by its number (a whole part of the
      // name: not the digits an id starts with, as `handleK:8li2…`).
      if (e.k === "rt") for (const m of e.fn.matchAll(/:(\d+)(?=:|$)/g)) s.outside.push(Number(m[1]));
      if (e.k === "rt" || e.k === "world") {
        for (const a of e.args) handed(a);
        if (e.k === "world") s.types.push(e.t);
      }
      kids(e).forEach(look);
    };
    look(g.body);
    return { ...s, fns: [...new Set(s.fns)], called: [...new Set(s.called)], types: [...new Set(s.types)], results: [...new Set(s.results)] };
  };
  const unreached = new Set<number>();
  // Definitions a printer runs by their sites.
  const sited = new Set<string>([...(ir.drawSites ?? []).flatMap((d) => [d.at, d.vertex, d.fragment]), ...(ir.sharedSites ?? []).map((d) => d.at), ...(ir.nearSites ?? []).map((d) => d.at)].filter((x): x is string => !!x));
  // Each closure code's type.
  const codeOf = new Map<number, string>();
  // The functions each function's `both`s run.
  const bothOf = new Map<number, number[]>();
  // Who looks at what each function works out (its calls' callers, a
  // closure code's makers and appliers, a `both`'s), to work only on what
  // a change reaches.
  const callers = funcs.map(() => new Set<number>());
  const applies = funcs.map(() => new Set<string>());
  const edges = funcs.map((): number[] => []);
  const codesOf = (k: string) => [...codeOf].flatMap(([c, t]) => (t === k ? [c] : []));
  funcs.forEach((g, self) => {
    const f = facts(self), s = f.at("said", () => saidOf(g));
    if (s.both.length) { bothOf.set(self, [...s.both]); for (const c of s.both) callers[c]?.add(self); }
    for (const c of s.called) called.add(c);
    for (const c of s.fns) { callers[c]?.add(self); edges[self].push(c); }
    for (const k of f.named.applied) applies[self].add(k);
    for (const [c, k] of s.codes) codeOf.set(c, k);
    for (const c of s.outside) outside.add(c);
    for (const k of s.loose) loose.add(k);
    s.types.forEach(looseIn);
    for (const c of s.results) looseIn(funcs[c]?.result);
  });
  for (const r of roots) { funcs[r]?.params.forEach(looseIn); looseIn(funcs[r]?.result); }
  const away = new Set([...(ir.awayMaps ?? []).map((a) => a.fn), ...(ir.threadSites ?? []).map((t) => t.at)]);
  // A closure's code is called only by the program's applies when its type
  // is never handed out: its inputs are what those give.
  const inner = (k: string) => !loose.has("*") && !loose.has(k);
  // Reached from the roots (and what the runtime, the threads and the
  // printers run) by calls, closures made and `both`s: a function only
  // its own copies call (a map's fold left unused by its specialised copy)
  // gives nothing to a closure's code.
  const reach = new Set<number>();
  if (roots.length) {
    const todo = funcs.flatMap((g, i) => (outside.has(i) || away.has(g.def) || sited.has(g.def) ? [i] : []));
    for (const r of todo) reach.add(r);
    while (todo.length) {
      const i = todo.pop()!;
      for (const c of edges[i] ?? []) if (!reach.has(c)) { reach.add(c); todo.push(c); }
      // A closure's code is run by the applies of its type.
      for (const k of applies[i]) for (const c of codesOf(k)) if (!reach.has(c)) { reach.add(c); todo.push(c); }
    }
  }
  funcs.forEach((g, i) => {
    const code = codeOf.get(i);
    // Nothing calls it: not looked at (what it would give a closure's
    // code isn't given).
    if (roots.length ? !reach.has(i) : code === undefined && !called.has(i) && !outside.has(i) && !away.has(g.def) && !sited.has(g.def)) unreached.add(i);
    if (code !== undefined ? !inner(code) : !called.has(i)) outside.add(i);
    if (away.has(g.def)) outside.add(i);
  });
  // The codes of each type the program's applies run.
  const codes = new Map<string, number[]>();
  for (const [c, k] of codeOf) (codes.get(k) ?? codes.set(k, []).get(k)!).push(c);
  applies.forEach((ks, f) => ks.forEach((k) => (codes.get(k) ?? []).forEach((c) => callers[c].add(f))));

  // Parameters a function never looks at: not used, or only handed on to
  // its own calls of itself in the same place (a fold's input it ignores).
  const dead = funcs.map((g, i) => facts(i).at("dead", () => {
    const live = new Set<number>();
    const look = (e: SExpr) => {
      if (e.k === "local") live.add(e.i);
      if (e.k === "call" && e.fn === i) { e.args.forEach((a, j) => { if (!(a.k === "local" && a.i === j)) look(a); }); return; }
      kids(e).forEach(look);
    };
    look(g.body);
    return g.params.map((_, j) => !live.has(j));
  }));
  // Which parameters a function only reads (borrows), to a fixpoint.
  // (A fold moving an array's items out takes the array, item-takes.ts.)
  const reads = funcs.map((g, i) => g.params.map((_, j) => !(j === 0 && takes.has(i)) && !items.moved.has(`${i}:${j}`)));
  // And which it only reads or gives back part of (lends to its answer):
  // the caller still holds it, and the answer shares it.
  const lends = reads.map((r) => [...r]);
  // And of a record it lends, which fields the answer may hold (null: it
  // may hold the record itself, or it isn't known which): the others are
  // still only the caller's (OB1: `side of(b, s)` gives one of an order
  // book's sides, and the table of live orders beside them isn't shared).
  const lentFields: (Set<number> | null)[][] = reads.map((r) => r.map(() => new Set<number>()));
  // Each function's locals (whole) and record locals' fields used once.
  const once = funcs.map((g) => g.locals.map(() => true));
  const fieldOnce = funcs.map(() => new Map<string, boolean>());
  // What each closure code gives away of what it captured.
  const capGiven = funcs.map(() => new Set<number>());
  // The makes from fields of one local that give it away (gives below).
  const madeGiven = new Set<SExpr>();
  const params: AV[][] = funcs.map((g, i) => g.params.map((_, j) => (outside.has(i) || (codeOf.has(i) && j === 0) ? "S" : "T")));
  const results: AV[] = funcs.map(() => "T");

  // Set when what a function's callers read of it changed: what it only
  // reads, lends, or gives of what it captured; its inputs' holders.
  let spread = false;
  const wake = (i: number) => { if (!queued.has(i)) { queued.add(i); queue.push(i); } };
  let queue: number[] = [];
  const queued = new Set<number>();
  const next = () => { const i = queue[head++]; if (head > 4096 && head * 2 > queue.length) { queue = queue.slice(head); head = 0; } queued.delete(i); return i; };
  let head = 0;
  // What callers read of a function, as text, until it changes.
  const lentAs: (string | undefined)[] = [];
  const bits = (xs: boolean[]) => xs.map(Number).join("");
  const lending = (c: number): string => (lentAs[c] ??= funcs[c] ? `${bits(dead[c])}.${bits(reads[c])}.${bits(lends[c])}.${lentFields[c].map((x) => (x ? [...x].sort((a, b) => a - b).join("+") : "*")).join()}.${[...capGiven[c]].sort((a, b) => a - b).join("+")}` : "");
  // One function's uses, from its body and what the functions it calls do
  // with what they are given: its locals (and fields) used more than once,
  // the makes giving their record away, its captures given away, and its
  // locals given away or lent to its answer.
  type Uses = { off: Set<number>; offF: Set<string>; made: Set<SExpr>; caps: Set<number>; given: Set<number>; lent: Set<number>; lentOf: Map<number, Set<number>> };
  const linear = (self: number) => {
    const f = facts(self), u = f.at(`uses ${f.named.fns.map(lending).join()}`, () => usesOf(self));
    u.off.forEach((i) => { once[self][i] = false; });
    u.offF.forEach((k) => fieldOnce[self].set(k, false));
    u.made.forEach((e) => madeGiven.add(e));
    u.caps.forEach((i) => { if (!capGiven[self].has(i)) { capGiven[self].add(i); spread = true; } });
    funcs[self].params.forEach((_, j) => {
      if (reads[self][j] && (u.given.has(j) || u.lent.has(j) || u.lentOf.has(j))) { reads[self][j] = false; spread = true; }
      if (lends[self][j] && u.given.has(j)) { lends[self][j] = false; spread = true; }
      const known = lentFields[self][j], now = u.lentOf.get(j);
      if (known && u.lent.has(j)) { lentFields[self][j] = null; spread = true; }
      else if (known && now) for (const f of now) if (!known.has(f)) { known.add(f); spread = true; }
    });
    if (spread) lentAs[self] = undefined;
  };
  const usesOf = (self: number): Uses => {
    const g = funcs[self], u: Uses = { off: new Set(), offF: new Set(), made: new Set(), caps: new Set(), given: new Set(), lent: new Set(), lentOf: new Map() };
    // State on a path: locals given away whole, and fields given away.
    // What a path added is logged, so the arms of a match each start from
    // the state before it without copying it.
    type St = { gone: Set<number>; took: Map<number, Set<number>>; log: number[] };
    const goes = (s: St, i: number) => { if (!s.gone.has(i)) { s.gone.add(i); s.log.push(i, -1); } };
    const took = (s: St, i: number, f: number) => s.took.get(i)?.has(f) ?? false;
    const takes = (s: St, i: number, f: number) => { let t = s.took.get(i); if (!t) s.took.set(i, (t = new Set())); if (!t.has(f)) { t.add(f); s.log.push(i, f); } };
    const off = (i: number) => { u.off.add(i); };
    const offF = (k: string) => { u.offF.add(k); };
    const borrow = (i: number, s: St) => { if (s.gone.has(i)) off(i); s.took.get(i)?.forEach((f) => offF(`${i}.${f}`)); };
    const give = (i: number, s: St) => { borrow(i, s); goes(s, i); };
    // A local given as two inputs of one call: the callee could read one
    // after changing the other.
    const twice = (xs: SExpr[], to?: number) => {
      const seen = new Set<number>();
      // A closure among them holds what it captured while the call runs.
      xs.forEach((x, j) => {
        if (to !== undefined && dead[to]?.[j]) return;
        for (const y of x.k === "closure" ? x.caps : [x]) if (y.k === "local") { if (seen.has(y.i)) off(y.i); seen.add(y.i); }
      });
    };
    const walk = (e: SExpr, s: St, read: boolean): void => {
      switch (e.k) {
        case "local": return plain(g.locals[e.i]) ? undefined : read ? borrow(e.i, s) : give(e.i, s);
        case "get": {
          // A field only read is borrowed, as a local is.
          if (e.rec.k === "local") { const k = `${e.rec.i}.${e.i}`; if (plain(e.t.fields[e.i]?.t)) return; if (s.gone.has(e.rec.i) || took(s, e.rec.i, e.i)) offF(k); if (!read) takes(s, e.rec.i, e.i); return; }
          return walk(e.rec, s, false);
        }
        // So is a case's field, the match's local its value.
        case "field": {
          if (e.rec.k === "local") { const k = `${e.rec.i}.${e.i}`; if (plain(e.t.cases[e.c]?.fields[e.i]?.t)) return; if (s.gone.has(e.rec.i) || took(s, e.rec.i, e.i)) offF(k); if (!read) takes(s, e.rec.i, e.i); return; }
          return walk(e.rec, s, false);
        }
        // An attempt's body, then what it gives on an answer or what it
        // does otherwise, which are two paths as an if's arms are (C371:
        // `keep`'s loop pushes an item it keeps onto the array it is
        // making, else hands the array on as it is). What the body gave
        // away is gone on both.
        case "if": case "case": case "attempt": {
          // A match only looks at its value; its arms take its fields.
          // A body that is a push or a replace of a local, which fails only
          // where an input does, before the local is given: it is given on
          // the answer's path alone (`append`'s fold: `first(push(r, at(b,
          // i)), r)`).
          let kept = -1;
          if (e.k === "attempt") {
            const b = e.body, o = b.k === "rt" ? op(b) : null, x = b.k === "rt" ? b.args[0] : undefined;
            if (b.k === "rt" && o !== null && PASSES.has(o) && x?.k === "local" && !b.args.slice(1).some((y) => uses(y, x.i))) {
              kept = x.i;
              twice(b.args);
              inputs(b.args.slice(1).map((a): [SExpr, boolean] => [a, false]), s);
            } else walk(e.body, s, false);
          } else walk(e.k === "if" ? e.cond : e.scrut, s, e.k === "if" || e.scrut.k === "local");
          const arms = e.k === "attempt" ? [e.ok, e.otherwise] : e.k === "if" ? [e.then, e.else] : e.arms.filter((a): a is SExpr => !!a);
          const start = s.log.length, ends: number[] = [];
          for (const [j, a] of arms.entries()) {
            if (kept >= 0 && j === 0 && !plain(g.locals[kept])) give(kept, s);
            walk(a, s, false);
            for (let j = start; j < s.log.length; j += 2) { const i = s.log[j], f = s.log[j + 1]; ends.push(i, f); if (f < 0) s.gone.delete(i); else s.took.get(i)?.delete(f); }
            s.log.length = start;
          }
          for (let j = 0; j < ends.length; j += 2) if (ends[j + 1] < 0) goes(s, ends[j]); else takes(s, ends[j], ends[j + 1]);
          return;
        }
        case "op": for (const a of e.args) walk(a, s, true); return;
        // A closure capturing a record of plain fields captures a copy
        // where the record is written in place (owned-records.ts).
        // So does one given to a function that only reads (calls) it, whose
        // code only reads what it captured: it is gone when the call ends.
        case "closure": e.caps.forEach((c, k) => walk(c, s, (c.k === "local" && flat(g.locals[c.i])) || (read && !capGiven[e.fn]?.has(k)))); return;
        case "rt": { const o = op(e), r = (o !== null && READS.has(o)) || READS_RT.test(e.fn); twice(e.args); inputs(e.args.map((a) => [a, r]), s); return; }
        // An input the callee never looks at isn't a use (a local there
        // may be given away beside it).
        case "call": twice(e.args, e.fn); inputs(e.args.flatMap((a, j): [SExpr, boolean][] => (dead[e.fn]?.[j] && a.k === "local" ? [] : [[a, (reads[e.fn]?.[j] ?? false) || (!!lends[e.fn]?.[j] && lendable(a)) || !!dead[e.fn]?.[j]]])), s); return;
        // Calling a function only reads it.
        case "apply": twice([e.fn, ...e.args]); inputs([[e.fn, true], ...e.args.map((a): [SExpr, boolean] => [a, false])], s); return;
        // A record made from fields of one local of its type may be written
        // into it (owned-records.ts): that gives the local, whole; its
        // fields named there go with it.
        case "make": {
          const y = rebuilds(e);
          if (y === null) { inputs(e.args.map((a) => [a, false]), s); return; }
          inputs(e.args.flatMap((a): [SExpr, boolean][] => (fieldOf(a, e.t.key, y) ? [] : [[a, false]])), s);
          for (const a of e.args) if (fieldOf(a, e.t.key, y)) walk(a, s, false);
          if (s.gone.has(y)) off(y);
          goes(s, y);
          return;
        }
        default: for (const k of kids(e)) walk(k, s, false);
      }
    };
    // A call's inputs, in order, but a local given whole is given when
    // the call runs, after every input is worked out: `replace(a, i,
    // item at(a, i))` reads a before giving it.
    // So is a local's field: a record made of a machine's fields and one
    // worked out from the machine reads them first.
    const handed = (a: SExpr) => a.k === "local" || (a.k === "get" && a.rec.k === "local");
    const inputs = (xs: [SExpr, boolean][], s: St) => {
      for (const [a, read] of xs) if (read || !handed(a)) walk(a, s, read);
      for (const [a, read] of xs) if (!read && handed(a)) walk(a, s, false);
    };
    walk(g.body, { gone: new Set(), took: new Map(), log: [] }, false);
    // A parameter only borrowed: never given away whole nor in part.
    const { given, lent } = u;
    // How a value is used: only read (0), part of what the function gives
    // back (1), or given away otherwise (2). A part read out of a value is
    // used as the value only where the part is (a let's local, a match's),
    // and a number, a Bool or a text never: `first` of a set of texts only
    // reads the set; of a set of records, it lends it to its answer.
    const gives = (e: SExpr, m: 0 | 1 | 2): void => {
      const by = (x: number): 0 | 1 | 2 => (given.has(x) ? 2 : lent.has(x) || u.lentOf.has(x) ? 1 : 0);
      const lentPart = (x: number, f: number) => { let fs = u.lentOf.get(x); if (!fs) u.lentOf.set(x, (fs = new Set())); fs.add(f); };
      switch (e.k) {
        case "local": if (m && !plain(g.locals[e.i])) (m === 2 ? given : lent).add(e.i); return;
        case "get": case "field": {
          const t = e.k === "get" ? e.t.fields[e.i]?.t : e.t.cases[e.c]?.fields[e.i]?.t;
          if (e.k === "get" && e.rec.k === "local" && m === 1) { if (!plain(t)) lentPart(e.rec.i, e.i); return; }
          return gives(e.rec, plain(t) ? 0 : m);
        }
        // A record made from fields of y may be written into y (owned-
        // records.ts), which gives y away; not where what is made is only
        // read (‹on pad›'s `minus(p, pad.middle)`, inlined, its y kept
        // from p), which is then left a new record (G30a).
        case "make": { const y = rebuilds(e); if (y !== null && m) { given.add(y); u.made.add(e); } for (const a of e.args) gives(a, m); return; }
        case "new": for (const a of e.args) gives(a, m); return;
        case "let": gives(e.body, m); return gives(e.value, by(e.i));
        // An attempt's answer is used as its local is, a let's value (OB1:
        // `first(smallest key(m), else …)` only reads m).
        case "attempt": gives(e.ok, m); gives(e.otherwise, m); return gives(e.body, by(e.res));
        case "case": e.arms.forEach((a) => a && gives(a, m)); return gives(e.scrut, by(e.s));
        case "if": gives(e.cond, 0); gives(e.then, m); gives(e.else, m); return;
        case "op": for (const a of e.args) gives(a, 0); return;
        // A closure only called: what it captured is only read, unless its
        // code gives it away (as walk reads it; C371: `touches of`'s flat
        // map over the stones' positions, its function capturing them).
        case "closure": e.caps.forEach((c, k) => gives(c, m === 0 && !capGiven[e.fn]?.has(k) ? 0 : 2)); return;
        case "apply": gives(e.fn, 0); for (const a of e.args) gives(a, 2); return;
        case "cap": if (m && !plain(ir.shapes[e.shape]?.caps[e.i]) && !capGiven[self].has(e.i)) u.caps.add(e.i); return;
        case "rt": { const o = op(e), r = (o !== null && READS.has(o)) || READS_RT.test(e.fn); e.args.forEach((a) => gives(a, r ? 0 : 2)); return; }
        case "call": e.args.forEach((a, j) => {
          const fs = lentFields[e.fn]?.[j];
          if (m === 1 && a.k === "local" && fs && lends[e.fn]?.[j] && !reads[e.fn]?.[j] && isRecord(g.locals[a.i])) { fs.forEach((f) => lentPart(a.i, f)); return; }
          gives(a, reads[e.fn]?.[j] ? 0 : lends[e.fn]?.[j] ? m : 2);
        }); return;
        default: for (const k of kids(e)) gives(k, 2);
      }
    };
    gives(g.body, 1);
    return u;
  };

  // How many times local a is used on the way through f that uses it most
  // (one arm of an if or a case): whole, with its fields (j null), or
  // only whole (fieldsToo false); or field j of it. Its case being read
  // isn't a use: it holds nothing.
  const usesKept = new Map<string, number>();
  const usesIn = (f: number, a: number, j: number | null, fieldsToo = true): number => {
    const key = `${f}:${a}:${j}:${fieldsToo}`;
    const known = usesKept.get(key);
    if (known !== undefined) return known;
    const n = (e: SExpr): number => {
      if (e.k === "local") return e.i === a && j === null ? 1 : 0;
      if ((e.k === "get" || e.k === "field") && e.rec.k === "local" && e.rec.i === a) return j === null ? (fieldsToo ? 1 : 0) : e.i === j ? 1 : 0;
      if (e.k === "if") return n(e.cond) + Math.max(n(e.then), n(e.else));
      if (e.k === "tag" && e.rec.k === "local") return 0;
      if (e.k === "case") return (e.scrut.k === "local" ? 0 : n(e.scrut)) + e.arms.reduce((m, x) => Math.max(m, x ? n(x) : 0), 0);
      return kids(e).reduce((m, k) => m + n(k), 0);
    };
    const v = n(funcs[f].body);
    usesKept.set(key, v);
    return v;
  };
  // What the function being looked at gives others as inputs.
  let gave: [number, number, AV][] = [];
  // Calls whose answer is only read where it is given and gone after
  // (`value at(side of(b, s), i)`): what they are lent is shared no longer
  // than that (OB1). Read by a function that lends nothing on, or by the
  // runtime where what is inside is nothing written in place.
  const inside = (t: LType | undefined) => (t !== undefined && isArray(t) ? plain(t.item) : t !== undefined && isTable(t) && plain(t.keyT as LType) && plain(t.value as LType));
  const brief = (e: SExpr): Set<SExpr> => {
    const out = new Set<SExpr>();
    const look = (x: SExpr): void => {
      if (x.k === "call") x.args.forEach((a, j) => { if (a.k === "call" && reads[x.fn]?.[j] && !outside.has(x.fn)) out.add(a); });
      if (x.k === "rt" && READS.has(op(x) ?? "") && !["rest", "drop", "slice"].includes(op(x)!)) { const a = x.args[0]; if (a?.k === "call" && inside(funcs[a.fn]?.result)) out.add(a); }
      kids(x).forEach(look);
    };
    look(e);
    return out;
  };
  let briefly = new Set<SExpr>();
  // The holders of e's value, with env the locals'.
  const av = (self: number, e: SExpr, env: AV[], at: (e: SExpr, v: AV, env: AV[]) => void): AV => {
    const whole = once[self], fields = fieldOnce[self];
    // A local used only here (or a field of one, read only here), handed
    // to a function that only reads it or lends it to its answer: no one
    // holds it after, so what the function takes out of it keeps its
    // holders (List.turned of the list a map built, its items then moved).
    const dies = (a: SExpr): boolean =>
      (a.k === "local" && !plain(funcs[self].locals[a.i]) && usesIn(self, a.i, null) === 1) ||
      ((a.k === "get" || a.k === "field") && a.rec.k === "local" && usesIn(self, a.rec.i, null, false) === 0 && usesIn(self, a.rec.i, a.i) === 1);
    const v = ((): AV => {
      switch (e.k) {
        case "local": return whole[e.i] ? env[e.i] ?? "S" : "S";
        case "let": {
          env[e.i] = av(self, e.value, env, at);
          // An item read of an array with one holder whose slot is then
          // replaced, as a map in place does: the item's holders are the
          // ones the array gave it, the array no longer holding it.
          const v = e.value;
          if (v.k === "rt" && op(v) === "get" && v.args[0]?.k === "local" && v.args[1]?.k === "local" && whole[v.args[0].i]) {
            // (Not known yet while the array isn't.)
            const a = env[v.args[0].i];
            if ((a === "T" || (typeof a === "object" && "it" in a)) && replacedAt(e.body, v.args[0].i, v.args[1].i)) env[e.i] = a === "T" ? "T" : a.it;
          }
          // Or one a fold moves out of the array it takes (item-takes.ts).
          if (items.movedReads.has(e) && v.k === "rt" && v.args[0]?.k === "local") {
            const a = env[v.args[0].i];
            if (a === "T" || (typeof a === "object" && "it" in a)) env[e.i] = a === "T" ? "T" : a.it;
          }
          // Or one replaced later in a chain of replaces (item-takes.ts):
          // what the array's items have, or its stand-in, made here.
          const stand = items.taken.get(e);
          if (stand !== undefined && (v.k === "rt" || v.k === "call") && v.args[0]?.k === "local" && whole[v.args[0].i]) {
            const a = env[v.args[0].i];
            if (a === "T" || (typeof a === "object" && "it" in a)) env[e.i] = a === "T" ? "T" : stand === null ? a.it : meet(a.it, stand.k === "make" ? { f: stand.args.map((): AV => "S") } : "S");
          }
          return av(self, e.body, env, at);
        }
        case "if": av(self, e.cond, env, at); return meet(av(self, e.then, env, at), av(self, e.else, env, at));
        // An attempt's answer, in its local, then what it gives on an
        // answer or otherwise (C371).
        case "attempt": env[e.res] = av(self, e.body, env, at); return meet(av(self, e.ok, env, at), av(self, e.otherwise, env, at));
        case "case": {
          env[e.s] = av(self, e.scrut, env, at);
          return e.arms.reduce<AV>((m, a) => (a ? meet(m, av(self, a, env, at)) : m), "T");
        }
        case "get": {
          if (e.rec.k === "local") {
            const r = whole[e.rec.i] || fields.get(`${e.rec.i}.${e.i}`) !== false ? env[e.rec.i] : "S";
            // Not known yet: its fields aren't either.
            if (r === "T") return "T";
            return fields.get(`${e.rec.i}.${e.i}`) !== false ? fieldsOf(r)?.[e.i] ?? "S" : "S";
          }
          const r = av(self, e.rec, env, at);
          return r === "T" ? "T" : fieldsOf(r)?.[e.i] ?? "S";
        }
        // A case's field: more of the type is the value's own kind, the
        // rest what is in it.
        case "field": {
          const one = e.rec.k !== "local" || whole[e.rec.i] || fields.get(`${e.rec.i}.${e.i}`) !== false;
          const r = e.rec.k === "local" ? (one ? env[e.rec.i] ?? "S" : "S") : av(self, e.rec, env, at);
          if (r === "T") return "T";
          if (typeof r !== "object" || !("it" in r) || (e.rec.k === "local" && fields.get(`${e.rec.i}.${e.i}`) === false)) return "S";
          const t = e.t.cases[e.c]?.fields[e.i]?.t;
          return typeof t === "object" && isData(t) && t.key === e.t.key ? r : r.it;
        }
        case "new": {
          const fs = e.t.cases[e.c]?.fields ?? [];
          let it: AV = "T";
          for (const [i, a] of e.args.entries()) {
            const x = av(self, a, env, at), t = fs[i]?.t;
            if (typeof t === "object" && isData(t) && t.key === e.t.key) { if (x === "T") continue; if (typeof x !== "object" || !("it" in x)) { it = "S"; continue; } it = meet(it, x.it); } else if (!plain(t)) it = meet(it, x);
          }
          return capped({ it });
        }
        case "make": return capped({ f: e.args.map((a) => av(self, a, env, at)) });
        // No value: the other paths decide.
        case "fail": case "abort": kids(e).forEach((k) => av(self, k, env, at)); return "T";
        case "call": {
          const xs = e.args.map((a) => av(self, a, env, at));
          xs.forEach((x, j) => { const p = params[e.fn]; if (p && !outside.has(e.fn)) gave.push([e.fn, j, !dies(e.args[j]) && (reads[e.fn][j] || (lends[e.fn][j] && lendable(e.args[j]))) ? "S" : x]); });
          // What it lent its answer is shared with the answer from here on:
          // a local, or a local's field.
          e.args.forEach((a, j) => {
            if (reads[e.fn]?.[j] || !lends[e.fn]?.[j] || dies(a) || items.quiet.has(e) || briefly.has(e)) return;
            const part = lentFields[e.fn]?.[j];
            if (a.k === "local") {
              // Only the fields it lent, where those are known (a record not
              // looked at yet is looked at again when it is).
              const r = env[a.i], fs = fieldsOf(r);
              if (part && fs) env[a.i] = { f: fs.map((y, i) => (part.has(i) ? "S" : y)) };
              else if (!(part && r === "T")) env[a.i] = "S";
            }
            else if (a.k === "get" && a.rec.k === "local") { const r = env[a.rec.i], fs = fieldsOf(r); if (fs) env[a.rec.i] = { f: fs.map((y, i) => (i === a.i ? "S" : y)) }; }
            else if (a.k === "field" && a.rec.k === "local") env[a.rec.i] = "S";
          });
          // A definition with no inputs is worked out once and kept, unless
          // it gives an array or a table of a type something writes in place
          // (core-js.ts and wasm.ts `written`; wasm.ts keeps no table):
          // made again at each call.
          if (appended[e.fn] && xs.length === 2) {
            const [a, b] = xs;
            if (a === "T" || b === "T") return "T";
            if (typeof a === "object" && "it" in a && typeof b === "object" && "it" in b) return capped({ it: meet(a.it, b.it) });
          }
          return funcs[e.fn]?.params.length || (funcs[e.fn] && makesNew(funcs[e.fn])) ? results[e.fn] : "S";
        }
        case "apply": {
          av(self, e.fn, env, at);
          const xs = e.args.map((a) => av(self, a, env, at));
          const cs = inner(e.t.key) ? codes.get(e.t.key) ?? [] : [];
          for (const c of cs) xs.forEach((x, j) => { const p = params[c]; if (p && !outside.has(c) && j + 1 < p.length) gave.push([c, j + 1, x]); });
          return cs.length ? cs.reduce<AV>((m, c) => meet(m, results[c]), "T") : "S";
        }
        case "rt": {
          const xs = e.args.map((a) => av(self, a, env, at));
          const o = op(e);
          // `both` runs its function twice, on the threads or here: each
          // answer is what the function gives (a copy, from a worker).
          if (e.fn === "both.pure" || e.fn === "both.second") { const cs = bothOf.get(self) ?? [-1]; return cs.reduce<AV>((m, c) => meet(m, results[c] ?? "S"), "T"); }
          // An array: one holder, and what its items have (C327f part 4d).
          if (e.fn.startsWith("array.")) {
            if (o === "empty") return { it: "T" };
            if (o === "of") return { it: typeof xs[0] === "object" && "it" in xs[0] ? xs[0].it : xs[0] === "T" ? "T" : "S" };
            if (o === "ofItems") return { it: xs.reduce<AV>((m, x) => meet(m, x), "T") };
            if (o !== null && MAKES.has(o)) return { it: "S" };
            if (o !== null && PASSES.has(o)) return typeof xs[0] === "object" && "it" in xs[0] ? { it: capped(meet(xs[0].it, xs[xs.length - 1] ?? "S")) } : xs[0];
            return "S";
          }
          return o !== null && MAKES.has(o) ? "U" : o !== null && PASSES.has(o) ? xs[0] : "S";
        }
        default: kids(e).forEach((k) => av(self, k, env, at)); return "S";
      }
    })();
    at(e, v, env);
    return v;
  };
  // One function's holders, from its body, its inputs' and what it reads
  // of the functions it calls: its answer's, what it gives others, the
  // values of what is asked about after (an array replaced, a record given
  // to a call), and the makes that may be written into their record.
  type Held = { r: AV; gave: [number, number, AV][]; vals: [SExpr, AV][]; into: SExpr[] };
  const text = new Map<object, string>();
  const said = (v: AV): string => { if (typeof v !== "object") return v; let s = text.get(v); if (s === undefined) text.set(v, (s = "f" in v ? `{${v.f.map(said).join()}}` : `(${said(v.it)})`)); return s; };
  const usedAs: (string | undefined)[] = [];
  const answers = (c: number): string => { const g = funcs[c]; return g ? `${said(results[c])}${lending(c)}${outside.has(c) ? "o" : ""}${appended[c] ? "a" : ""}${g.params.length ? "" : makesNew(g) ? "n" : "v"}` : ""; };
  const held = (i: number): Held => {
    const f = facts(i);
    usedAs[i] ??= `${once[i].flatMap((x, j) => (x ? [] : [j])).join("+")} ${[...fieldOnce[i].keys()].sort().join("+")} ${items.of[i]}`;
    const key = `held ${params[i].map(said).join()} ${usedAs[i]} ${f.named.fns.map(answers).join()} ${f.named.applied.map((k) => (inner(k) ? (codes.get(k) ?? []).map((c) => `${c}:${params[c].length}${answers(c)}`).join("+") : "")).join()} ${(bothOf.get(i) ?? []).map((c) => (c < 0 ? "" : said(results[c]))).join()}`;
    return f.at(key, () => {
      const g: SFunc = funcs[i], asked = askedOf(i), vals: [SExpr, AV][] = [], into: SExpr[] = [];
      const env: AV[] = g.locals.map((_, j) => (j < g.params.length ? params[i][j] : "S"));
      gave = [];
      briefly = brief(g.body);
      const r = av(i, g.body, env, (e, v, env) => {
        if (asked.has(e)) vals.push([e, v]);
        if (e.k !== "make") return;
        const y = rebuilds(e);
        if (y === null) return;
        const ys = e.args.flatMap((a) => (a.k === "get" && fieldOf(a, e.t.key, y) ? [{ f: a.i }] : []));
        if (once[i][y] && fieldsOf(env[y]) !== null && ys.every((x) => fieldOnce[i].get(`${y}.${x.f}`) !== false)) into.push(e);
      });
      return { r, gave, vals, into };
    });
  };
  // The replaces, pushes, puts and removes of a function, and the values
  // asked about: the array each changes, and each local given to a call.
  const changes = (i: number) => facts(i).at("changes", () => {
    const out: (SExpr & { k: "rt" })[] = [];
    const look = (e: SExpr) => { if (e.k === "rt" && ["replaceAt", "push", "t:put", "t:remove"].includes(op(e) ?? "")) out.push(e); kids(e).forEach(look); };
    look(funcs[i].body);
    return out;
  });
  const askedOf = (i: number) => new Set<SExpr>([...changes(i).map((e) => e.args[0]), ...facts(i).named.calls.flatMap((e) => e.args.filter((a) => a.k === "local"))]);
  // What each function only reads, and which locals are used once, first:
  // they don't hang on holders, and a parameter taken as only read while
  // that was still being worked out would count what it's given as shared
  // for good (moths' `filed`, given a new grid each tick).
  const none: Holders = { owned: new Set(), one: () => false, into: new Set(), split: new Map() };
  const budget = () => 100 * funcs.length + 100;
  const reached = (i: number) => !unreached.has(i);
  funcs.forEach((_, i) => { if (reached(i)) wake(i); });
  for (let n = 0; head < queue.length; n++) {
    if (n > budget()) return none;
    const i = next();
    spread = false;
    linear(i);
    if (spread) callers[i].forEach((c) => { if (reached(c)) wake(c); });
  }
  funcs.forEach((_, i) => { if (!unreached.has(i)) wake(i); });
  for (let n = 0; head < queue.length; n++) {
    if (n > budget()) return none;
    const i = next();
    const h = held(i);
    for (const [c, j, x] of h.gave) { const p = params[c], m = meet(p[j], x); if (!same(m, p[j])) { p[j] = m; wake(c); } }
    const r = meet(results[i], h.r);
    if (!same(r, results[i])) { results[i] = r; callers[i].forEach((c) => { if (!unreached.has(c)) wake(c); }); }
  }
  // Each replace's array, as the fixpoint left it: it has one holder when
  // it arrived with one and the replace is the last that uses it.
  const owned = new Set<SExpr>();
  // (By function: a copy of one may share a local's use with it.)
  const valsOf = new Map<number, Map<SExpr, AV>>();
  const into = new Set<SExpr>();
  funcs.forEach((_, i) => {
    if (unreached.has(i)) return;
    const h = held(i);
    const vals = new Map(h.vals);
    valsOf.set(i, vals);
    for (const e of changes(i)) if (one(vals.get(e.args[0]))) owned.add(e);
    for (const e of h.into) if (madeGiven.has(e)) into.add(e);
  });
  // The calls a copy of their function may write into what they give.
  const split = new Map<SExpr, number[]>();
  const remade = funcs.map((g, i) => {
    if (unreached.has(i) || outside.has(i)) return new Set<number>();
    return facts(i).at("remade", () => {
    const ys = new Set<number>();
    // Last in the function, as owned-records.ts writes one.
    const look = (e: SExpr): void => {
      if (e.k === "let") return look(e.body);
      if (e.k === "if") { look(e.then); return look(e.else); }
      if (e.k === "case") return e.arms.forEach((a) => a && look(a));
      if (e.k === "make") { const y = rebuilds(e); if (y !== null && y < g.params.length) ys.add(y); }
    };
    look(g.body);
    return ys;
    });
  });
  funcs.forEach((g, i) => {
    if (unreached.has(i)) return;
    const vals = valsOf.get(i)!;
    for (const e of facts(i).named.calls) {
      if (e.cps || e.fn === i || !remade[e.fn]?.size) continue;
      const js = [...remade[e.fn]].filter((j) => { const a = e.args[j]; return a?.k === "local" && fieldsOf(vals.get(a) ?? "S") !== null && fieldsOf(params[e.fn][j]) === null; });
      if (js.length) split.set(e, js);
    }
  });
  return { owned, one: (i, j) => one(params[i]?.[j]), into, split };
}

// A runtime call by another of its functions.
export const renamed = (from: string | RegExp, by: string) => (e: SExpr): SExpr => (e.k === "rt" ? { ...e, fn: e.fn.replace(from, by) } : e);

// The replaces holders() finds, made `replaceOwned`, and the pushes it
// finds, marked for ownPushes to make `pushOwned` once columns.ts has read
// them as pushes (an array built by pushes may become columns); how many.
export function ownedPerValue(ir: CoreIR, roots: number[], shared?: SharedHolders): number {
  const owned = (shared ?? (() => holders(ir, roots)))().owned, to = new Map<SExpr, (e: SExpr) => SExpr>();
  for (const e of owned) if (e.k === "rt") {
    if (op(e) === "push") { if (!e.own) to.set(e, (x) => ({ ...x, own: true }) as SExpr); }
    else if (op(e) === "replaceAt") to.set(e, renamed("array.replaceAt.", "array.replaceOwned."));
  }
  const n = owned.size, moved = replaceNodes(ir, to);
  shared?.moved(moved);
  return n;
}

// holders() of these roots, worked out when first asked and kept: the
// passes after mapsInPlace read one answer (owned-arrays.ts, ownedPerValue,
// owned-tables.ts, and on WebAssembly owned-records.ts), as what they
// change between them (a replace made replaceOwned, a push marked own)
// changes nothing holders() reads. owned-pushes.ts puts calls in place,
// after which holders() knows more, so a pass after it asks again.
// `keep` gives it an answer already worked out: mapsInPlace's, where it
// wrote every map it found in place, the map then giving its array away
// as it was counted to. `moved`: a pass made some expressions again
// (sexpr.ts replaceNodes), and the answer is told of them by the new ones;
// `first`: what such a one was before any pass here made it again.
export type SharedHolders = (() => Holders) & { keep: (h: Holders) => void; moved: (by: ReadonlyMap<SExpr, SExpr>) => void; first: (e: SExpr) => SExpr };
export function movedHolders(h: Holders, by: ReadonlyMap<SExpr, SExpr>): Holders {
  if (!by.size) return h;
  const now = (e: SExpr) => by.get(e) ?? e;
  return { ...h, owned: new Set([...h.owned].map(now)), into: new Set([...h.into].map(now)), split: new Map([...h.split].map(([e, js]) => [now(e), js])) };
}
export function sharedHolders(ir: CoreIR, roots: number[]): SharedHolders {
  let h: Holders | undefined;
  const firsts = new Map<SExpr, SExpr>(), first = (e: SExpr) => firsts.get(e) ?? e;
  return Object.assign(() => (h ??= holders(ir, roots)), { keep: (x: Holders) => { h ??= x; }, moved: (by: ReadonlyMap<SExpr, SExpr>) => { for (const [was, now] of by) firsts.set(now, first(was)); if (h) h = movedHolders(h, by); }, first });
}

// Those pushes, where they are still pushes onto an array (not made
// columns' own), as copied by the passes since.
export function ownPushes(ir: CoreIR): void {
  const to = new Map<SExpr, (e: SExpr) => SExpr>();
  const look = (e: SExpr): void => { if (e.k === "rt" && e.own && op(e) === "push") to.set(e, renamed("array.push.", "array.pushOwned.")); kids(e).forEach(look); };
  ir.funcs.forEach((g) => look(g.body));
  replaceNodes(ir, to);
}
