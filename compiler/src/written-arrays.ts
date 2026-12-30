// Arrays made with no list between, where the program writes one: for
// compiled JavaScript (core-js.ts) and C (c.ts, I2017).
//
// `array of` a written list: `array.ofItems`, its items handed as they
// are, so no cons cell is made for each to be read back.
// And `array of(append(items of a, items of b))` of two arrays of its
// own kind: `array.concat`, the two copied into one, with no list between
// (C324: bazaar's `concat arrays`, joining two rows at every match).
// And `array of(items of a)` is a itself, an array being a value (C304c:
// mnist's Newton weights, made by a map on workers, then read back as a
// list into an array of Duals that columns can't make, so kept as rows).
// And `array of(copies(n, x))` is `array.copies`, the array filled with x
// at once (I2023: related-posts' counts, 0 for each post, made a cell for
// each). WebAssembly has this one and `array of(items of a)` too (I2031).

import { originalOf, PRELUDE_DEFS, SPLIT_COPIED_FROM, typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";
import { isArray, isRecord, mapKids, type CoreIR, type SExpr } from "./scalar.ts";

export function copiedArrays(ir: Pick<CoreIR, "funcs" | "arrays">): void {
  const copies = new Set(ir.funcs.flatMap((f, i) => (typedOriginalOf(f.def) === PRELUDE_DEFS.copies && !f.inner && !f.budgeted && !f.multi && f.params.length === 2 ? [i] : [])));
  // Where the program's lists are arrays (library-reps.ts, rep-split.ts), its
  // `copies` gives one already, an item at a time: that is the filled array
  // (I2026).
  for (const f of ir.funcs) {
    const from = typedOriginalOf(f.def), t = f.result, a = isArray(t) ? ir.arrays.indexOf(t) : -1;
    if ((SPLIT_COPIED_FROM.get(from) ?? from) !== PRELUDE_DEFS.copies || f.inner || f.budgeted || f.multi || f.params.length !== 2) continue;
    if (!isArray(t) || a < 0 || isRecord(t.item) || f.params[1] !== t.item) continue;
    f.body = { k: "rt", fn: `array.copies.a${a}`, args: [{ k: "local", i: 0 }, { k: "local", i: 1 }] } as SExpr;
  }
  if (!copies.size) return;
  const go = (e: SExpr): SExpr => {
    const x = mapKids(e, go);
    const m = x.k === "rt" ? /^array\.of\.a(\d+)$/.exec(x.fn) : null;
    const l = m && x.k === "rt" && x.args.length === 1 ? x.args[0] : null;
    // (An array of records may be kept as columns, which this can't fill.)
    if (!m || !l || l.k !== "call" || !copies.has(l.fn) || l.cps || isRecord(ir.arrays[Number(m[1])].item)) return x;
    return { ...x, fn: `array.copies.a${m[1]}`, args: l.args } as SExpr;
  };
  for (const f of ir.funcs) f.body = go(f.body);
}

// `trips`: only an array made a list to be an array again, given as it is,
// for a target with nothing for the others (WebAssembly).
export function writtenArrays(ir: Pick<CoreIR, "funcs">, trips = false): void {
  const append = new Set(ir.funcs.flatMap((f, i) => (originalOf(f.def) === PRELUDE_DEFS.append ? [i] : [])));
  const go = (e: SExpr): SExpr => {
    const x = mapKids(e, go);
    const m = x.k === "rt" ? /^array\.of\.(a\d+)$/.exec(x.fn) : null;
    if (!m || x.k !== "rt" || x.args.length !== 1) return x;
    const l = x.args[0];
    if (!trips && l.k === "list") return { ...x, fn: `array.ofItems.${m[1]}`, args: l.items };
    const items = (y: SExpr) => (y.k === "rt" && y.fn === `array.items.${m[1]}` && y.args.length === 1 ? y.args[0] : null);
    if (!trips && l.k === "call" && append.has(l.fn) && !l.cps && l.args.length === 2 && items(l.args[0]) && items(l.args[1])) return { ...x, fn: `array.concat.${m[1]}`, args: [items(l.args[0])!, items(l.args[1])!] };
    if (items(l)) return items(l)!;
    return x;
  };
  for (const f of ir.funcs) f.body = go(f.body);
}
