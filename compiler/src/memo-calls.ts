// A function that only computes, works through a loop and is called
// again with inputs it was called with lately: its last eight answers
// kept with their inputs, each given again (C352, C353, compiled
// JavaScript).
// fit's damped Gauss-Newton works out `sse of(model, q, pts)` to judge a
// step, and the next `step(model, q, pts)` then works out the same sums
// at the same parameters, the same record and the same points: every
// measurement's model and slopes twice, where the hand-written ideal keeps
// the sums it judged by (51 million model evaluations to its 20).
//
// fit's `report` fits every model to print it, and then fits every model
// again to find the best (`fits of`): `tried(model, points)` called four
// times, then the same four again (C353), which one kept answer never
// meets.
//
// The same: a function that does nothing but compute (no world, no
// closure applied, no effect handled, no box set, nothing written in
// place), deterministic, gives the same answer for the same inputs, its
// failure included. Inputs are the same when each is the same value or
// object (Object.is: 0 and -0 differ). An object input stays the same
// only where nothing changes one in place: a record never written into,
// an array no owned replace or push writes; a list's cells may be (C279),
// so no list is an input. The answer is a number, text, a Bool or a
// record of those, never written into either, so handing it out again
// gives nothing two holders could tell apart. A function that spends from
// a budget spends each time, so is not one. A stop or an abort is thrown,
// never kept.
//
// Only a function whose work is a loop (it calls, in some depth, a
// function calling itself) and that isn't one: a check of its last inputs
// is little beside its work, and a loop's every round doesn't check.
// Prior art: memoisation (Michie, "Memo functions and machine learning",
// Nature 1968), here a cache of one entry, as a CPU's last-value
// predictors keep.

import { isArray, isData, isFn, isRecord, kids, type CoreIR, type LType, type SExpr } from "./scalar.ts";
import { SAFE_RT } from "./share-calls.ts";
import { CELL_OPS, CONS, NIL } from "../../ters/src/lang/std-ids.ts";
import { originalOf, typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";

const CELL_READ = `host:${CELL_OPS.read}`;

// An array's reads by position, of rows or columns (columns.ts).
const READS = /^array\.(get|getb|at|atb|length|lengthb|cget\d+|clength|cin|has|slice|from|drop)\.a\d+$/;
// Arrays made, or written where the function holds the only hold on one
// (owned): no input is an array of a kind any such write goes into
// (writtenArrays below), so only what the function made is written. None
// calls a closure.
const BUILDS = /^array\.(push|pushFront|pushOwned|pushFrontOwned|replaceOwned|ofItems|concat|copies|range|stridedProducts|stridedProductsDual)\.a\d+$/;

// How many calls are kept: a check of each is an Object.is an input.
export const MEMO_SIZE = 8;

export function memoFuncs(ir: CoreIR, deep: ReadonlySet<number>): Set<number> {
  return analysed(ir, deep).memo;
}

// A copy of the prelude's keep, map or flat map (by its function: keep·at
// stage.λ), given a list and a closure whose code only computes, its
// answers kept with the closure's code and captures and the list (C354
// step 1): called again with the same code and captures and that list with
// items put on its end, it works out only the new items, and gives the last
// answer with theirs after it. keep(xs ++ ys, f) is keep(xs, f) ++ keep(ys,
// f), and so are map's and flat map's, for an f that only computes. A
// page's view runs again over a list a card was added to (board's columns,
// its tags): one card's test, not every card's.
//
// Its own code (the prelude's) may set the boxes it collects into and split
// its list for workers (split.hold, choose.split, split.give); what it
// calls of the program's, the closure's code, only computes.
export function listMemoFuncs(ir: CoreIR, deep: ReadonlySet<number>, listwise: (def: string) => boolean): Set<number> {
  const out = new Set<number>();
  // Only a program whose views run again: one reading cells (a page).
  const reads = (e: SExpr): boolean => (e.k === "rt" && (e.fn.startsWith("readPaths:") || e.fn.startsWith(CELL_READ))) || kids(e).some(reads);
  if (!ir.funcs.some((f) => reads(f.body))) return out;
  const { lenient, writtenLists } = analysed(ir, deep);
  ir.funcs.forEach((f, i) => {
    if (!listwise(f.def) || !lenient[i] || deep.has(i) || f.multi || f.params.length !== 2) return;
    const [xs, fn] = f.params;
    // A list as written, or held as an array (C354a): kept and given as
    // views of their own on shared buffers (core-rt.ts keptList), so a
    // write in place elsewhere makes a version instead.
    const list = (t: LType) => (isData(t) && t.cases.length === 2 && t.cases.every((c) => c.variant === NIL || c.variant === CONS) && !writtenLists.has(t.key)) || isArray(t);
    if (!list(xs) || !isFn(fn) || fn.several || fn.waits || !list(f.result)) return;
    out.add(i);
  });
  return out;
}

// The trees module's `set tree added all` (by its function, as above),
// given a list and a tree, its answer kept with both (C354d): called again
// with that tree and the list with items put on its end, it adds only the
// new items to the last answer. Adding a set's items is the same set
// whichever order they go in, so a page's tags (as set(flat map(cards, …)))
// add one card's.
export function addedMemoFuncs(ir: CoreIR, deep: ReadonlySet<number>, added: (def: string) => boolean): Set<number> {
  const out = new Set<number>();
  const reads = (e: SExpr): boolean => (e.k === "rt" && (e.fn.startsWith("readPaths:") || e.fn.startsWith(CELL_READ))) || kids(e).some(reads);
  if (!ir.funcs.some((f) => reads(f.body))) return out;
  const { lenient, writtenLists } = analysed(ir, deep);
  ir.funcs.forEach((f, i) => {
    if (!added(f.def) || !lenient[i] || deep.has(i) || f.multi || f.params.length !== 2) return;
    const [xs, t] = f.params;
    const list = (t: LType) => (isData(t) && t.cases.length === 2 && t.cases.every((c) => c.variant === NIL || c.variant === CONS) && !writtenLists.has(t.key)) || isArray(t);
    if (!list(xs) || !isData(t) || !isData(f.result) || t.key !== f.result.key || writtenLists.has(t.key)) return;
    out.add(i);
  });
  return out;
}

const SPLITS = /^(split\.hold|choose\.split|split\.give)$/;

function analysed(ir: CoreIR, deep: ReadonlySet<number>): { memo: Set<number>; lenient: boolean[]; writtenLists: Set<string>; writtenArrays: Set<number> } {
  const n = ir.funcs.length;
  // What is written in place anywhere: arrays by their index, records by key.
  const writtenArrays = new Set<number>(), writtenRecords = new Set<string>(), writtenLists = new Set<string>();
  // A list turned round where its cells are (scalar.ts `turned`, C279)
  // writes only cells made for it and seen by nothing else.
  const turning = (i: number) => { const f = ir.funcs[i]; return !!f.inner && f.params.length === 2 && isData(f.result) && f.name === `${f.result.name}.turned`; };
  const writes = (e: SExpr, turns: boolean): void => {
    if (e.k === "rt") { const m = /^array\.(\w+)\.a(\d+)$/.exec(e.fn); if (m && /^(replaceOwned|pushFrontOwned|c(set[\d_]*|push|copy|front|build|new))$/.test(m[1])) writtenArrays.add(Number(m[2])); }
    if ((e.k === "make" || e.k === "new") && e.into !== undefined) { writtenRecords.add(e.t.key); if (!turns) writtenLists.add(e.t.key); }
    kids(e).forEach((x) => writes(x, turns));
  };
  ir.funcs.forEach((f, i) => writes(f.body, turning(i)));
  const calls = ir.funcs.map(() => new Set<number>());
  // The codes of each closure type: an apply may call any of them.
  const coded = new Map<string, Set<number>>();
  const closures = (e: SExpr): void => { if (e.k === "closure") { const s = coded.get(e.t.key) ?? new Set(); coded.set(e.t.key, s.add(e.fn)); } kids(e).forEach(closures); };
  ir.funcs.forEach((f) => closures(f.body));
  // Whether anything here runs with a budget (`with fuel`): a search in one
  // spends from it each time.
  const budgets = (e: SExpr): boolean => e.k === "budget" || (e.k === "rt" && e.fn.startsWith("fuel.") && e.fn !== "fuel.get") || kids(e).some(budgets);
  const fuelled = ir.funcs.some((f) => budgets(f.body));
  // `lib`: the prelude's own code may set its boxes and split for workers,
  // and a function may take the first answer of a search that only computes
  // (first.search), the same one each time (C354j: board's search box looks
  // for each card's words with one). What the search runs takes the rest of
  // it (`multi`, `cps`), and may split its choice for workers, both of
  // which end in that search: no function whose answers are kept takes a
  // rest itself.
  const quietOf = (lib: boolean) => ir.funcs.map((f, i) => {
    // The prelude's own code, its copies at a type or for a closure
    // (keep·at stage.λ.kept) included: a copy's def is the copy's (C354h).
    const own = lib && typedOriginalOf(originalOf(f.def)).startsWith("@");
    let ok = (lib || !f.multi) && !f.spends && !f.budgeted;
    const walk = (e: SExpr) => {
      if (!ok) return;
      switch (e.k) {
        // A map that may share its items on workers gives what it does in
        // turn (map.worth, scalar.ts; columns.ts reads it so too).
        case "if": if (e.cond.k === "rt" && e.cond.fn === "map.worth") { walk(e.else); return; } break;
        case "set": if (own) break; ok = false; return;
        // In the lenient reading an apply is a call of each code its type
        // has. Every closure the program makes has a code, a builtin's too, so
        // where a type has none, a search's part (`inner`, giving whether to
        // stop) was given the runtime's own end of it, which takes the answer.
        case "apply": { const codes = coded.get(e.t.key); if (!lib || !(codes || (f.inner && e.t.result === "i32"))) { ok = false; return; } codes?.forEach((g) => calls[i].add(g)); break; }
        case "world": case "abort": case "handle": case "released": case "choose": case "search": case "budget": ok = false; return;
        // An owned push (holders.ts) grows its array in place. The
        // prelude's own code pushes so onto what it made (map in order,
        // C408), and the list memos keep their inputs and answers as views
        // of their own (keptList), so the lenient reading takes it (C354g).
        case "rt":
          if (lib && e.fn === "fuel.get" && !fuelled) break;
          if (lib && e.fn === "first.search" && !fuelled && e.args[0].k === "closure") { calls[i].add(e.args[0].fn); break; }
          if (e.host || (e.own && !own) || !(SAFE_RT(e.fn) || READS.test(e.fn) || BUILDS.test(e.fn) || ((own || (lib && f.multi)) && SPLITS.test(e.fn)))) { ok = false; return; } break;
        case "call": if (e.cps && !lib) { ok = false; return; } calls[i].add(e.fn); break;
        case "attempt": if (e.spent || e.resumes) { ok = false; return; } break;
        case "make": case "new": if (e.into !== undefined && !(lib && turning(i))) { ok = false; return; } break;
      }
      kids(e).forEach(walk);
    };
    walk(f.body);
    return ok;
  });
  const closed = (q: boolean[]) => {
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < n; i++) if (q[i] && [...calls[i]].some((j) => !q[j])) { q[i] = false; changed = true; }
    }
    return q;
  };
  const quiet = closed(quietOf(false));
  calls.forEach((c) => c.clear());
  const lenient = closed(quietOf(true));
  // Whether a function calls itself, and whether one it reaches does.
  const loops = ir.funcs.map((_, i) => calls[i].has(i));
  const loopsBelow = ir.funcs.map((_, i) => {
    const seen = new Set<number>(), todo = [...calls[i]];
    for (let j; (j = todo.pop()) !== undefined;) { if (seen.has(j)) continue; seen.add(j); if (loops[j]) return true; todo.push(...calls[j]); }
    return false;
  });
  const plain = (t: LType, depth = 0): boolean => {
    if (t === "f64" || t === "int" || t === "i32" || t === "int32" || t === "text") return true;
    if (typeof t !== "object" || isFn(t) || depth > 4) return false;
    if (isRecord(t)) return !t.mutable && !writtenRecords.has(t.key) && t.fields.every((x) => plain(x.t, depth + 1));
    // A data value that doesn't hold itself (a list does, through the
    // depth), of plain fields.
    if (isData(t)) return !t.inner && !writtenRecords.has(t.key) && t.cases.every((c) => c.fields.every((x) => plain(x.t, depth + 1)));
    return false;
  };
  const input = (t: LType): boolean => plain(t) || (isArray(t) && !writtenArrays.has(t.index) && (plain(t.item) || t.item === "f64"));
  const out = new Set<number>();
  ir.funcs.forEach((f, i) => {
    if (!quiet[i] || loops[i] || !loopsBelow[i] || deep.has(i) || f.inner || !f.params.length) return;
    if (!plain(f.result) || !f.params.every(input)) return;
    out.add(i);
  });
  return { memo: out, lenient, writtenLists, writtenArrays };
}
