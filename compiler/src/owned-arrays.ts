// A replace in an array written in place where nobody else can see the
// array it was given (C93 s4, IN-PLACE.md): machine's registers and memory,
// replaced at every step, where a version note for the old array and the
// GC's keeping it cost a third of primes' time (BACKLOG C93's measures).
//
// holders.ts says, per value, whether the array a replace is given has
// one holder and the replace is the last to use it (C327f: it decided by
// type before, one-holder.ts over the program's source). Then the replace
// is the runtime's replaceOwned, which writes the slot in place unless
// another view shares the buffer (a rest, a push into its room: std.ts
// marks the version), and otherwise is replaceIn.
//
// With `maps` (JavaScript, C60), an `array map` whose items keep their
// type, of an array with one holder that the map is the last to use,
// writes each item's answer into the slot it came from: drift's motes,
// moved a hundred times, each step making no new array. The map's fold
// walks from the back, reading slot i before it writes it and never
// after, so the items it reads are the ones given.

import type { Id } from "../../ters/src/model.ts";
import { preludeDef } from "../../ters/src/lang/arith.ts";
import { holders, movedHolders, renamed, type SharedHolders } from "./holders.ts";
import { isArray, isRecord, isTable, kids, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";
import { replaceNodes } from "./sexpr.ts";

// The program's functions called from outside: main's own.
const rootsOf = (ir: CoreIR, main: Id) => ir.funcs.flatMap((g, i) => (g.def === main && !g.inner ? [i] : []));

// shared: holders() of main's functions, worked out once (after the maps)
// for the passes that read it (holders.ts sharedHolders).
export function ownedArrays(ir: CoreIR, main: Id, maps = false, shared?: SharedHolders): number {
  const roots = rootsOf(ir, main);
  if (constants(ir).some((g) => g.fresh === undefined)) keptConstants(ir, roots);
  const n = maps ? mapsInPlace(ir, roots, shared) : 0;
  const to = new Map<SExpr, (e: SExpr) => SExpr>();
  for (const e of (shared ?? (() => holders(ir, roots)))().owned) if (e.k === "rt" && REPLACE.test(e.fn)) to.set(e, renamed(REPLACE, "array.replaceOwned.a$1"));
  const moved = replaceNodes(ir, to);
  shared?.moved(moved);
  return n + to.size;
}

// Definitions giving an array or a table.
const constants = (ir: CoreIR) => ir.funcs.filter((g) => g.value && !g.params.length && (isArray(g.result) || isTable(g.result)));

// Which of them are kept once worked out, and which give a new one each time
// they are named (`fresh`, I1611). Asked before anything is written in place,
// so that each pass that writes knows.
//
// Every one kept is asked first. Where a write is then no longer to an array
// nobody else holds, or a map no longer writes into the array it is given
// (mapsInPlace: glider's motes), it is halved until each that takes one away
// is found: those stay fresh (the moths' `empty grid`, filed into every
// tick), as every one of a type written in place anywhere did before
// (satchel's `length spans`, a table of 29 records built again for each
// symbol looked up).
export function keptConstants(ir: CoreIR, roots: number[]): void {
  const all = constants(ir);
  for (const g of all) g.fresh = true;
  if (!all.length) return;
  const maps = new Set(mapFolds(ir).map((m) => m.map));
  const before = holders(ir, roots), given = maps.size ? holders(ir, roots, maps) : undefined;
  const mapped = [...maps].filter((m) => given!.one(m, 0));
  const keeps = (gs: SFunc[]): boolean => {
    const s = new Set(gs), kept = (g: SFunc) => s.has(g);
    const h = holders(ir, roots, new Set(), kept);
    if (![...before.owned].every((e) => h.owned.has(e)) || ![...before.into].every((e) => h.into.has(e))) return false;
    if (!mapped.length) return true;
    const m = holders(ir, roots, maps, kept);
    return mapped.every((f) => m.one(f, 0));
  };
  const free = (gs: SFunc[]): SFunc[] => {
    if (!gs.length || keeps(gs)) return gs;
    if (gs.length === 1) return [];
    const half = gs.length >> 1;
    return [...free(gs.slice(0, half)), ...free(gs.slice(half))];
  };
  for (const g of free(all)) g.fresh = false;
}

const REPLACE = /^array\.replaceAt\.a(\d+)$/;

// An `array map` as lowered: `map(a, by)` calls its fold with the array,
// its length, an empty array and `by`; the fold, given (a, i, made, by),
// is `if i = 0 then made else let j = i - 1; let x = a[j]; fold(a, j,
// push front(made, by(x)), by)`. When the array read and the array made
// are of one type, and the array given has one holder and the map is the
// last to use it (holders.ts, the map counted as giving it away), the
// map gives the fold its own array to make, and each push front becomes
// the replace of slot j: the fold reads slot j before it writes it, from
// the array it writes (given an empty one where it read before, as where
// arrays are counted), so holders.ts sees the item read leave the array
// (C327f part 4d: the item given to the map's function has the holders
// the array gave it).
function mapsInPlace(ir: CoreIR, roots: number[], shared?: SharedHolders): number {
  const found = mapFolds(ir);
  if (!found.length) return 0;
  const maps = new Set(found.map((m) => m.map));
  const h = holders(ir, roots, maps);
  let n = 0, records = false;
  const to = new Map<SExpr, (e: SExpr) => SExpr>();
  for (const m of found) {
    if (!h.one(m.map, 0)) continue;
    intoGiven(to, m, "replaceOwned");
    if (isRecord(ir.arrays[m.a]?.item)) records = true;
    n++;
  }
  // Kept for the passes after, but where a map of records was written in
  // place: holders() asked again sees its items leave the array.
  const moved = replaceNodes(ir, to);
  shared?.moved(moved);
  if (n === found.length && !records) shared?.keep(movedHolders(h, moved));
  return n;
}

// Where arrays are counted (C, C60 c2): the same maps, each writing into
// the array it was given, which a replace does in place when nothing else
// counts it (c.ts replaceAt, Perceus's reuse) and in a copy otherwise, so
// no proof of one holder is needed. The fold reads each item from the
// array it writes, and is given an empty array where it read before, so
// the array it writes is counted once.
export function mapsInPlaceCounted(ir: CoreIR): number {
  const to = new Map<SExpr, (e: SExpr) => SExpr>(), found = mapFolds(ir);
  for (const m of found) intoGiven(to, m, "replaceAt");
  replaceNodes(ir, to);
  return found.length;
}

// A map's entry giving its fold the array to make and the empty one to
// read, the read made of the one made, and the push the replace of slot j.
function intoGiven(to: Map<SExpr, (e: SExpr) => SExpr>, m: ReturnType<typeof mapFolds>[number], how: "replaceOwned" | "replaceAt"): void {
  type Args = Extract<SExpr, { k: "call" | "rt" }>;
  to.set(m.entry, (e) => { const [a, len, empty, by] = (e as Args).args; return { ...e, args: [empty, len, a, by] } as SExpr; });
  to.set(m.get, (e) => ({ ...e, args: [{ k: "local", i: 2 }, ...(e as Args).args.slice(1)] }) as SExpr);
  to.set(m.push, (e) => { const [made, x] = (e as Args).args; return { ...e, fn: `array.${how}.a${m.a}`, args: [made, { k: "local", i: m.j }, x] } as SExpr; });
}

function mapFolds(ir: CoreIR) {
  const def = preludeDef("array map");
  if (!def) return [];
  const found: { map: number; entry: Extract<SExpr, { k: "call" }>; push: Extract<SExpr, { k: "rt" }>; get: Extract<SExpr, { k: "rt" }>; j: number; a: number }[] = [];
  for (const [fi, f] of ir.funcs.entries()) {
    const b = f.body;
    if (f.def !== def || b.k !== "call" || b.args.length !== 4) continue;
    const [a, len, empty, by] = b.args;
    const at = (e: SExpr, op: string) => e.k === "rt" && e.fn.startsWith(`array.${op}.a`) ? Number(e.fn.slice(`array.${op}.a`.length)) : null;
    if (a.k !== "local" || a.i !== 0 || by.k !== "local" || by.i !== 1 || at(empty, "empty") === null) continue;
    if (len.k !== "rt" || at(len, "length") === null || len.args[0]?.k !== "local" || (len.args[0] as { i: number }).i !== 0) continue;
    const fold = ir.funcs[b.fn];
    const fb = fold?.body;
    if (fb?.k !== "if" || fb.then.k !== "local" || fb.then.i !== 2) continue;
    const lj = fb.else;
    if (lj.k !== "let" || lj.value.k !== "rt" || lj.value.fn !== "int.sub" || lj.value.args[0]?.k !== "local" || (lj.value.args[0] as { i: number }).i !== 1) continue;
    const lx = lj.body;
    if (lx.k !== "let" || lx.value.k !== "rt" || at(lx.value, "get") === null) continue;
    const get = lx.value;
    if (get.args[0]?.k !== "local" || (get.args[0] as { i: number }).i !== 0 || get.args[1]?.k !== "local" || (get.args[1] as { i: number }).i !== lj.i) continue;
    const again = lx.body;
    if (again.k !== "call" || again.fn !== b.fn || again.args.length !== 4) continue;
    const [a2, j2, push, by2] = again.args;
    if (a2.k !== "local" || a2.i !== 0 || j2.k !== "local" || j2.i !== lj.i || by2.k !== "local" || by2.i !== 3) continue;
    if (push.k !== "rt" || at(push, "pushFront") === null || push.args[0]?.k !== "local" || (push.args[0] as { i: number }).i !== 2) continue;
    const t = at(get, "get");
    if (t !== at(push, "pushFront") || t !== at(empty, "empty")) continue;
    found.push({ map: fi, entry: b, push, get, j: lj.i, a: t! });
  }
  return found;
}
