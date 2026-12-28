// An item taken out of an array to be changed and put back where it was
// (C386, holders.ts): the hail's `impulse on` reads stones a and b, then
// replaces a and then b, each with a kicked copy of the stone it read.
//
//     let a = items item at(i, else stand-in)
//     let b = items item at(j, else stand-in)
//     replace(replace(items, i, kicked(a)), j, kicked(b))
//
// Stone b may be written in place: when b's kick runs, the array no
// longer holds what a's read gave (its slot is replaced already, or a
// is another slot), and slot j is replaced with what the kick gives.
// Stone a may not, as written: where i = j, a and b are the same stone,
// and b's kick reads it after a's. Behind a check that i ≠ j it may
// (distinctTakes, C404).
//
// So, for an array local `a` of a function whose every use is an item
// read bound by a let (`array get`, or a call of a function that is
// `array item at`: an attempt at `array at` or its stand-in) or the base
// of one chain of replaces (`replace`, or a call of a function that is
// one), a read y is taken when:
//
// - some replace in the chain is at an index written the same as y's
//   (locals, their fields, literals), and y is used only in the value it
//   puts there;
// - every other read of `a` is only looked at (its plain fields read, or
//   handed to functions that only do that) and only before that value is
//   worked out: in the values of the lets the chain is in, or the indices
//   and values of the replaces before it.
//
// Where two reads are at indices that differ by a check around them (the
// guard distinctTakes below puts there, C404), a read used after another's
// replace takes it too: its slot is another.
//
// Then what y holds is what the array's items hold (or its stand-in's),
// as holders.ts says of a map in place. And the reads of such an array
// don't count as lending it to their answer (none of them keeps what it
// read).

import { bodyFacts } from "./body-facts.ts";
import { kids, isArray, mapLocals, type CoreIR, type LType, type SExpr, type SFunc } from "./scalar.ts";
import { isLocal } from "./sexpr.ts";

const ARRAY_OP = /^array\.(\w+)\.a\d+$/;
const opOf = (e: SExpr): string | null => (e.k === "rt" ? ARRAY_OP.exec(e.fn)?.[1] ?? null : null);

export interface ItemTakes {
  // Folds moving an array's items out (moves below): `fn:param`, and the
  // lets reading each item.
  moved: Set<string>;
  movedReads: Set<SExpr>;
  // The let whose read is taken, with its stand-in (none for `array get`).
  taken: Map<SExpr, SExpr | null>;
  // The reads of such arrays (`item at` calls) not lending the array.
  quiet: Set<SExpr>;
  // Each function's own part of these, by a number: the same one only
  // where it is the same.
  of: number[];
}
type ItemsOf = Omit<ItemTakes, "of"> & { id: number };
let itemsMade = 0;

// The index of an item read or a replace, written so that the same text
// is the same number wherever it is in the function (lets bind once).
const stable = (ir: CoreIR, e: SExpr): boolean => e.k === "local" || e.k === "num" || e.k === "int" || (e.k === "get" && !e.t.mutable && !ir.written?.has(e.t) && stable(ir, e.rec));
const sameIndex = (a: SExpr, b: SExpr): boolean => {
  if (a.k !== b.k) return false;
  if (a.k === "local" && b.k === "local") return a.i === b.i;
  if ((a.k === "num" || a.k === "int") && (b.k === "num" || b.k === "int")) return a.v === b.v;
  if (a.k === "get" && b.k === "get") return a.i === b.i && a.t.key === b.t.key && sameIndex(a.rec, b.rec);
  return false;
};
// A stand-in: a record of literals, made afresh by its read.
const literal = (e: SExpr): boolean => e.k === "num" || e.k === "int" || e.k === "bool" || e.k === "text" || (e.k === "make" && e.args.every(literal));

// Item reads and replaces: `array get` and `replace at`, or calls of
// functions that are `array item at` (an attempt at `array at` or its
// stand-in) and `replace at`.
function shapes(ir: CoreIR) {
  const { funcs } = ir;
  const itemAt = funcs.map((g) => {
    const b = g.body;
    return g.params.length === 3 && b.k === "attempt" && !b.spent && !b.resumes && opOf(b.body) === "at" && b.body.k === "rt" && isLocal(b.body.args[0], 0) && isLocal(b.body.args[1], 1) && isLocal(b.ok, b.res) && isLocal(b.otherwise, 2);
  });
  const replacer = funcs.map((g) => {
    const b = g.body, o = opOf(b);
    return g.params.length === 3 && (o === "replaceAt" || o === "replaceOwned") && b.k === "rt" && b.args.every((a, j) => isLocal(a, j));
  });
  const read = (v: SExpr): { a: SExpr; at: SExpr; stand: SExpr | null; index: LType | undefined } | null => {
    if (v.k === "rt" && opOf(v) === "get") return { a: v.args[0], at: v.args[1], stand: null, index: undefined };
    if (v.k === "call" && !v.cps && itemAt[v.fn]) return { a: v.args[0], at: v.args[1], stand: v.args[2], index: funcs[v.fn].params[1] };
    return null;
  };
  const replace = (e: SExpr): SExpr[] | null => {
    if (e.k === "rt" && (opOf(e) === "replaceAt" || opOf(e) === "replaceOwned")) return e.args;
    if (e.k === "call" && !e.cps && replacer[e.fn]) return e.args;
    return null;
  };
  // What a call of function c is to these (body-facts.ts).
  const calledAs = (c: number): string => (itemAt[c] ? "i" : replacer[c] ? "r" : "");
  return { read, replace, calledAs };
}

// The checks distinctTakes puts around a function's reads and replaces:
// the two indices they find differ in the check's `then`.
const distinct = new WeakMap<SExpr, [SExpr, SExpr]>();
// Those checks, where a pass made them again (sexpr.ts replaceNodes).
export function movedChecks(by: ReadonlyMap<SExpr, SExpr>): void {
  for (const [was, now] of by) {
    const at = distinct.get(was);
    if (at) distinct.set(now, [by.get(at[0]) ?? at[0], by.get(at[1]) ?? at[1]]);
  }
}

// plain: a type holding nothing written in place (holders.ts).
export function itemTakes(ir: CoreIR, plain: (t: LType | undefined) => boolean): ItemTakes {
  const { funcs } = ir;
  const { read, replace, calledAs } = shapes(ir);
  const facts = bodyFacts(ir);
  // Parameters only looked at: their plain fields read, or handed on to
  // such parameters (to a fixpoint, from every one).
  const peeks = funcs.map((g) => g.params.map(() => true));
  // Whether every use of local y in e is a look.
  // A field of y's, or of a field of y's (a record in a record): looked at
  // where it is plain, or where it is let to a local only looked at
  // (risen sum's `m.rise` read through the mote's record of a Float32,
  // G30a).
  const partOf = (e: SExpr, y: number): boolean => isLocal(e, y) || (e.k === "get" && partOf(e.rec, y));
  const looked = (e: SExpr, y: number): boolean => {
    if (e.k === "local") return e.i !== y;
    if (e.k === "get" && partOf(e.rec, y)) return plain(e.t.fields[e.i]?.t);
    if (e.k === "let" && e.value.k === "get" && partOf(e.value.rec, y)) return looked(e.body, y) && (plain(e.value.t.fields[e.value.i]?.t) || looked(e.body, e.i));
    if (e.k === "call" && !e.cps) return e.args.every((a, j) => (isLocal(a, y) ? peeks[e.fn]?.[j] === true : looked(a, y)));
    return kids(e).every((k) => looked(k, y));
  };
  const peeked = (fns: number[]) => fns.map((c) => peeks[c]?.map(Number).join("") ?? "").join();
  for (let changed = true; changed; ) {
    changed = false;
    funcs.forEach((g, i) => {
      const f = facts(i), now = f.at(`peeks ${peeked(f.named.fns)}`, () => g.params.map((_, j) => looked(g.body, j)));
      now.forEach((ok, j) => { if (peeks[i][j] && !ok) { peeks[i][j] = false; changed = true; } });
    });
  }
  let taken = new Map<SExpr, SExpr | null>(), quiet = new Set<SExpr>();
  const uses = (e: SExpr, y: number): number => (e.k === "local" && e.i === y ? 1 : 0) + kids(e).reduce((n, k) => n + uses(k, y), 0);
  const takesOf = (g: SFunc) => {
    takesIn(g, g.body);
    // And each side of a check that two indices differ, as a function of
    // its own: the array used nowhere else.
    (function look(e: SExpr) {
      const d = e.k === "if" ? distinct.get(e) : undefined;
      if (d && e.k === "if") { takesIn(g, e.then, d, e); takesIn(g, e.else, undefined, e); return; }
      kids(e).forEach(look);
    })(g.body);
  };
  const all: ItemTakes = { taken: new Map(), quiet: new Set(), moved: new Set(), movedReads: new Set(), of: [] };
  funcs.forEach((g, i) => {
    const f = facts(i), make = (): ItemsOf => {
      taken = new Map(); quiet = new Set();
      const moved = new Set<string>(), movedReads = new Set<SExpr>();
      takesOf(g);
      moves(g, i, moved, movedReads, looked);
      return { id: ++itemsMade, taken, quiet, moved, movedReads };
    };
    // (Where some records are written in place already, which is by type.)
    const one = ir.written ? make() : f.at(`takes ${peeked(f.named.fns)} ${f.named.fns.map(calledAs).join()}`, make);
    one.taken.forEach((v, e) => all.taken.set(e, v));
    one.quiet.forEach((e) => all.quiet.add(e));
    one.moved.forEach((e) => all.moved.add(e));
    one.movedReads.forEach((e) => all.movedReads.add(e));
    all.of.push(one.id);
  });
  return all;

  function takesIn(g: SFunc, root: SExpr, differ?: [SExpr, SExpr], check?: SExpr & { k: "if" }): void {
    // The reads (by array local) and the chains of replaces.
    const reads = new Map<number, { at: SExpr; let: SExpr & { k: "let" }; value: SExpr; stand: SExpr | null }[]>();
    const chains: { a: number; e: SExpr; links: { at: SExpr; value: SExpr }[] }[] = [];
    const count = new Map<number, number>();
    const walk = (e: SExpr, inChain: boolean) => {
      if (e.k === "local") count.set(e.i, (count.get(e.i) ?? 0) + 1);
      if (e.k === "let") {
        const r = read(e.value);
        if (r && r.a.k === "local" && stable(ir, r.at) && (r.stand === null || literal(r.stand))) {
          const xs = reads.get(r.a.i) ?? reads.set(r.a.i, []).get(r.a.i)!;
          xs.push({ at: r.at, let: e, value: e.value, stand: r.stand });
        }
      }
      const rs = replace(e);
      if (rs && !inChain) {
        const links: { at: SExpr; value: SExpr }[] = [];
        let x: SExpr = e;
        for (let ys = replace(x); ys; ys = replace(x)) { links.unshift({ at: ys[1], value: ys[2] }); x = ys[0]; }
        if (x.k === "local") chains.push({ a: x.i, e, links });
      }
      if (rs) { walk(rs[0], true); rs.slice(1).forEach((k) => walk(k, false)); for (const k of kids(e)) if (!rs.includes(k)) walk(k, false); return; }
      kids(e).forEach((k) => walk(k, false));
    };
    walk(root, false);
    for (const [a, rs] of reads) {
      if (!isArray(g.locals[a])) continue;
      const cs = chains.filter((c) => c.a === a);
      if (cs.length !== 1 || count.get(a) !== rs.length + 1) continue;
      // A side of a check: the array is used in the check's sides only.
      if (check && uses(g.body, a) !== uses(check.then, a) + uses(check.else, a)) continue;
      const c = cs[0];
      if (c.links.some((l) => uses(l.at, a) || uses(l.value, a))) continue;
      // What is worked out before the chain's link k's value: the values
      // of the lets (and the conditions) on the way to the chain, and the
      // links before it.
      const before: SExpr[] = [];
      const path = (e: SExpr): boolean => {
        if (e === c.e) return true;
        if (e.k === "let") { before.push(e.value); return path(e.body); }
        if (e.k === "if") { before.push(e.cond); return path(e.then) || path(e.else); }
        return false;
      };
      if (!path(root)) continue;
      const lets = new Set(before);
      const ys = rs.map((r) => r.let.i);
      // Each read only looked at, where it is used, and where.
      const lookOnly = (y: number) => looked(g.body, y);
      const usedOnlyIn = (y: number, es: SExpr[]) => uses(g.body, y) === es.reduce((n, e) => n + uses(e, y), 0);
      // Two reads at the indices the check says differ.
      const apart = (x: SExpr, y: SExpr) => !!differ && ((sameIndex(differ[0], x) && sameIndex(differ[1], y)) || (sameIndex(differ[0], y) && sameIndex(differ[1], x)));
      const found: (typeof rs)[number][] = [];
      for (const [n, r] of rs.entries()) {
        const k = c.links.findIndex((l) => sameIndex(l.at, r.at) && uses(l.value, ys[n]) > 0);
        if (k < 0 || !usedOnlyIn(ys[n], [c.links[k].value])) continue;
        const ahead = [...lets, ...c.links.slice(0, k).flatMap((l) => [l.at, l.value]), c.links[k].at];
        // Every other read is of another slot, or looked at only, before
        // y's slot is written.
        if (ys.every((y, m) => m === n || apart(r.at, rs[m].at) || (lookOnly(y) && usedOnlyIn(y, ahead)))) found.push(r);
        // Without a check, one at most (a second would need the first's
        // read looked at only before it, which a taken read isn't).
        if (found.length && !differ) break;
      }
      // Reads not taken: only looked at, or none of the array's is quiet.
      if (!ys.every((y) => lookOnly(y) || found.some((r) => r.let.i === y))) continue;
      for (const r of found) taken.set(r.let, r.stand);
      for (const r of rs) if (r.value.k === "call") quiet.add(r.value);
    }
  }
}

// A fold that moves the items out of an array it is given (C386: `keep`,
// `array append onto front`): the array is only handed on to the fold's
// own calls as it is, its length read, and one item read, at an index
// that each of the fold's calls moves one way by one. So each slot is read
// once, and nothing reads the array after the fold: given to the fold, the
// array is given away, and each item read has what the array's items have.
//
//     kept(xs, i, made, …) = if i < length(xs) then
//       let x = xs at i  …  kept(xs, i + 1, …) else made
//
// An item only looked at (a map's that reads stones' places) isn't moved:
// that fold only reads the array, which its caller still holds.
function moves(g: SFunc, fi: number, moved: Set<string>, movedReads: Set<SExpr>, looked: (e: SExpr, y: number) => boolean): void {
  const selfCalls: (SExpr & { k: "call" })[] = [];
  (function look(e: SExpr) { if (e.k === "call" && e.fn === fi) selfCalls.push(e); kids(e).forEach(look); })(g.body);
  // One call of itself, so no slot is read on two ways down.
  if (selfCalls.length !== 1) return;
  // Lets of a parameter's next index: `let n = q ± 1`, n's q.
  const steps = new Map<number, number>();
  const step = (e: SExpr): number | null => {
    if (e.k === "local") return steps.get(e.i) ?? null;
    const o = e.k === "op" ? e.op : e.k === "rt" ? e.fn : null;
    const one = (x: SExpr) => (x.k === "num" && x.v === 1) || (x.k === "int" && x.v === 1n);
    if ((e.k === "op" || e.k === "rt") && e.args.length === 2 && e.args[0].k === "local" && e.args[0].i < g.params.length && one(e.args[1]) && (o === "add" || o === "int.add" || o === "sub" || o === "int.sub")) return e.args[0].i;
    return null;
  };
  (function look(e: SExpr) { if (e.k === "let") { const st = step(e.value); if (st) steps.set(e.i, st); } kids(e).forEach(look); })(g.body);
  g.params.forEach((t, p) => {
    if (!isArray(t)) return;
    // The one read of an item, at what index.
    const gets: (SExpr & { k: "let" })[] = [];
    let ok = true;
    const look = (e: SExpr) => {
      if (!ok) return;
      if (e.k === "let" && e.value.k === "rt" && opOf(e.value) === "get" && isLocal(e.value.args[0], p)) { gets.push(e); e.value.args.slice(1).forEach(look); look(e.body); return; }
      if (e.k === "rt" && opOf(e) === "length" && isLocal(e.args[0], p)) return;
      if (e.k === "call" && e.fn === fi) { e.args.forEach((a, j) => { if (!(j === p && isLocal(a, p))) look(a); }); return; }
      if (e.k === "local" && e.i === p) { ok = false; return; }
      kids(e).forEach(look);
    };
    look(g.body);
    if (!ok || gets.length !== 1 || looked(g.body, gets[0].i)) return;
    const at = (gets[0].value as SExpr & { k: "rt" }).args[1];
    // The index read: parameter q itself, the call giving q ± 1, or a
    // let n = q ± 1, the call giving n at q.
    const call = selfCalls[0];
    if (at.k !== "local") return;
    if (at.i < g.params.length ? step(call.args[at.i]) !== at.i : !steps.has(at.i) || !isLocal(call.args[steps.get(at.i)!], at.i)) return;
    moved.add(`${fi}:${p}`);
    movedReads.add(gets[0]);
  });
}

// Two items taken out of an array and both put back changed (C404: the
// hail's stones a and b): the second read is used after the first's slot
// is replaced, which is the same slot where the two indices are equal.
// So the reads and replaces are put on both sides of a check that the
// indices differ, the `else` side's locals fresh: where they differ, both
// items are taken (itemTakes, above); where they don't, as before. The
// indices are worked out before the reads (locals and their fields), so
// the check reads what the reads do.
//
//     if i ≠ j then (let a = items at i … replace(replace(items, i, ka), j, kb))
//     else (the same, its own locals)
export function distinctTakes(ir: CoreIR): number {
  const { read, replace } = shapes(ir);
  let n = 0;
  const uses = (e: SExpr, y: number): number => (e.k === "local" && e.i === y ? 1 : 0) + kids(e).reduce((k, x) => k + uses(x, y), 0);
  const localsIn = (e: SExpr): number[] => (e.k === "local" ? [e.i] : kids(e).flatMap(localsIn));
  const BINDS = new Set(["let", "attempt", "case", "search"]);
  const OTHER_BINDS = new Set(["apply", "list", "handle", "budget", "released"]);
  for (const g of ir.funcs) {
    // The lets from the body down to a chain of replaces.
    const path: (SExpr & { k: "let" })[] = [];
    let e = g.body;
    while (e.k === "let" && !replace(e)) { path.push(e); e = e.body; }
    const rs = replace(e);
    if (!rs) continue;
    const links: { at: SExpr; value: SExpr }[] = [];
    let x: SExpr = e;
    for (let ys = replace(x); ys; ys = replace(x)) { links.unshift({ at: ys[1], value: ys[2] }); x = ys[0]; }
    if (x.k !== "local" || !isArray(g.locals[x.i]) || links.length < 2) continue;
    const a = x.i;
    const reads = path.flatMap((l, p) => { const r = read(l.value); return r && isLocal(r.a, a) && stable(ir, r.at) && (r.stand === null || literal(r.stand)) ? [{ l, p, r }] : []; });
    // A read put back at its slot, and one at another index put back after.
    const linkOf = (q: (typeof reads)[number]) => links.findIndex((k) => sameIndex(k.at, q.r.at) && uses(k.value, q.l.i) > 0);
    let pair: [(typeof reads)[number], (typeof reads)[number]] | null = null;
    for (const y of reads) for (const z of reads) {
      const ky = linkOf(y), kz = linkOf(z);
      if (!pair && y !== z && ky >= 0 && kz > ky && !sameIndex(y.r.at, z.r.at)) pair = [y, z];
    }
    if (!pair) continue;
    const [y, z] = pair;
    // The indices read nothing bound from the first read on, and an Int
    // is compared as one.
    const from = Math.min(...reads.map((q) => q.p));
    const later = new Set(path.slice(from).map((l) => l.i));
    if ([...localsIn(y.r.at), ...localsIn(z.r.at)].some((i) => later.has(i))) continue;
    const t = y.r.index;
    if (t !== "int" && t !== "int32") continue;
    const top = path[from];
    // The else side's locals bound in it, fresh.
    const bound = new Set<number>();
    let other = false;
    (function look(e: SExpr) {
      if (OTHER_BINDS.has(e.k)) other = true;
      if (BINDS.has(e.k)) bound.add(e.k === "let" ? e.i : e.k === "case" ? e.s : (e as SExpr & { res: number }).res);
      kids(e).forEach(look);
    })(top);
    if (other) continue;
    const fresh = new Map([...bound].map((i) => [i, g.locals.push(g.locals[i]) - 1]));
    const copy = mapLocals(top, (i) => fresh.get(i) ?? i);
    const same: SExpr = t === "int" ? { k: "rt", fn: "int.equal", args: [y.r.at, z.r.at] } : { k: "op", op: "ieq", args: [y.r.at, z.r.at] };
    const check: SExpr = { k: "if", cond: { k: "op", op: "not", args: [same] }, then: top, else: copy, t: g.result };
    distinct.set(check, [y.r.at, z.r.at]);
    if (from === 0) g.body = check;
    else path[from - 1].body = check;
    n++;
  }
  return n;
}
