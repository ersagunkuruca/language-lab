// A list asked again and again for its items `within reach` of a place,
// filed on a grid first (I5004). A liquid's step,
//
//   map(grains, (g) => pushed(g, grains))
//   pushed(g, others) = fold within reach(others, place, reach, here) …
//
// compares every grain with every other. Here the list is filed once,
// before the map, and each item reads only the cell its place is in:
//
//   filed = file(grains, length(grains), across, up, reach)
//   map(grains, (g) => pushed′(g, grains, filed))
//   pushed′(g, others, filed) = fold filed at(filed, here) … reaches …
//
// An item is filed in every cell its own reach overlaps (3 by 3 at most,
// as a cell is no narrower than the longest reach), so a place's cell has
// every item that reaches it, in the list's order, and each is still
// tested by `reaches`: the same items in the same order, so the same
// answer to the last bit. The list is filed only where it is asked often
// enough (`file`), and where every place and reach is an ordinary number;
// else one pile holds every item, as before.
//
// Written in the language, so every target gets the same code. The piles
// are a type of their own, not Lists: the chooser stores all Lists of a
// type one way, and piles made by cons would take the program's own list
// from its array.
//
// The filing by cells an item overlaps is the GPU's here too
// (gpu-lists.ts, G32). Prior art: Bentley, Stanat and Williams, "The
// complexity of finding fixed-radius near neighbors" (1977); CREDITS.md.

import { copyNodes, freshId, isCall, mapIds, parentLookup, subtree, type Code, type Id, type Node, type NodeOf } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { originalOf } from "../../ters/src/lang/prelude-ids.ts";
import { ARRAY_OPS, BOOL, CONS, INT_OPS, NIL, S } from "../../ters/src/lang/std.ts";
import { ARRAY, INT, NUMBER } from "../../ters/src/lang/types.ts";
import { B } from "../../ters/src/prelude.ts";
import { does, guardable } from "./fuse-steps.ts";
import { envSet } from "./zero-parts.ts";

const lib = (name: string): Id => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;

type Fold = Extract<Node, { kind: "fold" }>;
type Arm = Extract<Node, { kind: "arm" }>;

// Lists asked fewer times than this, or of fewer items, stay one pile.
const ASKED = 16, ITEMS = 32;

// What the grid is made of, in the language.
function grid(k: Lang) {
  const less = (a: Id, b: Id) => k.call(S.less, a, b), add = (a: Id, b: Id) => k.call(B.add, a, b), sub = (a: Id, b: Id) => k.call(B.sub, a, b), mul = (a: Id, b: Id) => k.call(B.mul, a, b);
  const iadd = (a: Id, b: Id) => k.call(INT_OPS.add, a, b), isub = (a: Id, b: Id) => k.call(INT_OPS.sub, a, b), imul = (a: Id, b: Id) => k.call(INT_OPS.mul, a, b), iless = (a: Id, b: Id) => k.call(INT_OPS.less, a, b);
  const over = (a: Id, b: Id) => k.call(lib("divided or"), a, b, k.lit(0));
  const def = (name: string, params: string[], body: (...ps: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const num = () => k.tref(NUMBER), int = () => k.tref(INT);
  const Pile = k.type("Pile", ["a"], [["bare", []], ["piled", [["top", (_, [a]) => k.tref(a)], ["under", (self, [a]) => k.tref(self, k.tref(a))]]]]);
  const Extent = k.type("Extent", [], [["extent", [["left", num], ["right", num], ["low", num], ["high", num], ["far", num], ["plain", () => k.tref(BOOL)]]]]);
  const Filed = k.type("Filed", ["a"], [["filed", [["all", (_, [a]) => k.tref(Pile.def, k.tref(a))], ["cells", (_, [a]) => k.tref(ARRAY, k.tref(Pile.def, k.tref(a)))],
    ["left", num], ["low", num], ["side", num], ["across", int], ["up", int]]]]);
  const { bare, piled } = Pile.v, pileAt = (cells: Id, at: Id, otherwise: Id) => k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, cells, at)), k.thunk(() => otherwise));
  // An ordinary number: not NaN, nor so big that its square isn't one.
  const plain = def("grid plain", ["x"], (x) => k.and(less(k.lit(-1e150), x), less(x, k.lit(1e150))));
  // The items and their reaches: how far they go, and whether all are plain.
  const extent = def("grid extent", ["items", "across", "up", "reach"], (xs, u, v, reach) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.call(Extent.v.extent, k.lit(1e150), k.lit(-1e150), k.lit(1e150), k.lit(-1e150), k.lit(0), k.true) },
    { variant: CONS, names: ["item", "rest"], results: [null, "so far"], body: ([x], [, r]) => k.match(r!, [{ variant: Extent.v.extent, names: ["left", "right", "low", "high", "far", "plain"], body: ([l, rt, lo, hi, far, ok]) =>
      k.let("x", k.call(u, x), (a) => k.let("y", k.call(v, x), (b) => k.let("r", k.call(reach, x), (r0) => k.let("reach", k.if(less(r0, k.lit(0)), sub(k.lit(0), r0), r0), (d) =>
        k.call(Extent.v.extent, k.if(less(a, l), a, l), k.if(less(rt, a), a, rt), k.if(less(b, lo), b, lo), k.if(less(hi, b), b, hi), k.if(less(far, d), d, far),
          k.and(ok, k.call(plain, a), k.call(plain, b), k.call(plain, d))))))) }]) },
  ]));
  // The cell x is in, the first or last where it is outside. Growing x
  // never gives an earlier cell, however the division rounds, so an item's
  // cells from x − reach to x + reach have every place it reaches.
  const along = def("grid along", ["x", "low", "side", "count"], (x, low, side, count) => k.let("cell", over(sub(x, low), side), (c) =>
    k.if(less(k.lit(0), c), k.if(less(c, k.call(INT_OPS.toNumber, count)), k.call(lib("whole of"), c), isub(count, k.int(1))), k.int(0))));
  // The item put on the piles of `count` cells of a row, the first at `at`;
  // and of `rows` rows.
  const row = k.def("grid row");
  k.define(row, k.fn(["cells", "item", "at", "count"], (cells, x, at, count) => k.if(iless(k.int(0), count),
    k.let("cell", iadd(at, isub(count, k.int(1))), (c) => k.call(row, k.call(ARRAY_OPS.replaceAt, cells, c, k.call(piled, x, pileAt(cells, c, k.x(bare)))), x, at, isub(count, k.int(1)))), cells)));
  const rows = k.def("grid rows");
  k.define(rows, k.fn(["cells", "item", "at", "count", "across", "rows"], (cells, x, at, count, across, n) => k.if(iless(k.int(0), n),
    k.call(rows, k.call(row, cells, x, iadd(at, imul(isub(n, k.int(1)), across)), count), x, at, count, across, isub(n, k.int(1))), cells)));
  const pile = def("grid pile", ["items"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.x(bare) },
    { variant: CONS, names: ["item", "rest"], results: [null, "so far"], body: ([x], [, r]) => k.call(piled, x, r!) },
  ]));
  const cells = def("grid cells filed", ["items", "across", "up", "reach", "left", "low", "side", "columns", "rows"], (xs, u, v, reach, left, low, side, nx, ny) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.call(ARRAY_OPS.of, k.call(lib("copies"), imul(nx, ny), k.x(bare))) },
    { variant: CONS, names: ["item", "rest"], results: [null, "so far"], body: ([x], [, r]) =>
      // A little more than its reach, so the test's own rounding, and
      // squares too small to be told from 0, are inside it.
      k.let("reach", k.call(reach, x), (r0) => k.let("far", add(mul(k.if(less(r0, k.lit(0)), sub(k.lit(0), r0), r0), k.lit(1 + 2 ** -20)), k.lit(1e-150)), (d) =>
        k.let("x", k.call(u, x), (a) => k.let("y", k.call(v, x), (b) =>
          k.let("from", k.call(along, sub(a, d), left, side, nx), (x0) => k.let("to", k.call(along, add(a, d), left, side, nx), (x1) =>
            k.let("bottom", k.call(along, sub(b, d), low, side, ny), (y0) => k.let("top", k.call(along, add(b, d), low, side, ny), (y1) =>
              k.call(rows, r!, x, iadd(imul(y0, nx), x0), iadd(isub(x1, x0), k.int(1)), nx, iadd(isub(y1, y0), k.int(1))))))))))) },
  ]));
  // At most this many cells each way, for so many items.
  const most = def("grid most", ["count"], (n) => k.if(iless(n, k.int(1024)), k.int(32), k.if(iless(n, k.int(16384)), k.int(128), k.int(512))));
  const wide = def("grid wide", ["size", "side", "most"], (w, side, m) => k.let("count", iadd(k.call(lib("whole of"), over(w, side)), k.int(1)), (c) => k.if(iless(c, m), c, m)));
  const file = def("grid file", ["items", "asked", "across", "up", "reach"], (xs, asked, u, v, reach) => k.let("count", k.call(lib("length"), xs), (n) => k.let("all", k.call(pile, xs), (all) => {
    const one = () => k.call(Filed.v.filed, all, k.call(ARRAY_OPS.empty), k.lit(0), k.lit(0), k.lit(1), k.int(0), k.int(0));
    return k.if(k.and(k.call(S.not, iless(asked, k.int(ASKED))), k.call(S.not, iless(n, k.int(ITEMS)))), k.match(k.call(extent, xs, u, v, reach), [
      { variant: Extent.v.extent, names: ["left", "right", "low", "high", "far", "plain"], body: ([l, r, lo, hi, far, ok]) => k.if(ok,
        k.let("most", k.call(most, n), (m) => k.let("cells", k.call(INT_OPS.toNumber, m), (mf) =>
          k.let("wide", over(sub(r, l), mf), (w) => k.let("tall", over(sub(hi, lo), mf), (h) => k.let("least", add(mul(far, k.lit(1 + 2 ** -20)), k.lit(1e-150)), (d) =>
            k.let("side", k.if(less(d, w), k.if(less(w, h), h, w), k.if(less(d, h), h, d)), (side) =>
              k.let("columns", k.call(wide, sub(r, l), side, m), (nx) => k.let("rows", k.call(wide, sub(hi, lo), side, m), (ny) =>
                k.call(Filed.v.filed, all, k.call(cells, xs, u, v, reach, l, lo, side, nx, ny), l, lo, side, nx, ny))))))))),
        one()) }]), one());
  })));
  // The items that may reach a place: those of its cell; every one where
  // there are no cells, or the place isn't a plain number.
  const at = def("grid at", ["filed", "x", "y"], (f, x, y) => k.match(f, [{ variant: Filed.v.filed, names: ["all", "cells", "left", "low", "side", "across", "up"], body: ([all, cs, l, lo, side, nx, ny]) =>
    k.if(k.and(iless(k.int(0), nx), k.call(plain, x), k.call(plain, y)),
      pileAt(cs, iadd(imul(k.call(along, y, lo, side, ny), nx), k.call(along, x, l, side, nx)), all), all) }]));
  // Those that do, as within reach gives them.
  const within = def("grid within", ["pile", "place", "reach", "here"], (p, place, reach, here) => k.fold(p, [
    { variant: bare, names: [], body: () => k.x(NIL) },
    { variant: piled, names: ["item", "under"], results: [null, "so far"], body: ([x], [, r]) => k.if(k.call(lib("reaches"), x, place, reach, here), k.call(CONS, x, r!), r!) },
  ]));
  return { file, at, within, bare, piled };
}

// `own`: the program's own definitions; the grid's and the copies made
// are added to them, so their lists and arrays are stored as its are.
export function reachGrids(code: Code, info: Info, names: Names, own: readonly Id[]): { code: Code; info: Info; names: Names; own: Id[]; made: number } | null {
  if (envSet("TERS_NO_REACH_GRIDS")) return null;
  const WITHIN = lib("within reach"), MAP = lib("map");
  let now: Edited = { code, info, names, own: [...own] }, made = 0, g: ReturnType<typeof grid> | undefined;
  const left = new Set<Id>();
  // The next call not looked at yet.
  const next = () => {
    for (const d of now.own) for (const id of now.code.nodes[d] ? subtree(now.code, d) : []) {
      const n = now.code.nodes[id];
      if (left.has(id) || !isCall(n) || n.args?.length !== 4) continue;
      const f = now.code.nodes[n.fn];
      if (f?.kind === "ref" && originalOf(f.target) === WITHIN) return id;
    }
    return null;
  };
  for (let id = next(); id; id = next()) {
    left.add(id);
    const at = served(now, id, MAP);
    if (!at) continue;
    if (!g) {
      const k = new Lang(now.code);
      g = grid(k);
      const nodes = copyNodes(now.code.nodes);
      Object.assign(nodes, k.code.nodes);
      now = { ...now, code: { ...now.code, nodes, defs: [...now.code.defs, ...k.code.defs] }, names: { ...now.names, ...k.names }, own: [...now.own, ...k.code.defs] };
    }
    now = gridded(now, id, g, at, left);
    // Its types, for the next one's; and the check of the last.
    now.info = infer(now.code, now.names, undefined, { ...info.options, units: false });
    made++;
    if (now.info.errors.length > info.errors.length) break;
  }
  if (!made) return null;
  const bad = now.info.errors.length > info.errors.length;
  if (envSet("TERS_REACH_DEBUG")) console.error(`reach grids: ${made}${bad ? ` (doesn't check, left: ${now.info.errors.slice(0, 3).map((e) => e.message).join("; ")})` : ""}`);
  return bad ? null : { ...now, made };
}

interface Edited { code: Code; info: Info; names: Names; own: Id[] }

// One within reach call given a grid made before the map it is in, by way
// of the definitions between, each copied with the grid as one more input.
// Null where there is no such map, or the list, the place or the reach is
// made anew for each item.
function served(p: Edited, at: Id, MAP: Id) {
  const { code, info } = p, node = (id: Id) => code.nodes[id];
  const call = node(at) as NodeOf<"call"> & { args: Id[] };
  const [xs, place, reach, here] = call.args;
  const listed = (id: Id) => { const n = node(id), b = n?.kind === "ref" ? node(n.target) : undefined; return b?.kind === "binder" ? b.id : null; };
  const b = listed(xs);
  if (!b || ![place, reach].every((x) => closed(code, info, x)) || !["ref", "lit"].includes(node(here).kind)) return null;
  const parts = placeParts(code, info, here);
  if (!parts) return null;
  const parent = parentLookup(code);
  const defOf = (id: Id) => { let d = id; for (let u = parent(d); u; u = parent(d)) d = u; return d; };
  // Where a list bound by `b`, used at `id`, can be filed: before the
  // outermost map around it that doesn't bind it, or by the callers of the
  // definition it is an input of.
  const mapAround = (id: Id, b: Id): Id | null => {
    let found: Id | null = null;
    for (let c = id, u = parent(c); u; c = u, u = parent(c)) {
      const m = node(u);
      if (!isCall(m) || m.args?.length !== 2 || m.args[1] !== c || node(c).kind !== "lambda") continue;
      const f = node(m.fn);
      if (f?.kind === "ref" && originalOf(f.target) === MAP && !subtree(code, c).includes(b)) found = u;
    }
    return found;
  };
  const inputOf = (id: Id, b: Id): { def: Id; i: number } | null => {
    const def = defOf(id), body = node(def)?.kind === "def" ? node((node(def) as NodeOf<"def">).body ?? "") : undefined;
    const i = body?.kind === "lambda" && p.own.includes(def) ? body.params.indexOf(b) : -1;
    return i < 0 ? null : { def, i };
  };
  const callsOf = (def: Id, i: number) => p.own.filter((d) => d !== def && node(d)).flatMap((d) => subtree(code, d)).filter((id) => {
    const c = node(id), f = isCall(c) ? node(c.fn) : undefined;
    return isCall(c) && f?.kind === "ref" && f.target === def && c.args && listed(c.args[i]) !== null;
  });
  const callArg = (c: Id, i: number) => listed((node(c) as { args: Id[] }).args[i])!;
  const can = (id: Id, b: Id, seen: Set<Id>): boolean => {
    if (mapAround(id, b)) return true;
    const input = inputOf(id, b);
    if (!input || seen.has(input.def)) return false;
    const on = new Set([...seen, input.def]);
    return callsOf(input.def, input.i).some((c) => can(c, callArg(c, input.i), on));
  };
  return can(at, b, new Set()) ? { b, parts, parent, mapAround, inputOf, callsOf, callArg, can } : null;
}

function gridded(p: Edited, at: Id, g: ReturnType<typeof grid>, { b, parts, parent, mapAround, inputOf, callsOf, callArg, can }: NonNullable<ReturnType<typeof served>>, left: Set<Id>): Edited {
  const { code } = p, node = (id: Id) => code.nodes[id], call = node(at) as NodeOf<"call"> & { args: Id[] }, [xs, place, reach] = call.args;
  const nodes = copyNodes(code.nodes), k = new Lang({ nodes, defs: [] }), names: Names = { ...p.names }, defs = [...code.defs], own = [...p.own];
  const put = (id: Id, x: Omit<Node, "id">) => { nodes[id] = { ...x, id } as Node; };
  const copy = (id: Id): Id => {
    const fresh = new Map(subtree(code, id).map((x) => [x, freshId()])), f = (x: Id) => fresh.get(x) ?? x;
    for (const [from, to] of fresh) { nodes[to] = mapIds(node(from), f); if (p.names[from] !== undefined) names[to] = p.names[from]; }
    return f(id);
  };
  // A part of an item's place, as a function of the item.
  const part = (i: number) => {
    const item = k.binder("item"), placed = apply(k, nodes, copy(place), item);
    const body = i >= parts.count ? k.lit(0) : parts.variant ? k.match(placed, [{ variant: parts.variant, names: ["first", "second"].slice(0, parts.count), body: (fs) => fs[i] }]) : placed;
    const l = freshId();
    put(l, { kind: "lambda", params: [item], body: k.x(body) } as Omit<Node, "id">);
    return l;
  };
  const herePart = (h: Id, i: number) => i >= parts.count ? k.lit(0) : parts.variant ? k.match(h, [{ variant: parts.variant, names: ["first", "second"].slice(0, parts.count), body: (fs) => fs[i] }]) : h;
  const filedAt = new Map<string, Id>();
  const serve = (id: Id, b: Id, seen: Set<Id>, edit: (to: (id: Id) => Id, filed: Id) => void): void => {
    const m = mapAround(id, b);
    if (m) {
      const key = `${m} ${b}`, had = filedAt.get(key);
      if (had) return edit((x) => x, had);
      const filed = k.binder("filed"), was = nodes[m] as NodeOf<"call"> & { args: Id[] }, inner = freshId(), ys = (node(m) as { args: Id[] }).args[0];
      filedAt.set(key, filed);
      // The mapped list named where it isn't already, to count it.
      const named = node(ys).kind === "ref" ? null : k.binder("mapped");
      const asked = k.call(lib("length"), named ?? copy(ys));
      const make = k.call(g.file, k.x(b), asked, part(0), part(1), copy(reach));
      if (named) { const { id: _, ...rest } = was; put(inner, { ...rest, args: [k.x(named), was.args[1]] } as Omit<Node, "id">); }
      else { const { id: _, ...rest } = was; put(inner, rest as Omit<Node, "id">); }
      const l = freshId();
      put(l, { kind: "lambda", params: [filed], body: inner } as Omit<Node, "id">);
      if (named) {
        const l2 = freshId(), c = freshId();
        put(c, { kind: "call", fn: l, args: [make] } as Omit<Node, "id">);
        put(l2, { kind: "lambda", params: [named], body: c } as Omit<Node, "id">);
        put(m, { kind: "call", fn: l2, args: [was.args[0]] } as Omit<Node, "id">);
      } else put(m, { kind: "call", fn: l, args: [make] } as Omit<Node, "id">);
      return edit((x) => x, filed);
    }
    const input = inputOf(id, b)!, on = new Set([...seen, input.def]);
    const fresh = new Map(subtree(code, input.def).map((x) => [x, freshId()])), f = (x: Id) => fresh.get(x) ?? x;
    for (const [from, to] of fresh) { nodes[to] = mapIds(node(from), f); if (p.names[from] !== undefined) names[to] = p.names[from]; if (left.has(from)) left.add(to); }
    const def = f(input.def), filed = k.binder("filed"), body = nodes[(nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">;
    put(body.id, { ...body, params: [...body.params, filed] } as Omit<Node, "id">);
    defs.push(def); own.push(def);
    edit(f, filed);
    for (const c of callsOf(input.def, input.i)) {
      const b2 = callArg(c, input.i);
      if (!can(c, b2, on)) continue;
      serve(c, b2, on, (to, filed) => {
        const n = nodes[to(c)] as NodeOf<"call"> & { args: Id[] };
        put(n.fn, { kind: "ref", target: def } as Omit<Node, "id">);
        put(n.id, { ...n, args: [...n.args, k.x(filed)] } as Omit<Node, "id">);
      });
    }
  };
  serve(at, b, new Set(), (to, filed) => {
    const [, place2, reach2, here2] = call.args.map(to), w = to(at), hereRef = () => { const n = nodes[here2]; return n.kind === "ref" ? k.x(n.target) : copyLit(k, n); };
    const pile = k.call(g.at, filed, herePart(hereRef(), 0), herePart(hereRef(), 1));
    const u = parent(at), fold = u ? node(u) : undefined;
    if (fold?.kind === "fold" && fold.scrutinee === at && guardable(code, fold)) {
      // One fold over the pile, each item tested where it is.
      const arms = fold.arms.map((a) => nodes[to(a)] as Arm), cons = arms.find((a) => a.variant === CONS)!, nil = arms.find((a) => a.variant === NIL)!;
      const item = cons.binds[0] ?? k.binder("item"), sofar = cons.results[1]!;
      const test = k.call(lib("reaches"), k.x(item), place2, reach2, here2);
      put(nil.id, { ...nil, variant: g.bare } as Omit<Node, "id">);
      put(cons.id, { ...cons, variant: g.piled, binds: [item, null], body: k.if(test, cons.body, k.x(sofar)) } as Omit<Node, "id">);
      put(to(fold.id), { ...(nodes[to(fold.id)] as Fold), scrutinee: pile } as Omit<Node, "id">);
      drop(nodes, w, [place2, reach2, here2]);
    } else {
      const n = nodes[w] as NodeOf<"call">, gone = [n.fn, to(xs)];
      put(w, { kind: "call", fn: k.x(g.within), args: [pile, place2, reach2, here2] } as Omit<Node, "id">);
      for (const x of gone) delete nodes[x];
    }
  });
  // What the builder made, beside the grid's own (added at the end).
  for (const [id, n] of Object.entries(k.code.nodes)) if (!(id in nodes)) nodes[id] = n;
  Object.assign(names, k.names);
  return { ...p, code: { ...code, nodes, defs }, names, own };
}

const copyLit = (k: Lang, n: Node): Id => { const { id: _, ...rest } = n as NodeOf<"lit">; const l = k.lit(0); (k.code.nodes as Record<Id, Node>)[l] = { ...rest, id: l } as Node; return l; };
function apply(k: Lang, nodes: Record<Id, Node>, fn: Id, item: Id): Id {
  const id = freshId();
  nodes[id] = { id, kind: "call", fn, args: [k.x(item)] } as Node;
  return id;
}
function drop(nodes: Record<Id, Node>, call: Id, kept: Id[]) {
  const n = nodes[call] as NodeOf<"call"> & { args: Id[] };
  for (const x of [n.fn, ...n.args]) if (!kept.includes(x)) delete nodes[x];
  delete nodes[call];
}

// A function made of nothing around it, that only computes and surely ends.
function closed(code: Code, info: Info, f: Id): boolean {
  const n = code.nodes[f];
  if (n?.kind === "ref") {
    const d = code.nodes[n.target];
    if (d?.kind !== "def") return false;
    const t = info.schemes.get(d.id)?.type, z = t && info.subst.zonk(t);
    return z?.t === "fn" && !z.eff.effs.length;
  }
  if (n?.kind !== "lambda" || n.params.length !== 1) return false;
  const inside = subtree(code, f), mine = new Set(inside);
  if (inside.some((id) => { const r = code.nodes[id]; return r.kind === "ref" && code.nodes[r.target]?.kind === "binder" && !mine.has(r.target); })) return false;
  return does(code, info, n.body)?.size === 0;
}

// A place of one or two Float64s: its constructor and how many. More
// parts would each have to be looked at for NaN, which reaches everything.
function placeParts(code: Code, info: Info, here: Id): { variant: Id | null; count: number } | null {
  const t0 = info.typeOf.get(here), t = t0 && info.subst.zonk(t0);
  if (t?.t !== "con") return null;
  if (t.id === NUMBER) return { variant: null, count: 1 };
  const d = code.nodes[t.id], td = d?.kind === "def" && d.body ? code.nodes[d.body] : undefined;
  if (td?.kind !== "typedef" || td.effect || td.variants.length !== 1) return null;
  const v = code.nodes[td.variants[0]] as NodeOf<"variant">;
  if (v.fields.length < 1 || v.fields.length > 2) return null;
  const float = (f: Id) => { const x = code.nodes[(code.nodes[f] as NodeOf<"field">).type] as { kind: string; target?: Id }; return x.target === NUMBER; };
  return v.fields.every(float) ? { variant: v.id, count: v.fields.length } : null;
}
