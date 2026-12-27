// The point nearest to a given one where some equations hold (L424e): what
// dragging a point of a figure asks for. Used by relate.ts `nearest`.
//
// Unknowns x, equations g(x) = 0, a target t. First onto the equations by
// Newton's method (its smallest step, by the pseudo-inverse), from the
// target. Then along them towards the target: a step in the direction of
// t − x that the equations leave free, back onto them, and kept only when it
// comes nearer (projected gradient descent, with backtracking). Last, Newton's
// method on the conditions a nearest point meets (Lagrange's), which takes the
// answer to a Float64's last digits. For linear equations the first step is
// already the answer.
//
// So it is the nearest one there is near the target: a curve that bends back
// may have a nearer one further round.

import { call as ecall, derive, evaluate as evaluateExpr, simplify } from "../../../invertible/src/expr.js";

type Expr = object;
const evaluate = evaluateExpr as unknown as (e: Expr, env: Record<string, number>) => number;

// A · y = b by elimination with the largest pivot; a row that says nothing
// new leaves its unknown 0.
function solved(a: number[][], b: number[]): number[] {
  const n = b.length, m = a.map((r, i) => [...r, b[i]]), at: number[] = [];
  const size = Math.max(1e-300, ...a.flat().map(Math.abs));
  let row = 0;
  for (let c = 0; c < n && row < n; c++) {
    let p = row;
    for (let i = row; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    if (Math.abs(m[p][c]) <= 1e-12 * size) continue;
    [m[row], m[p]] = [m[p], m[row]];
    for (let i = 0; i < n; i++) if (i !== row && m[i][c] !== 0) { const f = m[i][c] / m[row][c]; for (let j = c; j <= n; j++) m[i][j] -= f * m[row][j]; }
    at[row++] = c;
  }
  const y = new Array<number>(n).fill(0);
  at.forEach((c, i) => { y[c] = m[i][n] / m[i][c]; });
  return y;
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const plus = (a: number[], b: number[], by = 1) => a.map((x, i) => x + by * b[i]);
const across = (j: number[][], y: number[], n: number) => Array.from({ length: n }, (_, k) => j.reduce((s, r, i) => s + r[k] * y[i], 0));

// `sides`: each equation's two sides. `target`: where each unknown would
// like to be, and how many parts want it there; one that isn't in it (a
// number met on the way) may be anywhere.
export function nearestPoint(sides: [Expr, Expr][], names: string[], target: Record<string, { at: number; weight: number }>): Record<string, number> | null {
  const n = names.length, m = sides.length;
  const g = sides.map(([l, r]) => simplify(ecall("sub", l, r)) as Expr);
  const slope = g.map((e) => names.map((x) => simplify(derive(e, x)) as Expr));
  const env = (x: number[]) => Object.fromEntries(names.map((k, i) => [k, x[i]]));
  const at = (x: number[]) => { const v = env(x); return g.map((e) => evaluate(e, v)); };
  const slopes = (x: number[]) => { const v = env(x); return slope.map((r) => r.map((e) => evaluate(e, v))); };
  const fine = (xs: number[]) => xs.every(Number.isFinite);
  const weight = names.map((k) => target[k]?.weight ?? 0);
  const t = names.map((k) => target[k]?.at ?? 0);
  const off = (x: number[]) => Math.sqrt(x.reduce((s, v, i) => s + weight[i] * (v - t[i]) ** 2, 0));
  const size = (v: number[]) => Math.sqrt(dot(v, v));
  const scale = 1 + Math.max(0, ...t.map(Math.abs));
  // The part of v the equations leave free at x: v less its part along the slopes.
  const free = (j: number[][], v: number[]) => plus(v, across(j, solved(j.map((a) => j.map((b) => dot(a, b))), j.map((a) => dot(a, v))), n), -1);
  // Onto the equations, by the shortest steps; null where it gets no closer.
  const onto = (from: number[]): number[] | null => {
    let x = from, v = at(x);
    for (let round = 0; round < 60; round++) {
      if (!fine(v)) return null;
      const now = size(v);
      if (now === 0) return x;
      const j = slopes(x);
      if (!j.every(fine)) return null;
      const d = across(j, solved(j.map((a) => j.map((b) => dot(a, b))), v), n);
      let by = 1, y = x, w = v;
      for (; by > 1e-6; by /= 2) { y = plus(x, d, -by); w = at(y); if (fine(w) && size(w) < now) break; }
      if (by <= 1e-6) return now <= 1e-10 * scale ? x : null;
      x = y; v = w;
      if (size(v) <= 1e-15 * scale) return x;
    }
    return size(v) <= 1e-10 * scale ? x : null;
  };
  // Where the slopes say nothing (an arm stretched straight, a circle's
  // middle), the first step has no direction: start a little beside it.
  let x: number[] | null = null;
  for (const by of [0, 0.01, -0.01, 0.1, -0.1, 0.5, -0.5, 1, -1, 2, -2]) if ((x = onto(t.map((v, i) => v + by * (1 + i / (n + 1)))))) break;
  if (!x) return null;
  let by = 1;
  for (let round = 0; round < 500; round++) {
    const p = free(slopes(x), t.map((v, i) => weight[i] * (v - x![i])));
    if (!fine(p) || size(p) <= 1e-9 * scale) break;
    const now = off(x);
    let next: number[] | null = null;
    for (by = Math.min(1, by * 4); by > 1e-12; by /= 2) { next = onto(plus(x, p, by)); if (next && off(next) < now) break; next = null; }
    if (!next) break;
    const gained = now - off(next);
    x = next;
    if (gained <= 1e-14 * scale) break;
  }
  // Lagrange's conditions: x − t + λ · slopes = 0 and g = 0, by Newton.
  const bends = slope.map((r) => r.map((e) => names.map((k) => simplify(derive(e, k)) as Expr)));
  let { l, y } = { y: x, l: solved(slopes(x).map((a) => slopes(x!).map((b) => dot(a, b))), slopes(x).map((a) => dot(a, t.map((v, i) => weight[i] * (v - x![i]))))) };
  for (let round = 0; round < 20; round++) {
    const j = slopes(y), v = at(y), e = env(y);
    const h = names.map((_, a) => names.map((_, b) => (a === b ? weight[a] : 0) + bends.reduce((s, q, i) => s + (l[i] === 0 ? 0 : l[i] * evaluate(q[a][b], e)), 0)));
    const pull = plus(y.map((q, i) => weight[i] * (q - t[i])), across(j, l, n));
    const step = solved([...h.map((r, a) => [...r, ...j.map((q) => q[a])]), ...j.map((q) => [...q, ...new Array<number>(m).fill(0)])], [...pull, ...v].map((q) => -q));
    if (!fine(step)) break;
    y = plus(y, step.slice(0, n)); l = plus(l, step.slice(n));
    if (size(step.slice(0, n)) <= 1e-16 * scale) break;
  }
  // Kept when it is on the equations as well as before, and no further.
  const near = (a: number[]) => size(at(a));
  if (fine(y) && near(y) <= Math.max(near(x), 1e-14 * scale) && off(y) <= off(x) + 1e-9 * scale && size(plus(y, x, -1)) <= 1e-3 * scale) x = y;
  return env(x);
}
