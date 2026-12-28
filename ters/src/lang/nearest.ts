// The point nearest to a given one where some equations and limits hold
// (L424e, L424i): what dragging a point of a figure asks for. Used by
// relate.ts `nearest`.
//
// Unknowns x, equations g(x) = 0, limits h(x) ≥ 0, a target t. First onto the
// equations and inside the limits by Newton's method, each step the shortest
// that keeps them all as their slopes say. Then towards the target the same
// way (sequential quadratic programming, Wilson 1963): each step goes to the
// nearest point there would be if everything were straight, with the bend of
// what pushes back counted in, then back onto the equations, and is kept only
// when it comes nearer. For linear equations the first step is already the
// answer.
//
// So it is the nearest one there is near the target: a curve that bends back
// may have a nearer one further round.

import { call as ecall, FN, simplify } from "../../../invertible/src/expr.js";

type Expr = object;
type Tree = { k: "num"; v: number } | { k: "var"; name: string } | { k: "call"; f: string; args: Tree[] };

// Expressions kept as numbered parts, each part they share only once: an
// arm's equations, their slopes and their slopes' slopes read the same few
// sines over and over. A part comes after those it reads.
function parts(names: string[]) {
  type Part = { f: string; a: number; b: number; v: number };
  const all: Part[] = names.map(() => ({ f: "", a: -1, b: -1, v: 0 })), at = new Map<string, number>(), known = new Map<number, number>();
  const add = (key: string, p: Part) => { let i = at.get(key); if (i === undefined) { at.set(key, i = all.length); all.push(p); } return i; };
  const number = (v: number) => add(Object.is(v, -0) ? "-0" : `${v}`, { f: "", a: -1, b: -1, v });
  const is = (i: number, v: number) => i >= names.length && !all[i].f && all[i].v === v;
  const call = (f: string, a: number, b = -1): number => {
    if (f === "mul") { if (is(a, 0) || is(b, 0)) return number(0); if (is(a, 1)) return b; if (is(b, 1)) return a; }
    if (f === "add") { if (is(a, 0)) return b; if (is(b, 0)) return a; }
    return add(`${f} ${a} ${b}`, { f, a, b, v: 0 });
  };
  const put = (e: Tree, given?: number[]): number => {
    if (e.k === "num") return number(e.v);
    if (e.k === "call") { const [a, b] = e.args.map((x) => put(x, given)); return call(e.f, a, b); }
    const i = given ? given[+e.name] : names.indexOf(e.name);
    if (i < 0) throw new Error(`unbound variable ${e.name}`);
    return i;
  };
  // How fast part i goes as unknown k does, by the chain rule.
  const slope = (i: number, k: number): number => {
    const { f, a, b } = all[i], key = i * names.length + k;
    if (!f) return number(i === k ? 1 : 0);
    let s = known.get(key);
    if (s !== undefined) return s;
    const from = b < 0 ? [a] : [a, b];
    s = number(0);
    from.forEach((x, n) => { const d = slope(x, k); if (!is(d, 0)) s = call("add", s!, call("mul", put(BY[f].d[n](from.map((_, m) => ({ k: "var", name: `${m}` }))), from), d)); });
    known.set(key, s);
    return s;
  };
  // These parts' values where the unknowns are x.
  const values = (out: number[]): ((x: number[]) => number[]) => {
    const need = new Set<number>(), todo = out.slice();
    while (todo.length) { const i = todo.pop()!; if (i < 0 || need.has(i)) continue; need.add(i); if (all[i].f) todo.push(all[i].a, all[i].b); }
    const m = all.map((p) => p.v), steps = [...need].filter((i) => all[i].f).sort((a, b) => a - b).map((to) => ({ to, f: BY[all[to].f].eval, a: all[to].a, b: all[to].b }));
    return (x) => {
      for (let i = 0; i < x.length; i++) m[i] = x[i];
      for (const { to, f, a, b } of steps) m[to] = b < 0 ? f(m[a]) : f(m[a], m[b]);
      return out.map((i) => m[i]);
    };
  };
  return { put: (e: Expr) => put(e as Tree), slope, values };
}
const BY = FN as unknown as Record<string, { eval: (...xs: number[]) => number; d: ((args: Tree[]) => Tree)[] }>;
const rows = (xs: number[], n: number) => Array.from({ length: xs.length / n }, (_, i) => xs.slice(i * n, i * n + n));

// A · y = b by elimination with the largest pivot; a row that says nothing
// new leaves its unknown 0.
function solved(a: number[][], b: number[], least = 1e-12): number[] {
  const n = b.length, m = a.map((r, i) => [...r, b[i]]), at: number[] = [];
  const size = Math.max(1e-300, ...a.flat().map(Math.abs));
  let row = 0;
  for (let c = 0; c < n && row < n; c++) {
    let p = row;
    for (let i = row; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    if (Math.abs(m[p][c]) <= least * size) continue;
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
// The shortest y with a · y = −v for the first `m` rows, and a · y ≥ −v for
// the rest, and how hard each row pushes. A row past m pushes one way only:
// rows are taken in while they are crossed, and let go when they would pull
// (Lawson and Hanson's non-negative least squares, 1974, on the pushes).
function shortest(a: number[][], v: number[], m: number, n: number): { step: number[]; push: number[] } {
  const k = a.length, g = a.map((r) => a.map((q) => dot(r, q))), size = a.map((r, i) => Math.sqrt(g[i][i]) || 1);
  let on = a.map((_, i) => i).filter((i) => i < m), push = new Array<number>(k).fill(0);
  // A little give (`soft`) while choosing: three limits meeting at a corner
  // of a plane leave no one answer, and with it the one to let go is the one
  // that pulls. The chosen ones are then met exactly.
  const met = (soft = 1e-11) => { const y = solved(on.map((i) => on.map((j) => g[i][j] * (i === j ? 1 + soft : 1))), on.map((i) => -v[i]), soft ? 1e-15 : 1e-12), all = new Array<number>(k).fill(0); on.forEach((i, at) => { all[i] = y[at]; }); return all; };
  if (m) push = met(k > m ? undefined : 0);
  for (let round = 0; round < 3 * k; round++) {
    let worst = -1, by = 1e-15;
    const give = 1e-10 * Math.max(0, ...push.map((x, i) => Math.abs(x) * size[i]));
    for (let i = m; i < k; i++) if (!on.includes(i)) { const short = (-v[i] - g[i].reduce((s, x, j) => s + x * push[j], 0)) / size[i] - give; if (short > by) { by = short; worst = i; } }
    if (worst < 0) break;
    on.push(worst);
    for (;;) {
      const next = met(), pulls = on.filter((i) => i >= m && next[i] <= 0);
      if (!pulls.length) { push = next; break; }
      const part = Math.min(...pulls.map((i) => (push[i] === next[i] ? 0 : push[i] / (push[i] - next[i]))));
      push = push.map((x, i) => x + part * (next[i] - x));
      const kept = on.filter((i) => i < m || (next[i] > 0 || push[i] > 1e-15 * (1 + Math.abs(next[i]))));
      on = kept.length < on.length ? kept : on.filter((i) => i !== pulls[0]);
      push = push.map((x, i) => (on.includes(i) ? x : 0));
    }
    if (!on.includes(worst)) break; // it says nothing the others don't
  }
  if (k > m) push = met(0);
  return { step: across(a, push, n), push };
}
// m as root · root turned over, `add` more down the middle (Cholesky's);
// null where it bends down some way.
function halves(m: number[][], add: number): number[][] | null {
  const l = m.map((r) => r.map(() => 0));
  for (let i = 0; i < m.length; i++) for (let j = 0; j <= i; j++) {
    let s = m[i][j] + (i === j ? add : 0);
    for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
    if (i !== j) l[i][j] = s / l[j][j];
    else if (s > 0.5 * add) l[i][i] = Math.sqrt(s);
    else return null;
  }
  return l;
}
// y with root · y = b, and with root turned over.
const down = (l: number[][], b: number[]) => { const y: number[] = []; for (let i = 0; i < b.length; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= l[i][k] * y[k]; y.push(s / l[i][i]); } return y; };
const up = (l: number[][], b: number[]) => { const y = b.slice(); for (let i = b.length - 1; i >= 0; i--) { for (let k = i + 1; k < b.length; k++) y[i] -= l[k][i] * y[k]; y[i] /= l[i][i]; } return y; };
const across = (j: number[][], y: number[], n: number) => Array.from({ length: n }, (_, k) => j.reduce((s, r, i) => s + r[k] * y[i], 0));

// `sides`: each equation's two sides. `limits`: each one's first is at least
// its second, or more than it where it says so. `target`: where each unknown
// would like to be, and how many parts want it there; one that isn't in it (a
// number met on the way) may be anywhere. The conditions are read once, for as
// many targets as are asked: a drag asks one a frame. Gives the place, and how
// far the equations are from holding there.
export function nearestPoint(sides: [Expr, Expr][], names: string[], limits: [Expr, Expr, boolean][] = []): (target: Record<string, { at: number; weight: number }>) => { at: Record<string, number>; off: number } | null {
  const n = names.length, m = sides.length;
  const all = parts(names), g = [...sides, ...limits].map(([l, r]) => all.put(simplify(ecall("sub", l, r)) as Expr)), ks = names.map((_, k) => k);
  const at = all.values(g), slopesAt = all.values(g.flatMap((e) => ks.map((k) => all.slope(e, k)))), slopes = (x: number[]) => rows(slopesAt(x), n);
  // Each one's slopes' slopes, made when it first pushes.
  const bent: ((x: number[]) => number[][])[] = [], bend = (i: number) => bent[i] ??= ((f) => (x: number[]) => rows(f(x), n))(all.values(ks.flatMap((k) => ks.map((q) => all.slope(all.slope(g[i], k), q)))));
  return (target) => {
    const fine = (xs: number[]) => xs.every(Number.isFinite);
    const weight = names.map((k) => target[k]?.weight ?? 0);
    const t = names.map((k) => target[k]?.at ?? 0);
    const off = (x: number[]) => Math.sqrt(x.reduce((s, v, i) => s + weight[i] * (v - t[i]) ** 2, 0));
    const size = (v: number[]) => Math.sqrt(dot(v, v));
    // How far from holding: an equation's difference, a limit's where crossed.
    const wrong = (v: number[], inside?: number[]) => Math.sqrt(v.reduce((s, x, i) => s + (i < m ? x : Math.min(0, x - (inside?.[i] ?? 0))) ** 2, 0));
    const scale = 1 + Math.max(0, ...t.map(Math.abs));
    const pull = (x: number[]) => t.map((v, i) => weight[i] * (v - x[i]));
    // The step from x towards the target that the equations and limits leave
    // free: Newton's, which bends with those that push (∑ push · their slopes'
    // slopes), so a hand far out of reach doesn't zigzag round its circle.
    const towards = (x: number[], last: number[]) => {
      const j = slopes(x), v = at(x), on = g.map((_, i) => i).filter((i) => last[i] !== 0), bends = on.map((i) => bend(i)(x));
      const most = Math.max(1, ...on.map((i, k) => Math.abs(last[i]) * Math.max(...bends[k].flat().map(Math.abs))));
      // Stiff across the ones that push, where no step is taken anyway.
      const stiff = on.map((i) => 30 * most / Math.max(1e-300, dot(j[i], j[i])));
      const m2 = names.map((_, a) => names.map((_, b) => (a === b ? weight[a] : 0) + on.reduce((s, i, k) => s - last[i] * bends[k][a][b] + stiff[k] * j[i][a] * j[i][b], 0)));
      let root: number[][] | null = null;
      for (let add = 1e-12 * most; !root && Number.isFinite(add); add *= 20) root = halves(m2, add);
      if (!root) return { step: names.map(() => NaN), push: last };
      const { step, push } = shortest(j.map((a) => down(root!, a)), plus(j.map((a) => dot(a, up(root!, down(root!, pull(x))))), v.map((q, i) => (i < m ? q : Math.max(0, q)))), m, n);
      return { step: up(root, plus(down(root, pull(x)), step)), push };
    };
    // Onto the equations and inside the limits, by the shortest steps; null
    // where it gets no closer.
    const onto = (from: number[], inside?: number[]): number[] | null => {
      let x = from, v = at(x);
      for (let round = 0; round < 60; round++) {
        if (!fine(v)) return null;
        const now = wrong(v, inside);
        if (now === 0) return x;
        const j = slopes(x);
        if (!j.every(fine)) return null;
        const d = shortest(j, v.map((q, i) => (i < m ? q : q - (inside?.[i] ?? 0))), m, n).step;
        let by = 1, y = x, w = v;
        for (; by > 1e-6; by /= 2) { y = plus(x, d, by); w = at(y); if (fine(w) && wrong(w, inside) < now) break; }
        if (by <= 1e-6) return now <= 1e-10 * scale ? x : null;
        x = y; v = w;
        if (wrong(v, inside) <= 1e-15 * scale) return x;
      }
      return wrong(v, inside) <= 1e-10 * scale ? x : null;
    };
    // Where the slopes say nothing (an arm stretched straight, a circle's
    // middle), the first step has no direction: start a little beside it.
    let x: number[] | null = null;
    for (const by of [0, 0.01, -0.01, 0.1, -0.1, 0.5, -0.5, 1, -1, 2, -2]) if ((x = onto(t.map((v, i) => v + by * (1 + i / (n + 1)))))) break;
    if (!x) return null;
    // Nearer each step, till the steps are so short that a Float64 can't tell
    // how much nearer; the last few are taken as they come.
    let push = g.map(() => 0);
    for (let round = 0; round < 100; round++) {
      const t = towards(x, push), far = size(t.step), now = off(x);
      push = t.push;
      if (!Number.isFinite(far) || far <= 1e-15 * scale) break;
      let next: number[] | null = null;
      if (far <= 1e-5 * scale) { next = onto(plus(x, t.step)); if (next && off(next) > now + 1e-9 * scale) next = null; }
      else for (let by = 1; by > 1e-9; by /= 2) { next = onto(plus(x, t.step, by)); if (next && off(next) < now) break; next = null; }
      if (!next) break;
      x = next;
      if (far <= 1e-10 * scale) break;
    }
    // Limits hold as a program reads them, whatever a Float64 rounds: a hair
    // inside, or right at the number where one unknown is held to it (y ≤ 3).
    const v = at(x), j = slopes(x), plain = (i: number) => !limits[i - m][2] && j[i].filter((q) => q !== 0).length === 1 && size(j[i]) === 1;
    const hair = j.map((a, i) => (i < m || plain(i) ? 0 : 1e-13 * scale * Math.max(1, size(a))));
    if (v.some((q, i) => i >= m && q < hair[i])) {
      if (!(x = onto(x, hair))) return null;
      at(x).forEach((q, i) => { if (i >= m && plain(i) && q !== 0 && Math.abs(q) <= 1e-12 * scale) { const k = j[i].findIndex((a) => a !== 0); x![k] -= q * j[i][k]; } });
    }
    return { at: Object.fromEntries(names.map((k, i) => [k, x![i]])), off: wrong(at(x)) / scale };
  };
}
