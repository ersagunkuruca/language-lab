// A function that spends from a budget (`with fuel`) spends one each time it
// is called (scalar.ts `spends`). A pass that gives it a copy to go on in
// (a loop's counts untagged, its reads unchecked) leaves the function
// entering the copy, and both spend: the call counted twice, and a budget
// ran out one call too soon (I3024). So what the function spent is given
// back on the way into the copy.
import type { SExpr, SFunc } from "./scalar.ts";

export function intoCopy(f: SFunc, go: SExpr): SExpr {
  if (!f.spends) return go;
  const left = f.locals.push("f64") - 1;
  return { k: "let", i: left, value: { k: "rt", fn: "fuel.swap", args: [{ k: "op", op: "add", args: [{ k: "rt", fn: "fuel.get", args: [] }, { k: "num", v: 1 }] }] }, body: go };
}
