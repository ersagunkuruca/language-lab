// Random conditions over small ranges, each with the true answer to "does
// some value make it true?" worked out without the solver: every Int from
// -4 to 4 and both Bools tried, and for fractions a point in every piece
// that the condition's lines cut the square into. A piece is a corner, an
// edge or a polygon, and has inside it the middle of one, two or three of
// its corners, so a linear condition true anywhere is true at one of them.

import type { NodeOf } from "../src/model.ts";
import { baseNames, checkOptions } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { decided } from "../src/lang/relate.ts";
import { S } from "../src/lang/std.ts";
import { newDefinition } from "../src/lang/toplevel.ts";
import * as T from "../../editor/typed.ts";

export type Kind = "Int" | "fraction" | "Float64" | "Bool";
type F = { n: bigint; d: bigint };
const g = (a: bigint, b: bigint): bigint => (b ? g(b, a % b) : a < 0n ? -a : a);
export const fr = (n: bigint | number, d: bigint | number = 1): F => { let a = BigInt(n), b = BigInt(d); if (b < 0n) { a = -a; b = -b; } const k = g(a, b) || 1n; return { n: a / k, d: b / k }; };
const add = (a: F, b: F) => fr(a.n * b.d + b.n * a.d, a.d * b.d), mul = (a: F, b: F) => fr(a.n * b.n, a.d * b.d);
const cmp = (a: F, b: F) => { const l = a.n * b.d, r = b.n * a.d; return l < r ? -1 : l > r ? 1 : 0; };

// A sum of factor · unknown, products of two unknowns, and a number.
interface Sum { of: { k: F; v: number; w?: number }[]; c: F }
export type Cond =
  | { k: "cmp"; op: "<" | "<=" | ">" | ">=" | "=" | "/="; a: Sum; b: Sum }
  | { k: "bool"; v: number } | { k: "same"; v: number; w: number }
  | { k: "and" | "or"; a: Cond; b: Cond } | { k: "not"; a: Cond }
  | { k: "if"; c: Cond; a: Cond; b: Cond }
  | { k: "some"; v: number; a: Cond };   // for some of one more unknown, = yes
export interface Asked { kind: Kind; vars: number; cond: Cond; linear: boolean; text: string }

const NAMES = ["x", "y", "z", "w"];

export function asked(r: () => number, products: boolean): Asked {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)], whole = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const kind = pick<Kind>(["Int", "Int", "Int", "fraction", "fraction", "Float64", "Bool"]);
  const top = kind === "fraction" || kind === "Float64" ? whole(1, 2) : kind === "Int" ? whole(1, 3) : whole(1, 4);
  let vars = top, linear = true;
  const HI = kind === "Int" ? fr(4) : fr(9, 2), LO = fr(-HI.n, HI.d);
  const num = (): F => (kind === "Int" ? fr(whole(-6, 6)) : fr(whole(-6, 6) * 2 + 1, 2));
  const factor = (): F => (kind === "Int" || r() < 0.7 ? fr(pick([1, 1, 1, -1, 2, 3, -2, 5])) : fr(pick([1, 3, -1]), 2));
  const sum = (inside: number[]): Sum => {
    const of: Sum["of"] = inside.filter(() => r() < 0.75).map((v) => ({ k: factor(), v }));
    if (!of.length) of.push({ k: factor(), v: pick(inside) });
    if (products && r() < 0.35) { linear = false; of[0] = { k: fr(1), v: pick(inside), w: pick(inside) }; }
    return { of, c: r() < 0.3 ? num() : fr(0) };
  };
  const one = (v: number): Sum => ({ of: [{ k: fr(1), v }], c: fr(0) }), just = (c: F): Sum => ({ of: [], c });
  const atom = (inside: number[]): Cond => {
    if (kind === "Bool") return inside.length > 1 && r() < 0.5 ? { k: "same", v: pick(inside), w: pick(inside) } : { k: "bool", v: pick(inside) };
    return { k: "cmp", op: pick(["<", "<=", ">", ">=", "=", "=", "/="]), a: sum(inside), b: r() < 0.25 ? sum(inside) : just(num()) };
  };
  const box = (v: number): Cond => (kind === "Bool" ? { k: "or", a: { k: "bool", v }, b: { k: "not", a: { k: "bool", v } } }
    : { k: "and", a: { k: "cmp", op: ">=", a: one(v), b: just(LO) }, b: { k: "cmp", op: "<=", a: one(v), b: just(HI) } });
  const inner = kind === "fraction" || kind === "Float64" ? 2 : 3;
  const tree = (depth: number, inside: number[], positive: boolean): Cond => {
    const at = r();
    if (depth === 0 || at < 0.25) return atom(inside);
    if (at < 0.6) return { k: "and", a: tree(depth - 1, inside, positive), b: tree(depth - 1, inside, positive) };
    if (at < 0.75) return { k: "or", a: tree(depth - 1, inside, positive), b: tree(depth - 1, inside, positive) };
    if (at < 0.87) return { k: "not", a: tree(depth - 1, inside, false) };
    if (at < 0.93 || !positive || vars >= inner) return { k: "if", c: tree(depth - 1, inside, false), a: tree(depth - 1, inside, positive), b: tree(depth - 1, inside, positive) };
    const v = vars++;
    return { k: "some", v, a: { k: "and", a: box(v), b: tree(depth - 1, [...inside, v], true) } };
  };
  const outer = [...Array(top).keys()];
  let cond = tree(whole(1, 3), outer, true);
  // Each unknown's range, before or after the rest.
  for (const v of outer) if (kind !== "Bool") cond = r() < 0.5 ? { k: "and", a: box(v), b: cond } : { k: "and", a: cond, b: box(v) };
  return { kind, vars: top, cond, linear, text: `(${outer.map((v) => NAMES[v]).join(", ")}) => ${show(cond, kind)}` };
}

const digits = (c: F, kind: Kind): string => { const t = c.d === 1n ? `${c.n}` + (kind === "Int" ? "" : ".0") : `${Number(c.n) / Number(c.d)}`; return kind === "Float64" ? `as float64(${t})` : t; };
function showSum(s: Sum, kind: Kind): string {
  const parts = s.of.map(({ k, v, w }) => { const x = w === undefined ? NAMES[v] : `${NAMES[v]} * ${NAMES[w]}`; return k.n === 1n && k.d === 1n ? x : `${k.n < 0n ? `(${digits(k, kind)})` : digits(k, kind)} * ${x}`; });
  if (s.c.n !== 0n || !parts.length) parts.push(s.c.n < 0n && parts.length ? `(${digits(s.c, kind)})` : digits(s.c, kind));
  return parts.join(" + ");
}
export function show(c: Cond, kind: Kind): string {
  switch (c.k) {
    case "cmp": return c.op === "/=" ? `not (${showSum(c.a, kind)} = ${showSum(c.b, kind)})` : `(${showSum(c.a, kind)} ${c.op} ${showSum(c.b, kind)})`;
    case "bool": return NAMES[c.v];
    case "same": return `(${NAMES[c.v]} = ${NAMES[c.w]})`;
    case "not": return `not (${show(c.a, kind)})`;
    case "if": return `(if ${show(c.c, kind)} then ${show(c.a, kind)} else ${show(c.b, kind)})`;
    case "some": return `(for some((${NAMES[c.v]}) => ${show(c.a, kind)}) = yes)`;
    default: return `(${show(c.a, kind)} ${c.k} ${show(c.b, kind)})`;
  }
}

type At = (F | boolean)[];
const valueOf = (s: Sum, at: At): F => s.of.reduce((t, { k, v, w }) => add(t, mul(k, w === undefined ? at[v] as F : mul(at[v] as F, at[w] as F))), s.c);
function linesIn(c: Cond, out: [F, F, F][] = []): [F, F, F][] {
  if (c.k === "cmp") { const m = [fr(0), fr(0)]; let k = c.a.c; for (const [s, sg] of [[c.a, 1], [c.b, -1]] as const) { for (const t of s.of) m[t.v] = add(m[t.v], mul(t.k, fr(sg))); if (sg < 0) k = add(k, mul(s.c, fr(-1))); } out.push([m[0], m[1], k]); }
  else if (c.k === "some" || c.k === "not") linesIn(c.a, out);
  else if (c.k === "if") { linesIn(c.c, out); linesIn(c.a, out); linesIn(c.b, out); }
  else if (c.k === "and" || c.k === "or") { linesIn(c.a, out); linesIn(c.b, out); }
  return out;
}
const HALF = fr(1, 2);
// The values of one unknown to try, given the ones before it: where a line
// crosses, and the middle between two crossings.
function between(points: F[]): F[] {
  const s = points.sort(cmp).filter((p, i, a) => !i || cmp(p, a[i - 1]));
  return s.flatMap((p, i) => (i ? [mul(add(s[i - 1], p), HALF), p] : [p]));
}
function holds(c: Cond, at: At, kind: Kind, lines: [F, F, F][]): boolean {
  switch (c.k) {
    case "cmp": { const d = cmp(valueOf(c.a, at), valueOf(c.b, at)); return c.op === "<" ? d < 0 : c.op === "<=" ? d <= 0 : c.op === ">" ? d > 0 : c.op === ">=" ? d >= 0 : c.op === "=" ? d === 0 : d !== 0; }
    case "bool": return at[c.v] as boolean;
    case "same": return at[c.v] === at[c.w];
    case "not": return !holds(c.a, at, kind, lines);
    case "if": return holds(c.c, at, kind, lines) ? holds(c.a, at, kind, lines) : holds(c.b, at, kind, lines);
    case "and": return holds(c.a, at, kind, lines) && holds(c.b, at, kind, lines);
    case "or": return holds(c.a, at, kind, lines) || holds(c.b, at, kind, lines);
    case "some": return tries(kind, c.v, at, lines).some((x) => { const next = [...at]; next[c.v] = x; return holds(c.a, next, kind, lines); });
  }
}
// What to try for unknown v, the ones before it given. For the first of two
// fractions, where two lines cross matters too.
function tries(kind: Kind, v: number, at: At, lines: [F, F, F][]): (F | boolean)[] {
  if (kind === "Bool") return [true, false];
  if (kind === "Int") return [...Array(9).keys()].map((i) => fr(i - 4));
  if (v === 1) return between(lines.filter((l) => l[1].n !== 0n).map(([a, b, c]) => mul(add(mul(a, at[0] as F), c), fr(-b.d, b.n))));
  const xs: F[] = [];
  for (const [a, b, c] of lines) {
    if (b.n === 0n && a.n !== 0n) xs.push(mul(c, fr(-a.d, a.n)));
    for (const [d, e, f] of lines) { const det = add(mul(a, e), mul(fr(-1), mul(b, d))); if (det.n !== 0n) xs.push(mul(add(mul(b, f), mul(fr(-1), mul(e, c))), fr(det.d, det.n))); }
  }
  return between(xs);
}
// Whether some value makes it true. Exact for Ints, Bools and linear
// fractions; for the rest only a yes is sure.
export function truth({ kind, vars, cond, linear }: Asked): { yes: boolean; sure: boolean; at?: string } {
  const lines = kind === "fraction" || kind === "Float64" ? (linear ? linesIn(cond) : [...Array(19).keys()].flatMap((i): [F, F, F][] => [[fr(1), fr(0), fr(i - 9, 2)], [fr(0), fr(1), fr(i - 9, 2)]])) : [];
  const go = (v: number, at: At): At | null => { if (v === vars) return holds(cond, at, kind, lines) ? at : null; for (const x of tries(kind, v, at, lines)) { const w = go(v + 1, [...at, x]); if (w) return w; } return null; };
  const w = go(0, []);
  return { yes: !!w, sure: !!w || kind === "Int" || kind === "Bool" || linear, at: w?.map((x) => (typeof x === "boolean" ? `${x}` : x.d === 1n ? `${x.n}` : `${x.n}/${x.d}`)).join(", ") };
}

// What the solver says of each condition, all read and checked as one list.
export function solverSays(conditions: string[]): string[] {
  const made = newDefinition(LIBRARY.code, baseNames({}), "asked", { kind: "function", params: [] });
  if (!made.ok) throw new Error("no definition to ask in");
  const def = made.code.defs.at(-1)!, hole = (made.code.nodes[(made.code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">).body;
  const r = T.fillValue(made.code, made.names, T.infer(made.code, baseNames(made.names)), hole, `[${conditions.map((c) => `for some(${c})`).join(", ")}]`, def);
  if (!r.ok) throw new Error(r.reason);
  const { code } = r, names = baseNames(r.names), info = infer(code, names, undefined, checkOptions), asks: string[] = [];
  const walk = (id: string): void => {
    const n = code.nodes[id];
    if (n?.kind !== "call" || !("args" in n) || !n.args) return;
    const fn = code.nodes[n.fn];
    if (fn?.kind === "ref" && fn.target === S.exists) asks.push(n.args[0]); else n.args.forEach(walk);
  };
  walk(hole);
  if (asks.length !== conditions.length) throw new Error(`${asks.length} of ${conditions.length} conditions found again`);
  return asks.map((lambda) => decided(code, { k: "closure", lambda, env: new Map() }, { info, names }));
}
