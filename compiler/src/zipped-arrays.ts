// `zipped` of two arrays given to a function that only reads it by
// position (C403): no array of pairs. The function's copy takes the two
// arrays instead, its length the shorter's and its item k the pair of
// their items k, a record made where it is read, which the passes after
// (call-parts.ts, chosen-parts.ts) take apart where it is read by its
// parts. The flock's `map(zipped(birds, neighbours), …)` made an array of
// (bird, its neighbours) pairs a tick, each bird a record made from the
// birds' columns: a sixth of its bytes.
//
// Changes no answer: zipped(a, b)'s length is the shorter's, and its item
// k, inside it, the pair of a's and b's items k; outside it either read
// fails as the pair's would. A function reads the pairs only by length and
// position, or hands them on to one that does (its loop), so no other read
// sees the array. Only where both arrays are locals, so reading them where
// the pairs were read changes nothing that runs.

import { isArray, kids, mapKids, mapLocals, type AType, type CoreIR, type RType, type SExpr, type SFunc } from "./scalar.ts";
import { originalOf, PRELUDE_DEFS, SPLIT_COPIED_FROM } from "../../ters/src/lang/prelude-ids.ts";

const ZIPPED = PRELUDE_DEFS["zipped"];
const LENGTH = /^array\.length\.a(\d+)$/, GET = /^array\.get\.a(\d+)$/;
type Key = `${number}:${number}`;
const key = (f: number, p: number): Key => `${f}:${p}`;

// zipped(x, y) of two arrays: a call of the loop cons-onto.ts made of the
// library's zipped (`zipped onto`, marked by markZipped while zipped still
// calls it), given nothing so far (an empty array, named or written) and,
// in its `$from` copies (array-offsets.ts), every offset 0.
let empties = new Set<number>();
// An empty array: written, or a call of a function giving one.
function isEmpty(ir: CoreIR, a: SExpr): boolean {
  if (a.k === "rt") return /^array\.empty\./.test(a.fn) && !a.args.length;
  return a.k === "call" && !a.cps && !a.args.length && !ir.funcs[a.fn].params.length && isEmpty(ir, ir.funcs[a.fn].body);
}
function zippedOf(ir: CoreIR, e: SExpr): { x: SExpr; y: SExpr; xt: AType; yt: AType } | null {
  if (e.k !== "call" || e.cps) return null;
  const z = ir.funcs[e.fn];
  // zipped itself, while it is a function of its own.
  const b = z.body;
  if (!z.zipOnto && z.params.length === 2 && e.args.length === 2 && b.k === "call" && ir.funcs[b.fn].zipOnto && b.args[0].k === "local" && b.args[0].i === 0 && b.args[1].k === "local" && b.args[1].i === 1 && zippedOf(ir, b)) {
    const [x, y] = e.args, [xt, yt] = z.params;
    return isArray(xt) && isArray(yt) && x.k === "local" && y.k === "local" ? { x, y, xt, yt } : null;
  }
  if (!z.zipOnto || e.args.length < 3 || z.params.length !== e.args.length) return null;
  const [x, y, acc, ...from] = e.args, [xt, yt] = z.params;
  const empty = (a: SExpr) => isEmpty(ir, a) || (a.k === "local" && empties.has(a.i));
  if (!empty(acc) || !from.every((a) => (a.k === "num" && a.v === 0) || (a.k === "int" && a.v === 0n))) return null;
  if (!isArray(xt) || !isArray(yt) || !isArray(z.result) || x.k !== "local" || y.k !== "local") return null;
  return { x, y, xt, yt };
}

// Marks the loop zipped calls (cons-onto.ts's copy taking the pairs so
// far), before small functions are put in place and zipped with them.
export function markZipped(ir: CoreIR): void {
  for (const z of ir.funcs) {
    if ((SPLIT_COPIED_FROM.get(z.def) ?? originalOf(z.def)) !== ZIPPED || z.params.length !== 2 || z.multi) continue;
    const b = z.body;
    if (b.k !== "call" || b.cps || b.args.length !== 3) continue;
    const [x, y, acc] = b.args;
    if (x.k === "local" && x.i === 0 && y.k === "local" && y.i === 1 && isEmpty(ir, acc) && ir.funcs[b.fn].params.length === 3) ir.funcs[b.fn].zipOnto = true;
  }
}

// One type: the same object, or the same key (columns.ts makes an array's
// type anew).
const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && "key" in a && "key" in b && a.key === b.key);

// The pair a zipped array holds: a record of the two arrays' items.
function pairOf(t: AType, xt: AType, yt: AType): RType | null {
  const r = t.item;
  if (typeof r !== "object" || !("fields" in r) || "cases" in r || r.fields.length !== 2) return null;
  return same(r.fields[0].t, xt.item) && same(r.fields[1].t, yt.item) ? (r as RType) : null;
}

export function zippedArrays(ir: CoreIR): number {
  const fs = ir.funcs;
  // The inputs read only by length and position, or handed on to such an
  // input: the greatest such set.
  const ok = new Set<Key>();
  fs.forEach((f, i) => { if (!f.multi) f.params.forEach((t, p) => { if (isArray(t)) ok.add(key(i, p)); }); });
  const reads = (f: SFunc, fi: number, p: number): boolean => {
    const same = new Set([p]);
    const is = (e: SExpr) => e.k === "local" && same.has(e.i);
    const walk = (e: SExpr): boolean => {
      if (e.k === "local") return !same.has(e.i);
      if (e.k === "let" && is(e.value)) { same.add(e.i); return walk(e.body); }
      if (e.k === "rt" && LENGTH.test(e.fn) && e.args.length === 1 && is(e.args[0])) return true;
      // By a position named or written: read twice, from each array.
      if (e.k === "rt" && GET.test(e.fn) && e.args.length === 2 && is(e.args[0])) return ["local", "num", "int"].includes(e.args[1].k) && walk(e.args[1]);
      if (e.k === "call") {
        if (e.args.some(is) && e.cps) return false;
        return e.args.every((a, q) => (is(a) ? ok.has(key(e.fn, q)) && fs[e.fn].params[q] === f.params[p] : walk(a)));
      }
      return kids(e).every(walk);
    };
    return walk(f.body);
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const k of [...ok]) { const [fi, p] = k.split(":").map(Number); if (!reads(fs[fi], fi, p)) { ok.delete(k); changed = true; } }
  }
  // An array's length and item: from its columns where columns.ts stores
  // it so.
  const lengthOf = (t: AType, x: SExpr): SExpr => ({ k: "rt", fn: `array.${ir.columnItems?.has(t.index) ? "clength" : "length"}.a${t.index}`, args: [x] });
  const itemOf = (t: AType, x: SExpr, j: SExpr): SExpr => {
    const col = ir.columnItems?.get(t.index);
    return col && x.k === "local" && j.k === "local" ? col(x, j) : { k: "rt", fn: `array.get.a${t.index}`, args: [x, j] };
  };
  // Each (function, input) taking the two arrays: its copy.
  const copies = new Map<string, number>();
  const copy = (fi: number, p: number, xt: AType, yt: AType, pair: RType): number => {
    const k = `${key(fi, p)}:${xt.index}:${yt.index}`;
    const was = copies.get(k);
    if (was !== undefined) return was;
    const f = fs[fi], at = f.params.length, gi = fs.length;
    copies.set(k, gi);
    // The second array a new input after f's, f's locals after it.
    const shift = (i: number) => (i >= at ? i + 1 : i);
    const g: SFunc = { ...f, name: `${f.name}·zipped`, params: [...f.params.slice(0, p), xt, ...f.params.slice(p + 1), yt], locals: [...f.locals.slice(0, p), xt, ...f.locals.slice(p + 1, at), yt, ...f.locals.slice(at)], inner: true };
    fs.push(g);
    const same = new Set([p]), X: SExpr = { k: "local", i: p }, Y: SExpr = { k: "local", i: at };
    const is = (e: SExpr) => e.k === "local" && same.has(e.i);
    const put = (e: SExpr): SExpr => {
      if (e.k === "let" && is(e.value)) { same.add(e.i); return put(e.body); }
      if (e.k === "rt" && LENGTH.test(e.fn) && is(e.args[0])) {
        const nx = lengthOf(xt, X), ny = lengthOf(yt, Y);
        return { k: "if", t: "int", cond: { k: "rt", fn: "int.less", args: [nx, ny] }, then: nx, else: ny };
      }
      if (e.k === "rt" && GET.test(e.fn) && is(e.args[0])) {
        // Each item named, as an array's item read is (columns.ts reads
        // one so).
        const j0 = put(e.args[1]), u = g.locals.push(xt.item) - 1, w = g.locals.push(yt.item) - 1;
        const made: SExpr = { k: "let", i: u, value: itemOf(xt, X, j0), body: { k: "let", i: w, value: itemOf(yt, Y, j0), body: { k: "make", t: pair, args: [{ k: "local", i: u }, { k: "local", i: w }] } } };
        if (j0.k === "local") return made;
        // A position written: named, as a column's read takes a local.
        const ji = g.locals.push("f64") - 1;
        return { k: "let", i: ji, value: j0, body: { ...made, value: itemOf(xt, X, { k: "local", i: ji }), body: { ...(made as { body: SExpr & { k: "let" } }).body, value: itemOf(yt, Y, { k: "local", i: ji }) } } } as SExpr;
      }
      if (e.k === "call" && e.args.some(is)) {
        const q = e.args.findIndex(is);
        const h = copy(e.fn, q, xt, yt, pair);
        return { ...e, fn: h, args: [...e.args.map((a, r) => (r === q ? X : put(a))), Y] };
      }
      return mapKids(e, put);
    };
    g.body = put(mapLocals(f.body, shift));
    return gi;
  };
  let n = 0;
  const count = fs.length;
  for (let fi = 0; fi < count; fi++) {
    empties = new Set();
    const lets = (e: SExpr): void => { if (e.k === "let" && isEmpty(ir, e.value)) empties.add(e.i); kids(e).forEach(lets); };
    lets(fs[fi].body);
    const at = (e: SExpr): SExpr => {
      // A zipped named once and handed to a call: in the call.
      if (e.k === "let" && zippedOf(ir, e.value) !== null) {
        const v = e.i, uses: SExpr[] = [];
        // A map of them that may share its items on workers runs in turn,
        // as over columns (columns.ts): the workers would be sent the pairs.
        const inTurn = (x: SExpr): SExpr => (x.k === "if" && x.cond.k === "rt" && x.cond.fn === "map.worth" && x.cond.args.some((a) => a.k === "local" && a.i === v) ? inTurn(x.else) : mapKids(x, inTurn));
        const turned = inTurn(e.body);
        const look = (x: SExpr): void => { if (x.k === "local" && x.i === v) uses.push(x); kids(x).forEach(look); };
        look(turned);
        let placed = false;
        const into = (x: SExpr): SExpr => (x.k === "call" && !x.cps && x.args.some((a) => a.k === "local" && a.i === v) ? (placed = true, { ...x, args: x.args.map((a) => (a.k === "local" && a.i === v ? e.value : a)) }) : mapKids(x, into));
        if (uses.length === 1) { const body = into(turned); if (placed) return at(body); }
      }
      const r = mapKids(e, at);
      if (r.k !== "call" || r.cps) return r;
      const q = r.args.findIndex((a) => zippedOf(ir, a) !== null);
      if (q < 0 || !ok.has(key(r.fn, q))) return r;
      const z = zippedOf(ir, r.args[q])!, t = fs[r.fn].params[q];
      const pair = isArray(t) ? pairOf(t, z.xt, z.yt) : null;
      if (!pair || r.args.filter((a) => zippedOf(ir, a) !== null).length > 1) return r;
      n++;
      return { ...r, fn: copy(r.fn, q, z.xt, z.yt, pair), args: [...r.args.map((a, j) => (j === q ? z.x : a)), z.y] };
    };
    fs[fi].body = at(fs[fi].body);
  }
  return n;
}
