// A check that a Float64 is finite, made only where a comparison leaves it
// open (I2007, on C).
//
// Mandelbrot asks `4 < zr·zr + zi·zi` once a step, and the sum is checked
// first, since a comparison may not see one that overflowed: two questions
// about one number. But a sum of squares is not below 0, so when it is 4 or
// less it is finite, and one question settles nearly every step. The check
// stays on the other way, before anything else there: an infinite sum and a
// NaN both come that way, as neither is less than anything here.
//
//   if 4 < check(s) then A else B    if s < (the next number after 4) then B else (check(s); A)
//   if check(s) < 4 then A else B    if s < 4 then A else (check(s); B)
//
// Only against a number written in the program, and only for a value that
// can't be below 0: squares, absolute values and sums of them.

import { mapKids, type CoreIR, type SExpr } from "./scalar.ts";
import { checkOf } from "./finite-checks.ts";
import { op } from "./sexpr.ts";

// The next Float64 after x, x not below 0.
function after(x: number): number {
  const f = new Float64Array([x]), b = new BigUint64Array(f.buffer);
  b[0]++;
  return f[0];
}

export function lateChecks(ir: CoreIR): number {
  let made = 0;
  for (const f of ir.funcs) {
    // What each let binds, for the lets around where we are.
    const is = new Map<number, SExpr>();
    // Not below 0: a number from 0 up, infinite, or NaN.
    const upward = (e: SExpr): boolean => {
      if (e.k === "num") return e.v >= 0;
      if (e.k === "local") { const v = is.get(e.i); return v !== undefined && upward(v); }
      if (e.k !== "op") return false;
      const [a, b] = e.args;
      if (e.op === "abs") return true;
      if (e.op === "add") return upward(a) && upward(b);
      return e.op === "mul" && a.k === "local" && b.k === "local" && a.i === b.i;
    };
    const limit = (e: SExpr): number | null => (e.k === "num" && Number.isFinite(e.v) && e.v >= 0 && !Object.is(e.v, -0) && Number.isFinite(after(e.v)) ? e.v : null);
    const go = (e: SExpr): SExpr => {
      if (e.k === "let") {
        const value = go(e.value), was = is.get(e.i);
        is.set(e.i, value);
        const body = go(e.body);
        if (was) is.set(e.i, was); else is.delete(e.i);
        return { ...e, value, body };
      }
      if (e.k === "if" && !e.check && e.cond.k === "op" && e.cond.op === "less") {
        const [a, b] = e.cond.args, over = limit(a), under = limit(b);
        let checked = over !== null ? b : under !== null ? a : null;
        // The value is most often named for its check there.
        const named = checked?.k === "let" ? checked : null;
        if (named) { checked = named.body; is.set(named.i, named.value); }
        const l = checked && checkOf(checked);
        if (checked?.k === "if" && l !== null && checked.else.k === "local" && checked.else.i === l && upward(checked.else)) {
          const [near, far] = over !== null ? [e.else, e.then] : [e.then, e.else];
          const at = f.locals.push("f64") - 1;
          made++;
          const asked: SExpr = { ...e, cond: op("less", { k: "local", i: l }, { k: "num", v: over !== null ? after(over) : under! }), then: go(near), else: { k: "let", i: at, value: checked, body: go(far) } };
          if (!named) return asked;
          is.delete(named.i);
          const { check: _, ...rest } = named;
          return { ...rest, value: go(named.value), body: asked };
        }
        if (named) is.delete(named.i);
      }
      return mapKids(e, go);
    };
    f.body = go(f.body);
  }
  return made;
}
