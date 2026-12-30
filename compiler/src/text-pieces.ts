// A piece of a text compared where it lies (I2021), for C (c.ts) and
// WebAssembly (wasm.ts): `slice(t, i, j) = p` is `text.pieceIs`, with no
// text made of the piece to be read once and freed. (JavaScript's engine
// makes no copy of a short piece either, so core-js.ts has no need.)
// A definition that prints, read backwards, asks this of every literal in
// it, as `json read` does of `json spelled`'s.

import { mapKids, type SExpr } from "./scalar.ts";

export function comparedPieces(e: SExpr): SExpr {
  const x = mapKids(e, comparedPieces);
  if (x.k !== "rt" || x.fn !== "text.equal") return x;
  const [a, b] = x.args;
  const cut = (y: SExpr) => y.k === "rt" && y.fn === "text.slice";
  if (cut(a)) return { ...x, fn: "text.pieceIs", args: [...(a as SExpr & { k: "rt" }).args, b] };
  // The other way round, where the order the two are worked out in can't be told.
  if (cut(b) && (a.k === "text" || a.k === "local")) return { ...x, fn: "text.pieceIs", args: [...(b as SExpr & { k: "rt" }).args, a] };
  return x;
}
