// What a search run backwards couldn't settle, each condition written as the
// program would write it (I4006): k < 2, sum(xs) = 3. relate.ts keeps one as
// a call still waiting, with its inputs and its answer, or as an equation.
//
// An unknown that is an input of the function asked about goes by its name.
// One that is another waiting call's answer is written as that call, so
// length(xs) = _4 and _4 < 3 read length(xs) < 3. Any other is a letter,
// the same letter in the answer's values.
import blocks from "../../styles/blocks.json" with { type: "json" };
import { call as ecall, num as enum_, show as eshow, simplify, v as evar } from "../../../invertible/src/expr.js";
import { ownerOfTypeParts, type Code, type Id, type NodeOf } from "../model.ts";
import { B } from "../prelude.ts";
import { typedOriginalOf } from "./prelude-ids.ts";
import type { Names, Notation } from "../presentation.ts";
import { COMPARE, CONS, FALSE, INT_OPS, MAP_V, NIL, ORDER_V, S, SET_V, stdNames, TEXT_OPS, TRUE, TUPLES } from "./std.ts";
import { ARITH } from "./std-ids.ts";
import { tupleVariant } from "./std-values.ts";
import { LVar, powers, showTerm, type Term } from "./relate.ts";

// A call waiting: of a function by its id or as a value, or a comparison.
export type Asked = { of: Id | Term; args: Term[]; out: Term } | { is: "<" | "≥" | "≠"; args: Term[] } | { made: Term };
export interface Left { asked: Asked[]; eqs: { lhs: Expr; rhs: Expr }[]; values: Term[]; letter: (n: number) => string }

type Expr = { k: string; v?: number; name?: string; f?: string; args?: Expr[] };
type Text = { t: string; prec: number };
type Data = Extract<Term, { tag: string; fields: unknown }>;
// A value in a function's scope, or how it is said.
const isText = (v: unknown): v is Text => typeof v === "object" && v !== null && "prec" in v;
type Closure = { k: "closure"; lambda: Id; env: Map<Id, unknown> };
const isData = (t: unknown): t is Data => typeof t === "object" && t !== null && "tag" in t;
const isClosure = (t: unknown): t is Closure => typeof t === "object" && t !== null && (t as { k?: string }).k === "closure";

const NOTATION = blocks.notation as unknown as Record<Id, Notation>;
const LESS = new Set<unknown>([S.less, INT_OPS.less, TEXT_OPS.less, ARITH.less]);
const ORDERS: Record<string, string> = { [ORDER_V.before]: "<", [ORDER_V.same]: "=", [ORDER_V.after]: ">" };
const NOT: Record<string, string> = { "<": "≥", "=": "≠", ">": "≤", "≤": ">", "≥": "<" };
const TURNED: Record<string, string> = { "<": ">", ">": "<", "≤": "≥", "≥": "≤", "=": "=", "≠": "≠" };
const TUPLE = new Set(TUPLES.map((_, i) => tupleVariant(i + 2)));
const ATOM = 100, COMPARED = 4;
// Too long to read on a line: the start is shown.
const ITEMS = 6, LONG = 120;

// The arithmetic that is also an equation, so the two aren't said twice.
export const SUMS: Record<string, string> = Object.fromEntries((["add", "sub", "mul", "neg"] as const).flatMap((op) => [B[op], INT_OPS[op], ARITH[op]].map((id) => [id, op])).concat([[B.div, "div"]]));
const FRACTIONS: Record<string, Id> = { "add fractions": B.add, "subtract fractions": B.sub, "multiply fractions": B.mul, "divide fractions": B.div, "negate fraction": B.neg, "fraction less than": S.less };

export function leftOver(code: Code, names: Names | undefined, { asked, eqs, values, letter }: Left): string[] {
  const nodes = code.nodes, called = (id: Id) => names?.[id] ?? stdNames[id] ?? names?.[typedOriginalOf(id)] ?? id;
  const owner = new Map<Id, Id>();
  const ownerOf = (lambda: Id): Id | undefined => { if (!owner.size) for (const d of code.defs) { const n = nodes[d]; if (n?.kind === "def" && n.body) owner.set(n.body, d); } return owner.get(lambda); };

  // The unknowns the answer shows keep their letters; the others are what
  // the calls and equations that give them say.
  const shown = new Set<number>();
  // A stack of its own: a list is as deep as it is long, and pond's fish
  // overflowed the worker's (I4024).
  for (const todo: unknown[] = [...values]; todo.length;) {
    const t = todo.pop();
    if (t instanceof LVar) shown.add(t.n);
    else if (isData(t)) for (const f of t.fields) todo.push(f);
  }
  const by = new Map<number, () => Text>(), sums = new Map<number, Expr>(), used = new Set<number>(), inside: number[] = [], looped = new Set<number>();
  const unknown = (n: number): Text => {
    const says = by.get(n);
    if (!says) return { t: letter(n), prec: ATOM };
    if (inside.includes(n)) { looped.add(n); return { t: letter(n), prec: ATOM }; }
    used.add(n);
    inside.push(n);
    try { return says(); } finally { inside.pop(); }
  };

  // A field of a record, not an operation of an interface.
  const isField = (id: Id): boolean => {
    if (nodes[id]?.kind !== "field") return false;
    const td = nodes[(nodes[ownerOfTypeParts(code).get(id) ?? ""] as NodeOf<"def"> | undefined)?.body ?? ""];
    return td?.kind === "typedef" && !td.interface;
  };
  const bracket = (x: Text, prec: number) => (x.prec > prec ? x.t : `(${x.t})`);
  const list = (t: Term): string => {
    const xs: string[] = [];
    let d: unknown = t, more = "";
    for (; isData(d) && d.tag === CONS; d = d.fields[1]) if (xs.length < ITEMS) xs.push(term(d.fields[0] as Term).t); else more = "…";
    if (!isData(d)) more = `…${more ? "" : term(d as Term).t}`;
    return `[${[...xs, ...(more ? [more] : [])].join(", ")}]`;
  };
  const term = (t: Term): Text => {
    if (t instanceof LVar) return unknown(t.n);
    if (isClosure(t)) return written(t);
    if (typeof t === "object" && t !== null && (t as { k?: string }).k === "prim") return { t: called((t as unknown as { id: Id }).id), prec: ATOM };
    if (!isData(t)) { const s = showTerm(t); return { t: s === "<function>" ? "…" : s, prec: s.startsWith("-") ? 9 : ATOM }; }
    if (t.tag === CONS || t.tag === NIL) return { t: list(t), prec: ATOM };
    if (t.tag === SET_V || t.tag === MAP_V) return { t: `as ${t.tag === SET_V ? "set" : "map"}(${term(t.fields[0] as Term).t})`, prec: ATOM };
    const plain = showTerm(t, names as Record<string, string>);
    // A fraction, or a case with nothing in it.
    if (!t.fields.length || /^-?\d/.test(plain)) return { t: plain, prec: plain.includes("/") ? 7 : ATOM };
    return { t: `${TUPLE.has(t.tag) ? "" : called(t.tag)}(${t.fields.map((f) => term(f as Term).t).join(", ")})`, prec: ATOM };
  };

  // A function by its name, or as it is written where that is short: calls
  // of what it's given and what is around it. Else …
  const written = (c: Closure): Text => {
    const def = ownerOf(c.lambda), l = nodes[c.lambda] as NodeOf<"lambda">;
    if (def) return { t: called(def), prec: ATOM };
    const body = inner(l.body, c.env);
    if (!body) return { t: "…", prec: ATOM };
    return l.params.length ? { t: `(${l.params.map(called).join(", ")}) => ${body.t}`, prec: 0 } : body;
  };
  const inner = (id: Id, env: Map<Id, unknown>): Text | null => {
    const n = nodes[id];
    if (n.kind === "lit") return { t: typeof n.value === "string" ? JSON.stringify(n.value) : String(n.value), prec: ATOM };
    if (n.kind === "ref") { const v = env.get(n.target); return isText(v) ? v : v !== undefined ? term(v as Term) : { t: n.target === NIL ? "[]" : called(n.target), prec: ATOM }; }
    if (n.kind === "match" && n.arms.length === 1 && !n.otherwise) {
      // A record taken apart: each part is its field.
      const arm = nodes[n.arms[0]] as NodeOf<"arm">, x = inner(n.scrutinee, env), fields = (nodes[arm.variant] as NodeOf<"variant">).fields;
      return x && inner(arm.body, new Map([...env, ...arm.binds.map((b, i): [Id, Text] => [b, { t: `${bracket(x, 10)}.${called(fields[i])}`, prec: ATOM }])]));
    }
    if (n.kind === "lambda") return written({ k: "closure", lambda: id, env });
    if (n.kind !== "call" || !n.args) return null;
    const f = nodes[n.fn], args = n.args.map((a) => inner(a, env));
    if (f.kind !== "ref" || args.some((a) => !a)) return null;
    const v = env.get(f.target);
    return isText(v) || (v !== undefined && !isClosure(v)) ? null : call(v !== undefined ? v as Term : f.target, args as Text[]);
  };

  // f(a, b), with the operators the program is written with.
  const call = (of: Id | Term, args: Text[]): Text => {
    if (isClosure(of) && !ownerOf(of.lambda)) {
      const l = nodes[of.lambda] as NodeOf<"lambda">, body = inner(l.body, new Map([...of.env, ...l.params.map((p, i): [Id, Text] => [p, args[i]])]));
      if (body) return body;
    }
    const id = typeof of === "string" ? of : isClosure(of) ? ownerOf(of.lambda) ?? "" : (of as { k?: string; id?: Id }).k === "prim" ? (of as unknown as { id: Id }).id : "";
    if (id === S.listOf) return { t: `[${args.map((a) => a.t).join(", ")}]`, prec: ATOM };
    const nota = NOTATION[FRACTIONS[id && called(id)] ?? id] ?? NOTATION[typedOriginalOf(id)];
    if (nota?.fixity === "infix" && args.length === 2) return { t: `${bracket(args[0], (nota.prec ?? 5) - (nota.assoc === "right" ? 0 : 1))} ${nota.glyph} ${bracket(args[1], nota.prec ?? 5)}`, prec: nota.prec ?? 5 };
    if (nota?.fixity === "prefix" && args.length === 1) return { t: `${nota.glyph}${bracket(args[0], nota.prec ?? 9)}`, prec: nota.prec ?? 9 };
    if (isField(id) && args.length === 1) return { t: `${bracket(args[0], 10)}.${called(id)}`, prec: ATOM };
    if (id === S.first && args.length === 2) return { t: `first(${args[0].t}, else ${args[1].t})`, prec: ATOM };
    const f = id ? called(id) : term(of as Term).t;
    return { t: `${/ => /.test(f) ? `(${f})` : f}(${args.map((a) => a.t).join(", ")})`, prec: ATOM };
  };

  // An equation's side, its unknowns put in as they are said.
  const side = (e: Expr): Text => {
    const spread = (x: Expr): Expr => {
      if (x.k === "call") return { ...x, args: x.args!.map(spread) };
      const n = x.k === "var" ? +x.name!.slice(1) : -1, is = sums.get(n);
      if (!is || inside.includes(n)) return x;
      used.add(n);
      inside.push(n);
      try { return spread(is); } finally { inside.pop(); }
    };
    e = simplify(spread(e)) as Expr;
    if (e.k === "var") return unknown(+e.name!.slice(1));
    const texts: string[] = [];
    const put = (x: Expr): Expr => {
      if (x.k === "call") return { ...x, args: x.args!.map(put) };
      if (x.k !== "var") return x;
      texts.push(bracket(unknown(+x.name!.slice(1)), 7));
      return evar(`«${texts.length - 1}»`) as Expr;
    };
    const t = powers(eshow(put(e)).replace(/(\d)«/g, "$1 · «"));
    return { t: t.replace(/«(\d+)»/g, (_, i) => texts[+i]), prec: e.k === "num" ? ATOM : e.f === "add" || e.f === "sub" ? 6 : e.f === "mul" || e.f === "div" ? 7 : 8 };
  };

  // A number goes last, and else the smaller first: k < 2, x > 3, a < b.
  const compared = (a: Term, op: string, b: Term): Text => {
    const [l, r] = [a, b].map((t) => bracket(term(t), COMPARED)), number = (t: string) => /^-?\d[\d.]*(e[-+]?\d+)?$/.test(t);
    if (number(l) && number(r)) return { t: "", prec: COMPARED }; // It holds, or this were no answer.
    const turn = number(l) ? !number(r) : !number(r) && (op === ">" || op === "≥");
    return { t: turn ? `${r} ${TURNED[op]} ${l}` : `${l} ${op} ${r}`, prec: COMPARED };
  };
  // One that is known to hold or not says so without its answer.
  const settled = (a: Asked): string | null => {
    if ("is" in a) return compared(a.args[0], a.is, a.args[1]).t;
    if ("made" in a) { const d = a.made as Data; return `${term(d).t} exists`; }
    if (!isData(a.out)) return null;
    const id = typeof a.of === "string" ? a.of : (a.of as unknown as { id?: Id }).id ?? (isClosure(a.of) ? ownerOf(a.of.lambda) : undefined);
    if (id === COMPARE && ORDERS[a.out.tag]) return compared(a.args[0], ORDERS[a.out.tag], a.args[1]).t;
    if (a.out.tag !== TRUE && a.out.tag !== FALSE) return null;
    const glyph = id && (LESS.has(id) ? "<" : (NOTATION[id] ?? NOTATION[typedOriginalOf(id)])?.glyph ?? (FRACTIONS[called(id)] === S.less ? "<" : ""));
    if (glyph && NOT[glyph]) return compared(a.args[0], a.out.tag === TRUE ? glyph : NOT[glyph], a.args[1]).t;
    return a.out.tag === TRUE ? call(a.of, a.args.map(term)).t : null;
  };

  const said: (() => string)[] = [], gives: { n: number; say: () => string }[] = [];
  const same = (a: Text, b: Text) => (a.t === b.t ? "" : /^-?\d[\d.]*(e[-+]?\d+)?$/.test(a.t) ? `${b.t} = ${a.t}` : `${a.t} = ${b.t}`);
  const equation = ({ lhs, rhs }: { lhs: Expr; rhs: Expr }) => {
    for (const [x, e] of [[lhs, rhs], [rhs, lhs]] as const) {
      const n = x.k === "var" ? +x.name!.slice(1) : -1;
      if (n < 0 || shown.has(n) || by.has(n)) continue;
      by.set(n, () => side(e));
      sums.set(n, e);
      gives.push({ n, say: () => same({ t: letter(n), prec: ATOM }, side(e)) });
      return;
    }
    said.push(() => same(side(lhs), side(rhs)));
  };
  const asExpr = (t: Term): Expr | null => (t instanceof LVar ? evar(`?${t.n}`) as Expr : typeof t === "number" || (typeof t === "bigint" && t > -(2n ** 53n) && t < 2n ** 53n) ? enum_(Number(t)) as Expr : null);
  eqs.forEach(equation);
  for (const a of asked) {
    // Said once: an equation of these is there where the solver keeps one.
    const op = "of" in a ? SUMS[typeof a.of === "string" ? a.of : (a.of as unknown as { id?: Id }).id ?? ""] : undefined;
    const es = op && "of" in a ? [a.out, ...a.args].map(asExpr) : [null];
    if (es.every((e) => e)) { equation({ lhs: es[0]!, rhs: ecall(op!, ...es.slice(1)) as Expr }); continue; }
    if ("of" in a && a.out instanceof LVar && !shown.has(a.out.n) && !by.has(a.out.n)) {
      const n = a.out.n;
      by.set(n, () => call(a.of, a.args.map(term)));
      gives.push({ n, say: () => same(call(a.of, a.args.map(term)), { t: letter(n), prec: ATOM }) });
    } else said.push(() => settled(a) ?? same(call((a as { of: Id | Term }).of, (a as { args: Term[] }).args.map(term)), term((a as { out: Term }).out)));
  }
  const out = said.map((say) => say());
  // What gives an unknown nothing else speaks of, the last made first: it is
  // the outermost.
  for (const { n, say } of gives.reverse()) if (!used.has(n) || looped.has(n)) { used.add(n); inside.push(n); out.push(say()); inside.pop(); }
  return [...new Set(out.filter((t) => t))].map((t) => (t.length > LONG ? `${t.slice(0, LONG)}…` : t));
}

// A letter for each unknown, in the order asked for, none an input's name.
export function letters(ports: Map<number, string>, inputs: string[]): (n: number) => string {
  const taken = new Set(inputs), made = new Map(ports);
  let next = 0;
  return (n) => {
    while (!made.has(n)) { const l = `${String.fromCharCode(97 + (next % 26))}${next < 26 ? "" : Math.floor(next / 26)}`; next++; if (!taken.has(l)) made.set(n, l); }
    return made.get(n)!;
  };
}
