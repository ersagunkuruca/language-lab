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

import { originalOf, PRELUDE_DEFS } from "../../ters/src/lang/prelude-ids.ts";
import { mapKids, type CoreIR, type SExpr } from "./scalar.ts";

export function writtenArrays(ir: Pick<CoreIR, "funcs">): void {
  const append = new Set(ir.funcs.flatMap((f, i) => (originalOf(f.def) === PRELUDE_DEFS.append ? [i] : [])));
  const go = (e: SExpr): SExpr => {
    const x = mapKids(e, go);
    const m = x.k === "rt" ? /^array\.of\.(a\d+)$/.exec(x.fn) : null;
    if (!m || x.k !== "rt" || x.args.length !== 1) return x;
    const l = x.args[0];
    if (l.k === "list") return { ...x, fn: `array.ofItems.${m[1]}`, args: l.items };
    const items = (y: SExpr) => (y.k === "rt" && y.fn === `array.items.${m[1]}` && y.args.length === 1 ? y.args[0] : null);
    if (l.k === "call" && append.has(l.fn) && !l.cps && l.args.length === 2 && items(l.args[0]) && items(l.args[1])) return { ...x, fn: `array.concat.${m[1]}`, args: [items(l.args[0])!, items(l.args[1])!] };
    if (items(l)) return items(l)!;
    return x;
  };
  for (const f of ir.funcs) f.body = go(f.body);
}
