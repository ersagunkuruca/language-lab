// Running any function backwards.
//
// Every node is a relation between its inputs and its value. Running a
// function forward is the case where the inputs are known and the value
// isn't; running it backwards is the case where the value is known and some
// inputs aren't. This interpreter does both, and anything in between, with
// one rule per node kind:
//
//   data         unification. A constructor run backwards takes its value
//                apart, so `cons(h, t) = [1, 2]` binds h and t.
//   arithmetic   collected as equations and handed to the relation solver
//                (../../invertible) as soon as one can be solved: an equation
//                with one unknown is undone, a linear block is eliminated,
//                a nonlinear one is torn and scanned. Its branches (both
//                square roots, every 2πk) become choices here.
//   text         `join text` with a known result enumerates the ways to
//                split it; `show` with a known result reads the number back.
//   match / if   a choice over the arms: the arm's body is run backwards,
//                and the value examined is rebuilt from the arm's case.
//   fold         unfold: pick a case, run its body backwards to find the
//                parts and the folded values of the recursive parts, then
//                unfold those. It can go on forever, so it may Diverge.
//   comparisons  `less`, and `equal` when false, wait until both sides are
//                known, then check (they can't produce a number, only
//                reject one). `equal` when true is unification, which
//                is what a wire in a network was.
//   for some     a fresh unknown, and the function's body run backwards
//                from true.
//   calls        a call to a known function runs that function's body.
//
// The order the goals of a body run in isn't decided here: modes.ts plans
// it for each function in each mode before the search starts (MODES.md),
// and the interpreter follows the plan (see "The schedule" below).
//
// Some things only run forward: floor and mod (many inputs, one output),
// first/all/count (they look at every answer of an action at once),
// derivative, `with fuel`, and calling a function. Each waits until what it
// needs is known, then runs; an answer that leaves one waiting isn't pinned
// down, so it isn't an answer. What can't run backwards at all, and why, is
// listed in BACKWARDS.md; the checker refuses those (solving for a
// function, printing), and the few left throw NotInvertible.
//
// The search is miniKanren's: a lazy stream of states with fair
// interleaving, so an infinite branch (unfolding a list forever) can't
// starve a finite one. miniKanren is by Daniel P. Friedman, William E. Byrd
// and Oleg Kiselyov (The Reasoned Schemer, MIT Press, 2005;
// http://minikanren.org). The stream shape below (empty, an answer and the
// rest, or a suspension) and unit/mplus/bind follow Jason Hemann and
// Daniel P. Friedman's microKanren ("μKanren: A Minimal Functional Core for
// Relational Programming", Scheme Workshop 2013,
// http://webyrd.net/scheme-2013/papers/HemannMuKanren2013.pdf). Answers come in the order the arms and branches are
// written, canonical branch first, but fairness may interleave them.

import { plan, relation, stream } from "../../../invertible/src/relation.js";
import { call as ecall, evaluate as evaluateSolverExpr, num as enum_, show as eshow, simplify, v as evar } from "../../../invertible/src/expr.js";
import type { Code, Id, NodeOf, Use } from "../model.ts";
import type { Names } from "../presentation.ts";
import { children, dependencies, nodeIds, nodesOver, ownerOfTypeParts, subtree, useTarget, type Call, isCall, bindsOf } from "../model.ts";
import { derivativeLambda, gradientLambda, recordVariant } from "./derive.ts";
import { fieldShapes, look, type TypeEnv } from "./nested.ts";
import { B, impl } from "../prelude.ts";
import { bool, close, DEF_VALUE, fromList, makeRunner, resolvedAlready, resolvedFor, resolvedKnown, META, equal as valueEqual, showValue, caseName, compareValues, variantOrder, ORDER_VALUES, type Data, type Shared, type Value } from "./run.ts";
import { NUMERIC, relationFor } from "./equations.ts";
import { analyzer, type Choice, type Exec, type Fn, type Mode, type Plan } from "./modes.ts";
import { seededGenerator } from "./random.ts";
import { decimal, needsResolving, preludeDef, resolveArithmetic } from "./arith.ts";
import { LIBRARY } from "./library.ts";
import { ownEffects } from "./pure-branches.ts";
import { reachedFrom } from "./reached.ts";
import { FLOAT32_VARIANT, fractionCase } from "./prelude-ids.ts";
import { implementationOf, infer } from "./infer.ts";
import { ABORT, ABORT_OP, ALGEBRAIC_OPS, ALGEBRAIC_V, ARITH, ARITH_FIELD, ARRAY_OPS, BYTES_V, DATE_V, INSTANT_V, MAP_V, OUTCOME_V, PAIR_V, SET_V, TIME_OF_DAY_V, TUPLES } from "./std.ts";
import { sortedBy, type ArrayValue } from "./array-view.ts";
import { leftOver, letters, type Asked } from "./left-over.ts";
import { nearestPoint } from "./nearest.ts";
import { ofAlg, toAlg, tupleVariant } from "./std-values.ts";
import * as Alg from "./algebraic.ts";
import { realRoots, type Algebraic } from "./algebraic.ts";
import { lowest, type Q as Frac } from "./poly.ts";
import { CELL_OPS, COMPARE, CONS, FALSE, FRAME_OPS, INT_OPS, IO, LIST, NIL, NONE, RANDOM_OP, S, SET, SHOW_ANY, CASE_NAME, SIGS, SOME, stdNames, TEXT_OPS, TRUE, VERDICT_V } from "./std.ts";
import { STD_IMPL, STD_MANY } from "./std-impl.ts";
import { add as intAdd, divides, intLit, isInt, show as intShow, lowestTerms, mul as intMul, neg as intNeg, norm, ratioParts, squareRoots, sub as intSub, type Int } from "./int.ts";
import { fieldIndex, fieldPath, setPath } from "./records.ts";
import { CHOICE, DIVERGE, INT, NUMBER, type Type } from "./types.ts";
import { around, aroundFraction, resultBounds, within, type Fractions, type Iv } from "./bounds.ts";
import { Subst } from "./types.ts";
import { fitsType } from "./values.ts";
import { Aborted, noAnswer, overflowed } from "./run-values.ts";
import { filled } from "./ports.ts";


// The characters uppercase or lowercase at a locale makes each text of
// (I445), the ones it changes: read once per locale by running the
// function over the code points of the first two planes, where every
// cased letter is, alone and after a letter (Σ lowercase is ς there).
const casedTables = new Map<string, Map<string, string[]>>();
function casedFrom(op: string, locale: Value, forward: (t: string, l: Value) => string): Map<string, string[]> {
  const key = op + " " + JSON.stringify(locale);
  const was = casedTables.get(key);
  if (was) return was;
  const made = new Map<string, string[]>(), lead = forward("A", locale);
  for (let c = 0; c < 0x20000; c++) {
    if (c >= 0xd800 && c < 0xe000) continue;
    const x = String.fromCodePoint(c), y = forward(x, locale);
    if (y !== x) made.set(y, [...(made.get(y) ?? []), x]);
    const after = forward("A" + x, locale);
    const z = after.startsWith(lead) ? after.slice(lead.length) : x;
    if (z !== x && z !== y) made.set(z, [...(made.get(z) ?? []), x]);
  }
  casedTables.set(key, made);
  return made;
}

export class NotInvertible extends Error {}
// A function whose code isn't known: a caller made it while running.
export class OutsideFunction extends NotInvertible {}

// ---------------------------------------------------------------- terms

export class LVar {
  n: number;
  constructor(n: number) { this.n = n; }
}
type Env = Map<Id, unknown>;
// `gradient`: this is gradient(the closure), whose lambda is written once
// it's applied to a point and so known to be over that point's record.
interface Closure { k: "closure"; lambda: Id; env: Env; orig?: unknown; gradient?: true }
// A builtin, a constructor (a variant with fields) or a projection (a field).
interface Prim { k: "prim"; id: Id; orig?: unknown }
// A function the program didn't make (crew's idle workers hold what each was
// doing). It is carried as it is, equal only to itself: only calling it stops
// the search, since there is no code to run backwards (I2063).
interface Outside { k: "outside"; orig: unknown }
interface DataT { tag: Id; fields: Term[] }
export type Term = number | bigint | string | DataT | Closure | Prim | Outside | LVar;

const isData = (t: unknown): t is DataT => typeof t === "object" && t !== null && "tag" in t;
const dataT = (tag: Id, fields: Term[] = []): DataT => ({ tag, fields });
const boolT = (b: boolean) => dataT(b ? TRUE : FALSE);

// Values coming in from the forward evaluator. Its functions carry the node
// they came from (META), which is what lets a function passed in be run
// backwards: functions are not black boxes.
// With a stack of its own: a JS call per item overflowed on a list of a
// few thousand (pond's seeded over, moths' filed, I357).
export function fromValue(x: unknown): Term {
  if (!isData(x)) return fromLeaf(x);
  const root = dataT(x.tag);
  const todo: [Data, DataT][] = [[x as Data, root]];
  for (let job = todo.pop(); job; job = todo.pop()) {
    const [v, t] = job;
    for (const f of v.fields) {
      if (!isData(f)) { t.fields.push(fromLeaf(f)); continue; }
      const c = dataT(f.tag);
      t.fields.push(c);
      todo.push([f as Data, c]);
    }
  }
  return root;
}
function fromLeaf(x: unknown): Term {
  if (typeof x === "function") {
    const m = (x as unknown as Record<symbol, { lambda?: Id; env?: Env; prim?: Id }>)[META];
    if (m?.lambda) return { k: "closure", lambda: m.lambda, env: m.env!, orig: x };
    if (m?.prim) return { k: "prim", id: m.prim, orig: x };
    return { k: "outside", orig: x };
  }
  if (typeof x === "number" && x - x !== 0) overflows = true;
  return x as Term;
}
// Whether a value holds such a function anywhere: what a caller was doing
// when it stopped, say (crew's idle workers).
export function holdsOutside(v: unknown): boolean {
  const seen = new Set<unknown>(), todo = [v];
  while (todo.length) {
    const x = todo.pop();
    if (typeof x === "function") {
      const m = (x as unknown as Record<symbol, { lambda?: Id; prim?: Id } | undefined>)[META];
      if (!m?.lambda && !m?.prim) return true;
    } else if (typeof x === "object" && x !== null && !seen.has(x)) {
      seen.add(x);
      if (isData(x)) for (const f of x.fields) todo.push(f);
    }
  }
  return false;
}
// Whether any search has carried a Float64 too big to hold (SPEC 3.3): it
// stops only where it is used, and is looked for only from then on (I2062).
let overflows = false;
const tooBig = (x: unknown) => typeof x === "number" && x - x !== 0;

// ---------------------------------------------------------------- states

// Equations for the solver use variables named "?n" for logic variable n.
// at: an Algebraic constant, exactly (v is near it).
interface Expr { k: "num" | "var" | "call"; v?: number; name?: string; f?: string; args?: Expr[]; at?: Algebraic }
// whole: an Int operation's, so its unknowns take only whole answers.
// ratio: a fraction operation's (exact too): its answers are the roots
// that are fractions (L299j).
// exact: an Algebraic operation's, solved exactly (exactRoots), never by
// the numeric solver.
// open: the solver couldn't tell whether it has an answer (I2054), so it
// waits, said with what is left over, until its unknowns are known.
interface Eq { lhs: Expr; rhs: Expr; whole?: boolean; exact?: boolean; ratio?: boolean; open?: boolean }
// `asked`: the call or comparison it is, to say it as (left-over.ts).
type Wait = { asked?: Asked } & (
  | { k: "concat"; a: Term; b: Term; c: Term }
  | { k: "show"; n: Term; s: Term; as: (x: number) => string }
  | { k: "test"; args: Term[]; f: (...xs: Value[]) => boolean; text: string }
  | { k: "compute"; args: Term[]; out: Term; f: (...xs: Value[]) => Value; text: string }
  | { k: "range"; n: Term; out: Term }
  // Runs `then` once `ready` says enough is known. `on`, when given, is
  // what `ready` reads, so the wait can sleep until one of them changes.
  // `less`, on a wait for a < b with `on` its two sides, is its answer.
  // `cut`, on a wait for a list of texts that join to a text in more ways
  // than one: the list, the text and what stands between (cutsTried).
  | { k: "later"; ready: (s: State) => boolean; then: Goal; text: string; on?: Term[]; less?: Term; cut?: { parts: Term; text: string; by: string } });

// `spend` is the search's step budget, carried in the state so the
// equation solver, which runs outside the interpreter, spends from it too.
// `work`: what settle spends from (budgeted, below), which a `with fuel`
// inside doesn't replace, as the program's fuel counts its own steps.
// bounds: what Int comparisons with one side unknown said of it (L404),
// so an unknown left between two of them is tried at the end.
// counts: the unknown counts of ranges and copies left waiting with
// neither their count nor their list there (L395), tried in turn at the
// end where nothing else pinned them.
// A call of a function that does nothing but give its answer, made where
// an input was still unknown (I418): another call of it on the same inputs
// gives the same answer, so as float64(x) + as float64(x) = 6.0 is one
// unknown twice, as x + x is.
interface Made { fn: Id; args: Term[]; out: Term; next?: Made }
// began: how often searches had gone two ways when this one began.
interface State { began?: number; sub: Sub; eqs: Eq[]; waits: Wait[]; next: number; spend?: () => boolean; work?: () => boolean; asleep?: Asleep; read?: Reading; bounds?: Bound[]; counts?: LVar[]; made?: Made; spans?: Span[]; floats?: Marked; flops?: Flop; guessed?: Marked }
// floats: the Float64s that are an Int's (as float64(n), both unknown),
// which take only whole answers, exactly (I2054). flops: the Float64
// operations run with an unknown in them, as they were. guessed: the
// Float64s the solver worked out, each rounded, by undoing operations.
interface Marked { v: LVar; next?: Marked }
interface Flop { op: string; args: Term[]; out: Term; next?: Flop }
// A fraction unknown said to lie between two fractions (Ersagun's card,
// 2026-12-07): floor(as fraction(x) / 3) = 2 is every x from 6 to 8. The
// fraction operations carry it to an unknown input, and an Int inside a
// fraction is tried at each whole number in it.
interface Span { v: LVar; lo: [bigint, bigint]; hi: [bigint, bigint]; loIn: boolean; hiIn: boolean }
type QB = [bigint, bigint];
type SpanQ = Omit<Span, "v">;
const bFix = ([a, b]: QB): QB => (b < 0n ? [-a, -b] : [a, b]);
const bNeg = ([a, b]: QB): QB => [-a, b];
const bAdd = ([a, b]: QB, [c, d]: QB): QB => [a * d + c * b, b * d];
const bMul = ([a, b]: QB, [c, d]: QB): QB => bFix([a * c, b * d]);
const bLess = (x: QB, y: QB): boolean => { const [a, b] = bFix(x), [c, d] = bFix(y); return a * d < c * b; };
const spanNeg = (o: SpanQ): SpanQ => ({ lo: bNeg(o.hi), hi: bNeg(o.lo), loIn: o.hiIn, hiIn: o.loIn });
const spanAdd = (o: SpanQ, b: QB): SpanQ => ({ ...o, lo: bAdd(o.lo, b), hi: bAdd(o.hi, b) });
const spanMul = (o: SpanQ, b: QB): SpanQ => (bLess(b, [0n, 1n]) ? spanNeg({ ...o, lo: bMul(o.lo, bNeg(b)), hi: bMul(o.hi, bNeg(b)) }) : { ...o, lo: bMul(o.lo, b), hi: bMul(o.hi, b) });
const spanHas = (o: SpanQ, x: QB): boolean => (bLess(o.lo, x) || (o.loIn && !bLess(x, o.lo))) && (bLess(x, o.hi) || (o.hiIn && !bLess(o.hi, x)));
// The whole numbers in a span, the nearest its low end first; none past
// a few thousand (an Int over too wide a span is left to the whole one).
function spanWholes(o: SpanQ): bigint[] | undefined {
  const [a, b] = bFix(o.lo), [c, d] = bFix(o.hi);
  const down = (x: bigint, y: bigint) => (x >= 0n ? x / y : -((-x + y - 1n) / y));
  let lo = -down(-a, b), hi = down(c, d);
  if (lo * b === a && !o.loIn) lo += 1n;
  if (hi * d === c && !o.hiIn) hi -= 1n;
  if (hi < lo) return [];
  if (hi - lo > 4096n) return undefined;
  const out: bigint[] = [];
  for (let k = lo; k <= hi; k++) out.push(k);
  return out;
}
interface Bound { v: LVar; lo?: bigint; hi?: bigint; any?: boolean }

// How far a backward read of a text got (BACKLOG L70c, GRAMMARS-2026-11-02
// step 3): running a function backwards from a known text, each piece the
// search cuts the text into is placed at the character it starts at, and
// the furthest character a piece was read to, or a literal was looked for
// at, is kept with what was looked for there. When no reading is found,
// that is where the text stopped making sense. This is a packrat or PEG
// parser's furthest failure (Ford, "Packrat Parsing", 2002; the error
// position of Parsec and of Menhir's error messages): the deepest point
// any try reached, with the terminals expected there. One reading is
// shared by every branch of the search (it is a fact about all of them),
// so the State only carries a reference to it.
export interface Reading { text: string; at: number; expected: Set<string>; found: Map<string, number> }
const placeOf = (r: Reading, piece: string): number | undefined => (piece === r.text ? 0 : r.found.get(piece));
// A piece is kept at the furthest place it was cut at (the empty piece
// too, where a cut left nothing): a guess when one text is in two places,
// biased to the furthest, as the furthest failure is what's wanted.
const place = (r: Reading, piece: string, at: number) => { if (piece !== r.text && !((r.found.get(piece) ?? -1) >= at)) r.found.set(piece, at); };
const reached = (r: Reading, at: number) => { if (at > r.at) { r.at = at; r.expected.clear(); } };
const expect = (r: Reading, at: number, what: string) => {
  if (at > r.at) { r.at = at; r.expected = new Set([what]); } else if (at === r.at) r.expected.add(what);
};
// The words for where a reading stopped: what was read, and what was
// looked for next.
export function stuckReading(r: Reading): string {
  const before = r.text.slice(0, r.at), after = r.text.slice(r.at);
  const where = r.at === 0 ? "at its start" : `after ${JSON.stringify(before)}`;
  const next = after === "" ? " (the end)" : `, before ${JSON.stringify(after.length > 12 ? `${after.slice(0, 12)}…` : after)}`;
  const wanted = r.expected.size ? `: expected ${[...r.expected].join(" or ")}` : "";
  return `the text can't be read back: it stops ${where}${next}${wanted}`;
}

// Equations and waits that nothing new is known about sleep, each under
// the unknowns it reads, and wake when one of them gets a value (in
// bindVar). Without this, every step re-read every one of them: a search
// that leaves one waiting equation and one waiting check per level (n = n₁
// + 1 and n₁ ≠ 0, … in fibFast(n) = 8 past its first answer) got slower
// with every level, about a minute for 2,000 steps (BACKLOG L83). An item
// sleeps under all its unknowns, so ids say which ones are still asleep.
// This is Prolog's coroutining (freeze/2, when/2: a goal suspended on
// variables wakes when one is bound; Holzbaur's attributed variables,
// PLILP 1992), here for the solver's equations and the waits below.
type Sleeper = { eq: Eq } | { wait: Wait };
// The ids asleep under one unknown, newest first, shared between states: a
// put adds a cell in front instead of copying the list. Copying it made
// each put cost as much as everything already asleep there, so thousands of
// part-by-part constraints on the same few unknowns (a 16-part Clifford
// product run backwards, BACKLOG I95) took all the memory before the
// search spent its next step.
type Ids = { id: number; next: Ids | null };
interface Asleep { items: Sub<Sleeper>; watch: Sub<Ids>; eqs: number; waits: number }
let sleeperIds = 0;

// The substitution: logic variable number to term. Persistent, as a 32-way
// trie on the number, so binding a variable copies one short path instead
// of the whole map. (Copying the map was what made reading text back
// cubic.) Variables are numbered densely from 0, so the trie stays shallow.
type Trie = unknown[];
class Sub<T = Term> {
  root: Trie;
  depth: number;
  constructor(root: Trie = [], depth = 0) { this.root = root; this.depth = depth; }
  get(n: number): T | undefined {
    if (n >= 2 ** (5 * (this.depth + 1))) return undefined;
    let node: Trie | undefined = this.root;
    for (let d = this.depth; d > 0; d--) {
      node = node[(n >>> (5 * d)) & 31] as Trie | undefined;
      if (!node) return undefined;
    }
    return node[n & 31] as T | undefined;
  }
  has(n: number) { return this.get(n) !== undefined; }
  // The variables bound, in order.
  *keys(): Generator<number> {
    function* go(node: Trie, d: number, base: number): Generator<number> {
      for (let i = 0; i < node.length; i++) {
        if (node[i] === undefined) continue;
        if (d === 0) yield base + i;
        else yield* go(node[i] as Trie, d - 1, (base + i) * 32);
      }
    }
    yield* go(this.root, this.depth, 0);
  }
  set(n: number, t: T | undefined): Sub<T> {
    let root = this.root, depth = this.depth;
    while (n >= 2 ** (5 * (depth + 1))) { root = [root]; depth++; }
    const put = (node: Trie | undefined, d: number): Trie => {
      const copy = node ? node.slice() : [];
      const i = (n >>> (5 * d)) & 31;
      copy[i] = d === 0 ? t : put(copy[i] as Trie | undefined, d - 1);
      return copy;
    };
    return new Sub<T>(put(root, depth), depth);
  }
}

const walk = (t: Term, s: State): Term => {
  while (t instanceof LVar) {
    const b = s.sub.get(t.n);
    if (b === undefined) return t;
    t = b;
  }
  return t;
};
// A list's items once its shape is known, whatever is known of them; null
// while its end isn't, or where it is no list.
const spine = (t: Term, s: State): Term[] | null => {
  const xs: Term[] = [];
  for (let d = walk(t, s); isData(d); d = walk(d.fields[1], s)) {
    if (d.tag === NIL) return xs;
    if (d.tag !== CONS) return null;
    xs.push(d.fields[0]);
  }
  return null;
};
// The same for a list of tuples of two, each a tuple by now.
const pairsOf = (t: Term, s: State): DataT[] | null => {
  const ps = spine(t, s)?.map((p) => walk(p, s));
  return ps?.every((p): p is DataT => isData(p) && p.tag === PAIR_V) ? ps : null;
};

// Whether two terms are the same: the same unknown, or the same value.
function same(a: Term, b: Term, s: State): boolean {
  a = walk(a, s); b = walk(b, s);
  if (a instanceof LVar || b instanceof LVar) return a instanceof LVar && b instanceof LVar && a.n === b.n;
  if (isData(a) || isData(b)) return isData(a) && isData(b) && a.tag === b.tag && a.fields.length === b.fields.length && a.fields.every((x, i) => same(x, b.fields[i], s));
  return (typeof a === "number" || typeof a === "bigint" || typeof a === "string" || typeof a === "boolean") && a === b;
}
const holdsUnknown = (t: Term, s: State): boolean => { t = walk(t, s); return t instanceof LVar || (isData(t) && t.fields.some((x) => holdsUnknown(x, s))); };

// Fully resolved, with any logic variables still unbound left in place.
// With a stack of its own, not JavaScript's: a list of 100,000 items is
// that deep (L18).
function deep(t: Term, s: State): Term {
  t = walk(t, s);
  if (!isData(t)) return t;
  const root: DataT = dataT(t.tag, t.fields.slice());
  const todo: DataT[] = [root];
  while (todo.length) {
    const d = todo.pop()!;
    for (let i = 0; i < d.fields.length; i++) {
      const f = walk(d.fields[i], s);
      if (isData(f)) { const c = dataT(f.tag, f.fields.slice()); d.fields[i] = c; todo.push(c); }
      else d.fields[i] = f;
    }
  }
  return root;
}
// Whether t holds an unknown, or the one given.
const hasVars = (t: Term, v?: LVar): boolean => {
  const todo = [t];
  while (todo.length) {
    const x = todo.pop()!;
    if (x instanceof LVar && (!v || x.n === v.n)) return true;
    if (isData(x)) todo.push(...x.fields);
  }
  return false;
};
const ground = (t: Term, s: State): Term | undefined => { const d = deep(t, s); return hasVars(d) ? undefined : d; };


// An array made around items not all known yet (L392): held as its list
// until they are, when it is the array (groundValue). As a whole value it
// waited for every item, and what read its items listed nothing.
const ARRAY_HELD = "array of (held)";
const isHeld = (t: Term): t is DataT => isData(t) && t.tag === ARRAY_HELD;
function unify(a: Term, b: Term, s: State): State | null {
  const [from, to] = [a, b];
  a = walk(a, s);
  b = walk(b, s);
  if (a === b) return s;
  // A held array is the array of its items.
  // (An array is a value of its own or data of its own tag, never with
  // unknowns in it.)
  if (isHeld(a) !== isHeld(b) && !(a instanceof LVar) && !(b instanceof LVar)) {
    const [held, other] = isHeld(a) ? [a as DataT, b] : [b as DataT, a];
    const v = toValue(other);
    return v === undefined ? null : unify(held.fields[0], fromValue(STD_IMPL[ARRAY_OPS.items](v)), s);
  }
  // Two unknowns: the newer one to the older (I200b), so a fresh unknown
  // points at the one it meets and no chain of them grows a level at a
  // time (mandelbrot's `line` backwards walked chains 182 long).
  if (a instanceof LVar && b instanceof LVar && a.n < b.n) return bindVar(s, b, a);
  // A number the solver worked out is pointed at, not copied: a Float32 it
  // is meant for may put it right (I2058).
  const shared = (t: Term, v: Term): Term => (s.guessed && typeof v === "number" && rootOf(t, s)) || v;
  if (a instanceof LVar) return bindVar(s, a, shared(to, b));
  if (b instanceof LVar) return bindVar(s, b, shared(from, a));
  // Near (run.ts close): the solver checks an answer it computed in floats,
  // so √2 squared is 2 here, though `equal` is exact (L197). An Int is a JS
  // number below 2^48 and a BigInt beyond (int.ts), so two whole numbers
  // there are compared exactly: Ints stay exact, and floats that size aren't
  // a whole number out by rounding.
  if (typeof a === "number" && typeof b === "number") return a === b || (close(a, b) && !(isInt(a) && isInt(b))) ? s : null;
  if (typeof a !== "object" || typeof b !== "object") return null;
  if (isData(a) && isData(b)) {
    if (a.tag !== b.tag || a.fields.length !== b.fields.length) return null;
    let st: State | null = s;
    for (let i = 0; st && i < a.fields.length; i++) st = unify(a.fields[i], b.fields[i], st);
    return st;
  }
  // Functions are equal only when they are the same function.
  if ("k" in a && "k" in b && a.k === b.k) {
    if (a.k === "prim") return a.id === (b as Prim).id ? s : null;
    if (a.k === "outside") return a.orig === (b as Outside).orig ? s : null;
    return a.lambda === (b as Closure).lambda && a.env === (b as Closure).env ? s : null;
  }
  return null;
}

function bindVar(s: State, v: LVar, t: Term): State {
  return rouse({ ...s, sub: s.sub.set(v.n, t) }, v.n);
}
// What sleeps on the unknown n wakes: it was found, or learned about.
function rouse(s: State, n: number): State {
  const sub = s.sub, v = { n };
  const z = s.asleep, newest = z?.watch.get(v.n);
  if (!z || !newest) return s;
  // Oldest first, the order they went to sleep in.
  const ids: number[] = [];
  for (let c: Ids | null = newest; c; c = c.next) ids.push(c.id);
  ids.reverse();
  // What was waiting on v wakes.
  let items = z.items, eqsAsleep = z.eqs, waitsAsleep = z.waits;
  const eqs = s.eqs.slice(), waits = s.waits.slice();
  for (const id of ids) {
    const it = items.get(id);
    if (!it) continue;
    items = items.set(id, undefined);
    if ("eq" in it) { eqs.push(it.eq); eqsAsleep--; } else { waits.push(it.wait); waitsAsleep--; }
  }
  return { ...s, sub, eqs, waits, asleep: { items, watch: z.watch.set(v.n, undefined), eqs: eqsAsleep, waits: waitsAsleep } };
}

// Every equation and wait, asleep or not: for what an answer leaves open.
function* asleepItems(s: State): Generator<Sleeper> {
  const z = s.asleep;
  if (!z || !(z.eqs + z.waits)) return;
  for (const id of z.items.keys()) { const it = z.items.get(id); if (it) yield it; }
}
const everyEq = (s: State): Eq[] => [...s.eqs, ...[...asleepItems(s)].flatMap((it) => ("eq" in it ? [it.eq] : []))];
const everyWait = (s: State): Wait[] => [...s.waits, ...[...asleepItems(s)].flatMap((it) => ("wait" in it ? [it.wait] : []))];

// What a wait reads, or null when it can't say (a `later` without `on`).
function waitReads(w: Wait): Term[] | null {
  switch (w.k) {
    case "concat": return [w.a, w.b, w.c];
    case "show": return [w.n, w.s];
    case "test": case "compute": return w.args;
    case "range": return [w.n, w.out];
    case "later": return w.on ?? null;
  }
}
function unknownsIn(ts: Term[], s: State): number[] {
  const out = new Set<number>();
  const go = (t: Term) => { t = walk(t, s); if (t instanceof LVar) out.add(t.n); else if (isData(t)) t.fields.forEach(go); };
  ts.forEach(go);
  return [...out];
}

// Past a handful, the equations and waits settle couldn't use go to sleep.
// A few stay awake, so a small search runs as it always did, and the
// solver can still take up to six equations together.
const AWAKE = 6;
const TOGETHER = 32;
function doze(s: State): State {
  const z = s.asleep ?? { items: new Sub<Sleeper>(), watch: new Sub<Ids>(), eqs: 0, waits: 0 };
  const sleepEqs = s.eqs.length + z.eqs > AWAKE, sleepWaits = s.waits.length + z.waits > AWAKE;
  if (!sleepEqs && !sleepWaits) return s;
  let { items, watch, eqs: eqsAsleep, waits: waitsAsleep } = z;
  const put = (it: Sleeper, on: number[]) => {
    const id = sleeperIds++;
    items = items.set(id, it);
    for (const v of on) watch = watch.set(v, { id, next: watch.get(v) ?? null });
  };
  const eqs: Eq[] = [], waits: Wait[] = [];
  for (const e of s.eqs) {
    const on = [...new Set([...varsOf(e.lhs), ...varsOf(e.rhs)])].filter((x) => x.startsWith("?")).map((x) => +x.slice(1));
    if (sleepEqs && on.length) { put({ eq: e }, on); eqsAsleep++; } else eqs.push(e);
  }
  for (const w of s.waits) {
    const reads = sleepWaits ? waitReads(w) : null;
    const on = reads && unknownsIn(reads, s);
    if (on?.length) { put({ wait: w }, on); waitsAsleep++; } else waits.push(w);
  }
  return { ...s, eqs, waits, asleep: { items, watch, eqs: eqsAsleep, waits: waitsAsleep } };
}

// Every equation awake again, for the solver to take together.
function wakeEqs(s: State): State {
  const z = s.asleep;
  if (!z?.eqs) return s;
  let items = z.items;
  const eqs = s.eqs.slice();
  for (const id of z.items.keys()) { const it = items.get(id); if (it && "eq" in it) { eqs.push(it.eq); items = items.set(id, undefined); } }
  return { ...s, eqs, asleep: { ...z, items, eqs: 0 } };
}

const freshVars = (s: State, n: number): [LVar[], State] =>
  [Array.from({ length: n }, (_, i) => new LVar(s.next + i)), { ...s, next: s.next + n }];

const WORLD_OPS = new Set<Id>(Object.values(IO));
const CELL_IDS = new Set<Id>(Object.values(CELL_OPS));

// ---------------------------------------------------------------- streams

// A stream is empty (null), an answer and the rest, or a suspended stream.
// Suspensions are where fair interleaving happens and where fuel is spent.
type Stream = null | [State, () => Stream] | (() => Stream);
type Goal = (s: State) => Stream;

const unit = (s: State): Stream => [s, () => null];
// How deep streams are being forced inside each other right now. A long
// chain of goals that each answer at once (Tumble's clear run backwards
// from a board of holes, BACKLOG I39b) nests one call per goal, both
// running the goals and taking the rest of an answer, until the stack runs
// out. Past a depth the work is suspended instead, and goes on from a
// fresh stack. A suspension spends no fuel; a search shallower than that
// runs exactly as before.
// Such a pause is only for the stack: mplus goes on with the same arm
// after it, so the order of answers is the same at any depth (a pause the
// search makes for fairness, step below, takes the next arm's turn). The
// order is then the program's, not the host's stack, and compiled code
// gives it too (C195).
let depth = 0;
const DEEP = 400;
type Pause = (() => Stream) & { stack?: true };
const pause = (f: () => Stream): Stream => Object.assign(f, { stack: true as const });
function deeper(f: () => Stream): Stream {
  if (depth > DEEP) return pause(f);
  depth++;
  try { return f(); } finally { depth--; }
}
function mplus(a: Stream, b: () => Stream): Stream {
  if (a === null) return deeper(b);
  if (typeof a === "function") return (a as Pause).stack ? pause(() => mplus(a(), b)) : () => mplus(b(), a);
  const rest = a[1];
  return [a[0], () => mplus(deeper(rest), b)];
}
// A suspension that bind put goals after: the suspension underneath and
// the goals, last first. bind on one adds its goal to the list instead of
// wrapping it, so a long list read back (a bind on a bind on … a
// suspension, one per item) is forced in a loop, not one call per item
// (L18).
type Later = (() => Stream) & { under?: () => Stream; goals?: Goals };
// The goals after a suspension, in the order they run: one goal after
// those before it, or two runs of them one after the other.
type Goals = { g: Goal; before: Goals } | { first: Goals; then: Goals } | null;
function suspendBind(later: Later, g: Goal): Stream {
  return laterOf(later.under ?? later, { g, before: later.under ? later.goals! : null });
}
function laterOf(under: () => Stream, goals: Goals): Stream {
  const t: Later = () => {
    const r = under();
    // Suspended again: the goals wait on as they are, not taken apart and
    // put back one by one, which was once per item read back for every
    // item (quadratic in a long text).
    if (typeof r === "function") { const l = r as Later; return laterOf(l.under ?? l, l.under ? { first: l.goals!, then: goals } : goals); }
    const gs: Goal[] = [];
    const todo: Goals[] = [goals];
    while (todo.length) {
      const x = todo.pop()!;
      if (!x) continue;
      if ("g" in x) { gs.push(x.g); todo.push(x.before); } else todo.push(x.first, x.then);
    }
    let st: Stream = r;
    for (let i = gs.length - 1; i >= 0; i--) st = bind(st, gs[i]);
    return st;
  };
  t.under = under;
  t.goals = goals;
  return (under as Pause).stack ? pause(t) : t;
}
function bind(a: Stream, g: Goal): Stream {
  // A run of answers that g rejects at once is walked in a loop: as
  // recursion, eight thousand of them in a row (queens' safe, backwards)
  // overflow the stack.
  for (;;) {
    if (a === null) return null;
    if (typeof a === "function") return suspendBind(a, g);
    const s = a[0];
    const r = deeper(() => { try { return g(s); } catch (e) { return stopped(e, s); } });
    const rest = a[1];
    if (r !== null) return mplus(r, () => bind(rest(), g));
    a = deeper(rest);
  }
}
const succeed: Goal = unit;
const failG: Goal = () => null;
const conj = (...gs: Goal[]): Goal => (s) => gs.reduce<Stream>((st, g) => bind(st, g), unit(s));
// How often any search has gone two ways. One that hasn't since it began
// (State.began) has only done what every answer needs, so a stop it meets
// is the program's (I2061); after that, the way it is on has no answer.
let splits = 0;
const split = (a: () => Stream, b: () => Stream): Stream => { splits++; return mplus(tried(a), b); };
const tried = (a: () => Stream): Stream => { try { return a(); } catch (e) { return stopped(e); } };
// A stop (`stop with`, an overflow used: SPEC 7.4), where it was met.
const stopped = (e: unknown, s?: State): null => { if (!(e instanceof Aborted) || (s && s.began === splits)) throw e; return null; };
const disj = (...gs: Goal[]): Goal => (s) => (gs.length > 1 && splits++, gs).reduceRight<() => Stream>((rest, g) => () => mplus(gs.length > 1 ? tried(() => g(s)) : g(s), rest), () => null)();
const eq = (a: Term, b: Term): Goal => (s) => { const t = unify(a, b, s); return t ? settle(t) : null; };

// ---------------------------------------------------------------- constraints

// A fraction (the numbers module's ratio) as a constant of a fraction
// operation's equation (L299j); null with a part still unknown.
const isRatio = (t: Term): t is DataT => isData(t) && ratioTag !== undefined && t.tag === ratioTag;
const ratioExpr = (t: DataT, s: State): Expr | null => {
  const [top, bottom] = t.fields.map((f) => walk(f, s));
  if ((typeof top !== "number" && typeof top !== "bigint") || (typeof bottom !== "number" && typeof bottom !== "bigint")) return null;
  const at = Alg.fraction(BigInt(top), BigInt(bottom));
  return { ...(enum_(Alg.toNumber(at)) as Expr), at };
};

// An Algebraic value as a constant of an equation.
const algExpr = (t: Term, s: State): Expr | null => {
  const v = isData(t) && t.tag === ALGEBRAIC_V ? toValue(deep(t, s)) : undefined;
  if (!v) return null;
  const at = toAlg(v as Data);
  return { ...(enum_(Alg.toNumber(at)) as Expr), at };
};

const toExpr = (t: Term, s: State): Expr | null => {
  t = walk(t, s);
  if (t instanceof LVar) return evar(`?${t.n}`) as Expr;
  const a = algExpr(t, s);
  if (a) return a;
  // A big Int, near enough: an Int equation's answers are checked exactly
  // by its operation too.
  return typeof t === "number" ? enum_(t) as Expr : typeof t === "bigint" ? enum_(Number(t)) as Expr : null;
};

function substExpr(e: Expr, s: State, ratio = false): Expr {
  if (e.k === "var" && e.name!.startsWith("?")) {
    const t = walk(new LVar(+e.name!.slice(1)), s);
    const a = algExpr(t, s);
    if (a) return a;
    // A fraction with a part still unknown is unknown yet.
    if (ratio && isRatio(t)) return ratioExpr(t, s) ?? e;
    return typeof t === "number" || typeof t === "bigint" ? enum_(Number(t)) as Expr : t instanceof LVar ? evar(`?${t.n}`) as Expr : (() => { throw new TypeMismatch(); })();
  }
  if (e.k === "call") return { ...e, args: e.args!.map((a) => substExpr(a, s, ratio)) };
  return e;
}
class TypeMismatch extends Error {}

const varsOf = (e: Expr, out = new Set<string>()): Set<string> => {
  if (e.k === "var") out.add(e.name!);
  else if (e.k === "call") e.args!.forEach((a) => varsOf(a, out));
  return out;
};
const evalExpr = evaluateSolverExpr as unknown as (e: Expr, env: Record<string, number>) => number;

// Make all the progress the known values allow: check equations that are
// fully known, solve one that the solver can, wake a waiting constraint.
// Each of these may branch, so this returns a stream.
const past53 = (v: unknown): boolean => (typeof v === "bigint" ? v > 2n ** 53n || v < -(2n ** 53n) : typeof v === "number" && Math.abs(v) > 2 ** 53);
function settle(s: State): Stream {
  if (s.work && !s.work()) return null;
  // The solver may take up to six equations together: with that few in
  // all, they're all at hand.
  if (s.asleep?.eqs && s.eqs.length + s.asleep.eqs <= AWAKE) s = wakeEqs(s);
  // An Int equation given an Int past 2⁵³ goes: the solver works in
  // Float64s, which don't hold it, and the operation's own wait checks
  // every answer exactly (I420: n + 1 = 2⁵⁴ + 1 found by a search made
  // n 2⁵⁴, and the wait refused it).
  if (s.eqs.some((e) => e.whole)) s = { ...s, eqs: s.eqs.filter((e) => !e.whole || ![...varsOf(e.lhs), ...varsOf(e.rhs)].some((x) => x.startsWith("?") && past53(walk(new LVar(+x.slice(1)), s)))) };
  let eqs: Eq[];
  try {
    eqs = s.eqs.map((e) => ({ ...e, lhs: substExpr(e.lhs, s, e.ratio), rhs: substExpr(e.rhs, s, e.ratio) }));
  } catch (e) {
    if (e instanceof TypeMismatch) return null;
    throw e;
  }
  const open: Eq[] = [];
  for (const e of eqs) {
    const vs = new Set([...varsOf(e.lhs), ...varsOf(e.rhs)]);
    if (vs.size) { open.push(e); continue; }
    const l = evalExpr(e.lhs, {}), r = evalExpr(e.rhs, {});
    if (!Number.isFinite(l) || !Number.isFinite(r) || !close(l, r)) return null;
  }
  s = { ...s, eqs: open };
  const solved = solveSome(s);
  if (solved !== undefined) return solved; // null: no solution, a failure
  // With some asleep, those awake are never the whole of a system past
  // six: five factors' product run backwards is eleven equations of one
  // unknown, and had no answer (L301). A few dozen are still looked at
  // together, for the one equation they come to (solveSome's inlined) or
  // a polynomial's roots.
  if (s.eqs.length && s.asleep?.eqs && s.eqs.length + s.asleep.eqs <= TOGETHER) {
    const all = wakeEqs(s);
    try {
      const whole = solveSome({ ...all, eqs: all.eqs.map((e) => ({ ...e, lhs: substExpr(e.lhs, all, e.ratio), rhs: substExpr(e.rhs, all, e.ratio) })) });
      if (whole !== undefined) return whole;
    } catch (e) {
      if (!(e instanceof TypeMismatch)) throw e;
    }
  }
  for (let i = 0; i < s.waits.length; i++) {
    const g = wake(s.waits[i], s);
    // A check that passes changes nothing, so what else woke with it is
    // looked at again before the state goes on.
    // Through deeper: a wait that wakes the next (a long list read back,
    // each item's equation waking the one after) nests one settle per
    // item (L18).
    const rest = { ...s, waits: s.waits.filter((_, j) => j !== i) };
    if (g === succeed) return deeper(() => settle(rest));
    if (g) return deeper(() => g(rest));
  }
  return unit(doze(s));
}

const PERIODS = 64;
// The members r + k·b of a periodic family, every whole k, the nearest 0
// first and the positive first of two as near, with no end (R14 §2): a
// search that wants one past the first rounds finds it, and `all` of the
// family doesn't end, as a search with endlessly many answers doesn't.
// Each member tried spends a step of the run, so an endless one ends with
// the run's steps or its fuel. (It handed back PERIODS rounds and then
// said there were no more: optional of a remainder's answer past 300
// answered none.)
function family(r: bigint, b: bigint, s: State, each: (x: bigint) => Goal): Stream {
  const m = b < 0n ? -b : b, low = ((r % m) + m) % m;
  const next = (p: bigint, n: bigint): Stream => {
    if (s.spend && !s.spend()) return null;
    return p <= -n ? split(() => each(p)(s), () => next(p + m, n)) : split(() => each(n)(s), () => next(p, n - m));
  };
  return next(low, low - m);
}
// An Int unknown said to be at least lo or at most hi (L404); no state
// where the two cross.
function bounding(t: Term, lo: bigint | undefined, hi: bigint | undefined, s: State, any = false): State | null {
  const v = walk(t, s);
  if (!(v instanceof LVar)) return s;
  let l = lo, h = hi;
  for (const b of s.bounds ?? []) {
    const w = walk(b.v, s);
    if (!(w instanceof LVar) || w.n !== v.n) continue;
    if (b.lo !== undefined && (l === undefined || b.lo > l)) l = b.lo;
    if (b.hi !== undefined && (h === undefined || b.hi < h)) h = b.hi;
  }
  if (l !== undefined && h !== undefined && l > h) return null;
  return { ...s, bounds: [...(s.bounds ?? []), { v, lo: l, hi: h, any: any || (s.bounds ?? []).some((b) => { const w = walk(b.v, s); return b.any && w instanceof LVar && w.n === v.n; }) }] };
}
// An answer left open with an Int unknown between two bounds has each
// Int between them tried, the least first: keep([1, 2, 3, 4], (y) => x <
// y) = [3, 4] lists 2. Bounded on one side only, it is tried from that
// bound on with no end (L414), as a count is (Ersagun's card, 12-04):
// length(keep(range(3), (y) => y < x)) = 3 lists 3, 4, 5 and on. An
// Int any value fits, bounded on neither side (x · 0 = 0), is tried the
// nearest 0 first, 0, 1, −1, 2 and on (L415), as remainder's answers
// are (Ersagun's card, 12-01). Each Int tried spends a step of the run.
function* boundsTried(st: State, open: (s: State, v?: LVar) => boolean): Generator<State> {
  if (!open(st)) { yield st; return; }
  splits++;
  for (const b of [...(st.bounds ?? [])].reverse()) {
    const v = walk(b.v, st);
    // Only an unknown the answer shows, and nothing still waits to test,
    // is tried without end: one inside (a text's length where
    // starts with is false) would list nothing forever, and one a wait
    // still tests (box corner i, below 4 and its bits) is a search whose
    // endless failures run a fuel out, losing what it found. Any Int fits
    // one said to be any (L415, L419), so what reads it is no search.
    if (!(v instanceof LVar) || (b.lo === undefined && b.hi === undefined && !b.any) || ((b.lo === undefined || b.hi === undefined) && (!open(st, v) || (!b.any && testedOn(v, st))))) continue;
    if (b.lo === undefined && b.hi === undefined) {
      for (let k = 0n; ; k = k > 0n ? -k : 1n - k) {
        if (st.spend && !st.spend()) return;
        for (const s of pull(eq(v, norm(k) as Term)(st))) yield* boundsTried(s, open);
      }
    }
    const from = b.lo ?? b.hi!, step = b.lo === undefined ? -1n : 1n;
    for (let k = from; b.lo === undefined || b.hi === undefined || k <= b.hi; k += step) {
      if (st.spend && !st.spend()) return;
      for (const s of pull(eq(v, norm(k) as Term)(st))) yield* boundsTried(s, open);
    }
    return;
  }
  yield st;
}
// An answer whose list is open past what the search fixed (item at(xs, 0,
// 9) = 7 is any list starting with 7) is its shortest (Ersagun's card,
// 2026-12-07, as floor(x) = 3 lists the whole one): the open rest is the
// empty list.
function* tailsTried(st: State, terms: (s: State) => Term[]): Generator<State> {
  const tail = (t: Term, s: State): LVar | undefined => {
    const todo: Term[] = [t];
    while (todo.length) {
      const u = walk(todo.pop()!, s);
      if (!isData(u)) continue;
      if (u.tag === CONS) { const r = walk(u.fields[1], s); if (r instanceof LVar) return r; }
      todo.push(...u.fields);
    }
    return undefined;
  };
  // A text open past a part it was said to start or end with: the part.
  for (const w of everyWait(st)) {
    if (w.k !== "concat" || !(walk(w.c, st) instanceof LVar)) continue;
    const a = walk(w.a, st), b = walk(w.b, st);
    const v = typeof a === "string" && b instanceof LVar ? b : typeof b === "string" && a instanceof LVar ? a : undefined;
    if (!v) continue;
    for (const s of pull(eq(v, "")(st))) yield* tailsTried(s, terms);
    return;
  }
  for (const t of terms(st)) {
    const v = tail(t, st);
    if (!v) continue;
    for (const s of pull(eq(v, dataT(NIL))(st))) yield* tailsTried(s, terms);
    return;
  }
  yield st;
}
// Two terms the same unknown: one made again from its number is another
// object.
const sameVar = (t: Term, v: LVar) => t instanceof LVar && t.n === v.n;
// Whether an equation or a wait, awake or asleep, may still read v, past
// the Int comparisons of v alone that its bounds already say.
function testedOn(v: LVar, s: State): boolean {
  const said = (w: Wait) => w.k === "later" && w.text === INT_OPS.less && w.on !== undefined && unknownsIn(w.on, s).every((n) => n === v.n);
  for (let c: Ids | null | undefined = s.asleep?.watch.get(v.n); c; c = c.next) { const it = s.asleep!.items.get(c.id); if (it && !("wait" in it && said(it.wait))) return true; }
  // A wait that names nothing unknown and still waits (first, for its
  // body's unknowns) may read v too.
  if (s.waits.some((w) => { const reads = waitReads(w), on = reads && unknownsIn(reads, s); return !said(w) && (!on || on.length === 0 || on.includes(v.n)); })) return true;
  return s.eqs.some((e) => [...varsOf(e.lhs), ...varsOf(e.rhs)].some((x) => x.startsWith("?") && sameVar(walk(new LVar(+x.slice(1)), s), v)));
}
// A count left to be tried at the end (L395).
const counting = (n: Term, s: State): State => { const v = walk(n, s); return v instanceof LVar ? { ...s, counts: [...(s.counts ?? []), v] } : s; };
// An answer that leaves a count of a range or of copies open, and with it
// the answer itself, has it tried 0, 1, 2 and on with no bound
// (Ersagun's card, 12-04): sum(range(x)) = 6 lists 4 first, and asking
// for every answer keeps searching. Each count tried spends a step of the
// run, so a run's budget still stops it.
function* countsTried(st: State, open: (s: State) => boolean): Generator<State> {
  const n = open(st) ? st.counts?.find((c) => walk(c, st) instanceof LVar) : undefined;
  if (!n) { yield st; return; }
  for (let k = 0n; ; k++) {
    if (st.spend && !st.spend()) return;
    for (const s of pull(eq(n, norm(k) as Term)(st))) yield* countsTried(s, open);
  }
}
// The parts of a text joined with nothing between (I2056): every way to cut
// it, the longest first part first, so the text whole comes first. One part
// is cut at a time, and what reads the list (map) runs on it before the
// next is, so a part it can't be stops there. An empty part leaves no
// trace, and there may be any number of them: the lists with none come
// first, then those with one, and so on, for as long as one more could be.
// With something between (I2056) the list's length is known, and each part
// but the last ends where the separator stands, the nearest first.
const openCut = (s: State) => { for (const w of everyWait(s)) if (w.k === "later" && w.cut && hasVars(deep(w.cut.parts, s))) return w.cut; return undefined; };
// Whether v is where a text's next part goes.
const cutNext = (v: LVar, s: State): boolean => {
  for (const w of everyWait(s)) if (w.k === "later" && w.cut) {
    let d = walk(w.cut.parts, s);
    while (isData(d) && d.tag === CONS) d = walk(d.fields[1], s);
    if (d === v) return true;
  }
  return false;
};
function* cutsTried(st: State): Generator<State> {
  if (!openCut(st)) { yield st; return; }
  splits++;
  let more = true;
  function* from(s: State, empties: number): Generator<State> {
    const c = openCut(s);
    if (!c) { if (empties === 0) yield s; return; }
    let left = c.text, d = walk(c.parts, s);
    for (; isData(d) && d.tag === CONS; d = walk(d.fields[1], s)) {
      const part = walk(d.fields[0], s);
      if (typeof part !== "string") break;
      if (!left.startsWith(part)) return;
      left = left.slice(part.length);
      if (c.by === "") continue;
      // The last part is all that is left, and the others end at a separator.
      const last = !isData(walk(d.fields[1], s)) || (walk(d.fields[1], s) as DataT).tag === NIL;
      if (last ? left !== "" : !left.startsWith(c.by)) return;
      left = left.slice(c.by.length);
    }
    if (c.by !== "") {
      const after = (d as DataT).fields[1], last = (walk(after, s) as DataT).tag === NIL, item = (d as DataT).fields[0];
      if (last) { for (const t of pull(eq(item, left)(s))) yield* from(t, empties); return; }
      for (let i = left.indexOf(c.by); i >= 0; i = left.indexOf(c.by, i + 1)) {
        if (s.spend && !s.spend()) return;
        for (const t of pull(eq(item, left.slice(0, i))(s))) yield* from(t, empties);
      }
      return;
    }
    const cs = Array.from(left);
    // The list's next part (or a part of a list as long as it will be).
    const next = (part: string): Goal => (t) => {
      if (isData(d)) return eq((d as DataT).fields[0], part)(t);
      const [[rest], u] = freshVars(t, 1);
      return eq(d, dataT(CONS, [part, rest]))(u);
    };
    if (!isData(d) && !cs.length) for (const t of pull(eq(d, dataT(NIL))(s))) yield* from(t, empties);
    for (let k = cs.length; k > 0; k--) {
      if (s.spend && !s.spend()) return;
      for (const t of pull(next(cs.slice(0, k).join(""))(s))) yield* from(t, empties);
    }
    if (s.spend && !s.spend()) return;
    for (const t of pull(next("")(s))) { if (empties === 0) { more = true; return; } yield* from(t, empties - 1); }
  }
  for (let empties = 0; more; empties++) { more = false; yield* from(st, empties); }
}
// The largest whole power written out as a product (L299n).
const POWER_MOST = 16;
// The whole powers n with aⁿ = o, a and o fractions as [top, bottom] (L329):
// power(2, n) = 8 is 3. One at most, found by multiplying up until the
// answer is passed, unless a is 0, 1 or −1, whose endlessly many come
// nearest 0 first, PERIODS rounds of them. Negative ones only where asked
// for (an Int has no negative power).
function exponents([p, q]: [bigint, bigint], [r, t]: [bigint, bigint], negatives: boolean): bigint[] {
  const size = (v: bigint) => (v < 0n ? -v : v), is = (v: bigint) => r === v && t === 1n;
  const rounds = (keep: (n: bigint) => boolean) => {
    const ns: bigint[] = keep(0n) ? [0n] : [];
    for (let n = 1n; n <= BigInt(2 * PERIODS); n++) { if (keep(n)) ns.push(n); if (negatives && keep(-n)) ns.push(-n); }
    return ns.slice(0, 2 * PERIODS + 1);
  };
  if (p === 0n) return is(1n) ? [0n] : is(0n) ? rounds((n) => n > 0n) : [];
  if (size(p) === q) return p > 0n ? (is(1n) ? rounds(() => true) : []) : is(1n) ? rounds((n) => n % 2n === 0n) : is(-1n) ? rounds((n) => n % 2n !== 0n) : [];
  if (r === 0n) return [];
  // Over a base larger than 1 and an answer at least 1 in size: the others
  // are those turned over, the power's sign with them.
  let sign = 1n, [bp, bq] = [p, q], [op, oq] = [r, t];
  if (size(bp) < bq) { [bp, bq] = bp < 0n ? [-bq, -bp] : [bq, bp]; sign = -sign; }
  if (size(op) < oq) { [op, oq] = op < 0n ? [-oq, -op] : [oq, op]; sign = -sign; }
  let [xp, xq] = [1n, 1n];
  for (let n = 0n; size(xp) * oq <= size(op) * xq; n++) {
    if (xp * oq === op * xq) return sign < 0n && n > 0n && !negatives ? [] : [sign * n];
    [xp, xq] = [xp * bp, xq * bq];
  }
  return [];
}

// 0 = a · b · …, one unknown: each factor's own roots, where the others are
// numbers. The solver's scan of the whole product reaches a thousand either
// way and can't tell two roots between its points from none, so
// (x − 1000) · (x + 2000) = 0 had no answer and (x − 0.001) · (x − 0.002) = 0
// one; a factor alone is most often undone exactly. Null when it isn't a
// product, or a factor can't be solved alone.
function productRoots(eq: Eq, x: string): Iterable<{ values: Record<string, number | null> }> | null {
  const zero = (e: Expr) => e.k === "num" && e.v === 0;
  const side = zero(eq.lhs) ? eq.rhs : zero(eq.rhs) ? eq.lhs : null;
  if (!side) return null;
  const factors: Expr[] = [];
  const go = (e: Expr) => { if (e.k === "call" && e.f === "mul") e.args!.forEach(go); else if (varsOf(e).has(x)) factors.push(e); };
  go(side);
  if (factors.length < 2) return null;
  const each = factors.map((f) => {
    const rel = relation({ name: "here", ports: [x], eqs: [{ lhs: f, rhs: enum_(0) }] } as never);
    const p = plan(rel as never, [] as never) as { freePorts: string[] };
    return p.freePorts.length ? null : () => stream(rel as never, p as never, {} as never) as Iterable<{ values: Record<string, number | null> }>;
  });
  if (each.some((f) => !f)) return null;
  return (function* () {
    const found: number[] = [];
    for (const roots of each) {
      let left = Math.ceil(PERIODS / each.length);
      for (const { values } of roots!()) {
        const v = values[x];
        if (v === null || v === undefined || left-- <= 0) break;
        const all = evalExpr(side, { [x]: v });
        if (!Number.isFinite(all) || !close(all, 0) || found.includes(v)) continue;
        found.push(v);
      }
    }
    // In the order one factor's roots come: the closest to 0 first, and of
    // r and −r, r first.
    for (const v of found.sort((p, q) => Math.abs(p) - Math.abs(q) || q - p)) yield { values: { [x]: v } };
  })();
}

// Hand the solver the smallest thing it can solve: a single equation with
// one unknown, else (for a handful of equations) the whole system, which is
// where simultaneous equations like a + b = 10, a − b = 4 get eliminated.
function solveSome(s: State): Stream | undefined {
  if (!s.eqs.length) return undefined;
  // Algebraic's equations, then fractions': a program's unknown is one or
  // the other by its type.
  for (const fractions of [false, true]) {
    const exact = s.eqs.filter((e) => e.exact && !!e.ratio === fractions);
    if (!exact.length) continue;
    // One polynomial of one unknown, or else what eliminating between the
    // equations that are straight lines leaves (L424b). Those only pin some
    // unknowns down, so the equations stay for the rest.
    const single = exactRoots(exact), straight = single ? null : eliminated(exact), found = single ?? straight;
    if (!found) continue;
    // Each real root is an answer, the closest to 0 first and of r and −r
    // r first, as a Float64's and an Int's come (x · x = 4 is 2, then −2);
    // the operations' own waits then work out the rest exactly and check
    // it. Over fractions only a root that is one is an answer: x · x = 0.25
    // has 0.5 and −0.5, x · x = 0.5 none.
    const zero = Alg.fraction(0n, 1n), sized = found.roots.map((r) => ({ r, size: Alg.compare(r, zero) < 0 ? Alg.negate(r) : r, under: Alg.compare(r, zero) < 0 }));
    const inOrder = sized.sort((p, q) => Alg.compare(p.size, q.size) || +p.under - +q.under).map((p) => p.r);
    const roots = fractions ? inOrder.flatMap((r) => { const f = Alg.asFraction(r); return f ? [dataT(ratioTag!, [norm(f[0]), norm(f[1])])] : []; }) : inOrder.map((r) => fromValue(ofAlg(r)));
    return disj(...roots.map((r) => eq(new LVar(+found.x.slice(1)), r)))({ ...s, eqs: straight ? s.eqs : s.eqs.filter((e) => !exact.includes(e)) });
  }
  if (s.eqs.every((e) => e.exact || e.open)) return undefined;
  const ints = s.floats && intFloats(s);
  for (const x of ints ?? []) {
    if (!s.eqs.some((e) => !e.exact && !e.whole && !e.open && (varsOf(e.lhs).has(x) || varsOf(e.rhs).has(x)))) continue;
    const u = new LVar(+x.slice(1)), run = ofInt(s, u, ofWhole(s, u), (v, t) => eq(u, v)(t));
    if (run) return run();
  }
  // An Int's equations that are one polynomial of one unknown (L311): its
  // whole roots, exactly, in the same order. The scan below reaches a
  // thousand either way and can't tell a double root from none, so
  // x · x − 3000 · x + 2000000 = 0 and x · x · x = 8000000000 had no answer.
  const wholes = s.eqs.filter((e) => e.whole && !e.exact);
  const whole = wholes.length ? exactRoots(wholes) : null;
  if (whole) {
    const zero = Alg.fraction(0n, 1n), sized = whole.roots.map((r) => ({ r, size: Alg.compare(r, zero) < 0 ? Alg.negate(r) : r, under: Alg.compare(r, zero) < 0 }));
    const roots = sized.sort((p, q) => Alg.compare(p.size, q.size) || +p.under - +q.under).flatMap((p) => { const f = Alg.asFraction(p.r); return f && f[1] === 1n ? [norm(f[0])] : []; });
    return disj(...roots.map((r) => eq(new LVar(+whole.x.slice(1)), r as Term)))({ ...s, eqs: s.eqs.filter((e) => !wholes.includes(e)) });
  }
  // An equation that holds whatever its unknown is (0 = 0 · angle, at the
  // origin) says nothing about it: it's dropped, and the unknown stays free.
  // An Int's (x − x = 0) leaves it any Int, tried at the end (L419).
  const vars = (e: Eq) => [...new Set([...varsOf(e.lhs), ...varsOf(e.rhs)])];
  // One with its unknown there once is looked at far out too: x · 9e-10 is
  // near 0 for every small x (I2054).
  const times = (e: Expr): number => (e.k === "var" ? 1 : (e.args ?? []).reduce((n, a) => n + times(a), 0));
  const always = (e: Eq) => { const [x] = vars(e); return [0.37, -1.9, 2.6, ...(times(e.lhs) + times(e.rhs) === 1 ? [7.3e17] : [])].every((t) => { const l = evalExpr(e.lhs, { [x]: t }), r = evalExpr(e.rhs, { [x]: t }); return Number.isFinite(l) && Number.isFinite(r) ? close(l, r) : t > 1e9; }); };
  const empty = s.eqs.filter((e) => !e.exact && !e.open && vars(e).length === 1 && always(e));
  if (empty.length) {
    let t: State = { ...s, eqs: s.eqs.filter((e) => !empty.includes(e)) };
    for (const e of empty) if (e.whole) t = bounding(new LVar(+vars(e)[0].slice(1)), undefined, undefined, t, true)!;
    return settle(t);
  }
  const numeric = s.eqs.filter((e) => !e.exact && !e.open);
  const one = numeric.filter((e) => new Set([...varsOf(e.lhs), ...varsOf(e.rhs)]).size === 1);
  // Each operation's output put where it is used, when that leaves one
  // equation of one unknown: x · (x − 1) · (x + 1) = 0 is t = x − 1,
  // u = x + 1, w = x · t and 0 = w · u. Solved as a system, the last was
  // read as w = 0 and u's root, −1, was lost. The outputs follow from x by
  // their own equations.
  const inlined = ((): Eq | null => {
    if (one.length || numeric.length < 2) return null;
    const defs = new Map<string, Expr>(), rest: Eq[] = [];
    for (const e of numeric) {
      if (e.lhs.k === "var" && !defs.has(e.lhs.name!) && !varsOf(e.rhs).has(e.lhs.name!)) defs.set(e.lhs.name!, e.rhs);
      else rest.push(e);
    }
    if (rest.length !== 1) return null;
    let size = 0;
    const into = (e: Expr, seen: string[]): Expr | null => {
      if (++size > 4000) return null;
      if (e.k === "var") { const d = seen.includes(e.name!) ? undefined : defs.get(e.name!); return d ? into(d, [...seen, e.name!]) : e; }
      if (!e.args) return e;
      const args = e.args.map((a) => into(a, seen));
      return args.some((a) => !a) ? null : { ...e, args: args as Expr[] };
    };
    const lhs = into(rest[0].lhs, []), rhs = lhs && into(rest[0].rhs, []);
    if (!lhs || !rhs) return null;
    const eq: Eq = { lhs, rhs }, [x, ...more] = vars(eq);
    return x && !more.length ? { ...eq, whole: numeric.some((e) => e.whole && vars(e).includes(x)) } : null;
  })();
  // The same put together (x + 1 − x = 1): the operations' own waits
  // still work out and check the rest once it is known.
  if (inlined?.whole && always(inlined)) return settle(bounding(new LVar(+vars(inlined)[0].slice(1)), undefined, undefined, { ...s, eqs: s.eqs.filter((e) => !numeric.includes(e)) }, true)!);
  const tries = [...one.map((e) => [e]), ...(inlined ? [[inlined]] : []), ...(numeric.length <= 6 && numeric.length > 1 ? [numeric] : [])];
  for (const group of tries) {
    const ports = [...new Set(group.flatMap((e) => [...varsOf(e.lhs), ...varsOf(e.rhs)]))];
    const rel = relation({ name: "here", ports, eqs: group } as never) as { ports: string[] };
    const p = plan(rel as never, [] as never) as { steps: { type: string; x?: string; xs?: string[] }[] };
    // An Int equation's unknowns are whole: an answer near one is it, and
    // one that isn't near one is no answer.
    const whole = new Set(group.filter((e) => e.whole).flatMap(vars));
    const determined = p.steps.flatMap((st) => st.type === "solve" ? [st.x!] : st.type === "check" ? [] : st.xs ?? []).filter((x) => x.startsWith("?"));
    if (!determined.length) continue;
    // The scan reaches a thousand either way. Where it finds nothing it
    // looks once more, as far as a million million (L314): sqrt(x) + x =
    // 1002000 is 1000000. Its samples are spread by size, so the far ones
    // are found as the near ones are, a little less finely.
    const scanned = function* (): Iterable<{ values: Record<string, number | null> }> {
      let found = 0;
      for (const sol of stream(rel as never, p as never, {} as never) as Iterable<{ values: Record<string, number | null> }>) { found++; yield sol; }
      if (!found) yield* stream(rel as never, p as never, {} as never, { tearRange: 1e12 } as never) as Iterable<{ values: Record<string, number | null> }>;
    };
    const sols = (group.length === 1 && ports.length === 1 && productRoots(group[0], ports[0])) || scanned();
    const it = sols[Symbol.iterator]();
    // An answer that leaves every unknown free (0 = 2 · a · b, solved for a
    // with b unknown) pins nothing down: settling it again would be the same
    // state, forever. This group waits for more to be known.
    const head = it.next();
    // A Float64 polynomial's roots past the scan (L313): it reaches a
    // thousand either way, so x · x − 3000 · x = −2000000 had no answer and
    // x · x − 5000 · x = 1 only its small one. They come after the scan's.
    // Only past it: a double root written in Float64s
    // (x · x − 0.2 · x + 0.01) has no exact root, and the scan's tolerance
    // finds it. The roots are exact, so the equations are done with them:
    // checked again in Float64s, x · x − 5000 · x at 5000.0002 misses 1 by
    // what the two products round off.
    // Worked out when first asked for: at the scan's end, or at an answer of its past there.
    let far: { x: string; beyond: number[] } | null | undefined;
    const past = () => {
      if (far !== undefined) return far;
      const found = whole.size ? null : exactRoots(numeric, true);
      return (far = found && { x: found.x, beyond: found.roots.map(Alg.toNumber).filter((r) => Number.isFinite(r) && Math.abs(r) >= 1000).sort((p, q) => Math.abs(p) - Math.abs(q) || q - p) });
    };
    const after = (): Stream => { const f = past(); return f?.beyond.length ? disj(...f.beyond.map((r) => eq(new LVar(+f.x.slice(1)), r as Term)))({ ...s, guessed: { v: new LVar(+f.x.slice(1)), next: s.guessed }, eqs: s.eqs.filter((e) => !numeric.includes(e)) }) : null; };
    if (head.done) return after();
    if (!head.done && determined.every((x) => head.value.values[x] === null || head.value.values[x] === undefined)) continue;
    let first: IteratorResult<{ values: Record<string, number | null> }> | null = head;
    // A periodic family (angle + 2πk) never ends. If none of its first
    // members fits what else is known, the rest won't either, and walking
    // them would never come back (it spends no fuel), so stop there.
    let left = PERIODS;
    const tried = new Set<number>();
    // Each answer the solver hands back is a step of the search: a search
    // that solves many equations per unfolding (queens' safe, backwards)
    // would otherwise do unbounded work between steps.
    const next = (): Stream => {
      if (s.spend && !s.spend()) return null;
      const r = first ?? it.next();
      first = null;
      if (r.done) return after();
      if (left-- <= 0) return null;
      // Past the scan the exact roots are the answers: what it found there itself is one of them, less exactly.
      const near = ints && group.length === 1 && ports.length === 1 && ints.has(ports[0]) ? wholesNear(ofWhole(s, new LVar(+ports[0].slice(1))), r.value.values[ports[0]]) : null;
      if (near) {
        const u = new LVar(+ports[0].slice(1)), fresh = near.fits.filter((v) => !tried.has(v));
        fresh.forEach((v) => tried.add(v));
        const left: State | null = near.unsure ? { ...s, eqs: s.eqs.map((e) => (numeric.includes(e) ? { ...e, open: true } : e)) } : null;
        return split(() => disj(...fresh.map((v) => eq(u, v)))(s), () => (left ? split(() => settle(left), next) : next()));
      }
      if (determined.some((x) => Math.abs(r.value.values[x] ?? 0) >= 1000)) { const f = past(); if (f && Math.abs(r.value.values[f.x] ?? 0) >= 1000) return next(); }
      let t: State | null = s;
      for (const x of determined) {
        const val = r.value.values[x];
        if (val === null || val === undefined) continue; // the equations leave it free
        // A Float64 is finite: x / 0 or √−1 is no answer, as in the
        // evaluator (FLOAT-VALUES-2026-11-01.md, L125b).
        if (!Number.isFinite(val)) { t = null; break; }
        const n = whole.has(x) ? Math.round(val) : val;
        if (n !== val && !close(n, val)) { t = null; break; }
        t = t && unify(new LVar(+x.slice(1)), whole.has(x) ? intLit(n) : n, t);
        if (t && !whole.has(x)) t = { ...t, guessed: { v: new LVar(+x.slice(1)), next: t.guessed } };
      }
      return t ? split(() => settle(t), next) : next();
    };
    return next();
  }
  return undefined;
}

// ---- a Float64 made from an Int, run backwards (I2054)
// as float64(n) · 9.31322575e-10 − 1.0 = o: undoing the arithmetic in
// Float64s lands beside the whole number that gives o, as each step rounds.
// So the whole numbers are tried forwards instead, and one is an answer
// only where it gives o exactly.
const intFloats = (s: State): Set<string> | undefined => {
  const found = new Set<string>();
  for (let f = s.floats; f; f = f.next) { const o = walk(f.v, s); if (o instanceof LVar) found.add(`?${o.n}`); }
  return found.size ? found : undefined;
};
const FLOAT_OPS: Record<string, (...x: number[]) => number> = { ...(impl as Record<string, (...x: number[]) => number>), abs: Math.abs };
// Run forwards as the program does, x being v; `seen` is told each number.
const forwards = (e: Expr, v: number, seen?: (v: number) => void): number => {
  const y = e.k === "num" ? e.v! : e.k === "var" ? v : FLOAT_OPS[e.f!](...e.args!.map((a) => forwards(a, v, seen)));
  seen?.(y);
  return y;
};
// The unknown a term is, bound or not.
const rootOf = (t: Term, s: State): LVar | null => {
  if (!(t instanceof LVar)) return null;
  for (;;) { const b: Term | undefined = s.sub.get(t.n); if (!(b instanceof LVar)) return t; t = b; }
};
// What the operations run say of u alone: each equation as the program has
// it, with every number the solver worked out on the way put back as the
// operation it came of; and those numbers, to work out again.
interface OfWhole { eqs: { lhs: Expr; rhs: Expr }[]; via: [number, Expr][] }
function ofWhole(s: State, u: LVar): OfWhole {
  const me = rootOf(u, s)!.n, guessed = new Set<number>(), defs = new Map<number, Flop>();
  for (let g = s.guessed; g; g = g.next) guessed.add(rootOf(g.v, s)!.n);
  for (let f = s.flops; f; f = f.next) { const o = rootOf(f.out, s); if (o && o.n !== me && (guessed.has(o.n) || walk(o, s) instanceof LVar)) defs.set(o.n, f); }
  let size = 0;
  const X = evar("x") as Expr;
  // Null where another unknown is in it, or it is too long to write out.
  const full = (t: Term, seen: number[]): Expr | null => {
    if (++size > 4000) return null;
    const o = rootOf(t, s);
    if (o?.n === me) return X;
    const d = o && !seen.includes(o.n) ? defs.get(o.n) : undefined;
    if (d) return of(d, [...seen, o!.n]);
    const v = walk(t, s);
    return typeof v === "number" || typeof v === "bigint" ? enum_(Number(v)) as Expr : null;
  };
  const of = (f: Flop, seen: number[]): Expr | null => {
    const args = f.args.map((a) => full(a, seen));
    return args.some((a) => !a) ? null : ecall(f.op, ...(args as Expr[])) as Expr;
  };
  const eqs: OfWhole["eqs"] = [], via: OfWhole["via"] = [];
  for (let f = s.flops; f; f = f.next) {
    const o = rootOf(f.out, s), mine = o && defs.get(o.n) === f;
    size = 0;
    const rhs = of(f, o ? [o.n] : []);
    if (!rhs) continue;
    if (mine) { if (varsOf(rhs).size && guessed.has(o!.n)) via.push([o!.n, rhs]); continue; }
    const lhs = full(f.out, []);
    if (lhs && (varsOf(lhs).size || varsOf(rhs).size)) eqs.push({ lhs, rhs });
  }
  return { eqs, via };
}
const fitsWhole = (w: OfWhole, v: number) => w.eqs.every((e) => { const l = forwards(e.lhs, v); return Number.isFinite(l) && l === forwards(e.rhs, v); });
// The numbers worked out on the way, as they are when u is v.
const again = (w: OfWhole, v: number, s: State): State => ({ ...s, sub: w.via.reduce((sub, [n, e]) => sub.set(n, forwards(e, v)), s.sub) });
// What is still as the solver worked it out, once u has been put right.
const others = (s: State, u: LVar): Marked | undefined => { let left: Marked | undefined; for (let g = s.guessed; g; g = g.next) if (rootOf(g.v, s)!.n !== u.n) left = { v: g.v, next: left }; return left; };
// The whole Float64s in order, by their place: 0, 1, 2, … each Int to 2⁵³,
// then each Float64 there is.
const bits = new DataView(new ArrayBuffer(8));
const bitsOf = (v: number): bigint => { bits.setFloat64(0, v); return bits.getBigInt64(0); };
const WHOLE_TOP = 2n ** 53n, WHOLE_BITS = bitsOf(2 ** 53), WHOLE_LAST = WHOLE_TOP + bitsOf(Number.MAX_VALUE) - WHOLE_BITS;
const wholeAt = (i: bigint): number => {
  if (i < 0n) return -wholeAt(-i);
  if (i <= WHOLE_TOP) return Number(i);
  bits.setBigInt64(0, i - WHOLE_TOP + WHOLE_BITS);
  return bits.getFloat64(0);
};
// Whether e goes only up (1) or only down (−1) as x does, over x above 0 or
// below it: +, −, · and / with one side a number, each of which rounds in
// order. Null for anything else, x twice among it.
function slope(e: Expr, x: string, above: boolean): 1 | -1 | null {
  if (e.k === "var") return e.name === x ? 1 : null;
  if (e.k !== "call") return null;
  const [a, b] = e.args!, num = (y?: Expr) => (y && !varsOf(y).size ? evalExpr(y, {}) : undefined);
  const flip = (d: 1 | -1 | null, by: number): 1 | -1 | null => (d === null || by === 0 || !Number.isFinite(by) ? null : by < 0 ? (-d as 1 | -1) : d);
  const p = num(a), q = num(b);
  switch (e.f) {
    case "neg": return flip(slope(a, x, above), -1);
    case "add": return p !== undefined ? flip(slope(b, x, above), Number.isFinite(p) ? 1 : 0) : q !== undefined ? flip(slope(a, x, above), Number.isFinite(q) ? 1 : 0) : null;
    case "sub": return p !== undefined ? flip(slope(b, x, above), Number.isFinite(p) ? -1 : 0) : q !== undefined ? flip(slope(a, x, above), Number.isFinite(q) ? 1 : 0) : null;
    case "mul": return p !== undefined ? flip(slope(b, x, above), p) : q !== undefined ? flip(slope(a, x, above), q) : null;
    // A number over x turns round at 0, so only x itself, on one side of it.
    case "div": return q !== undefined ? flip(slope(a, x, above), q) : p !== undefined && b.k === "var" && b.name === x ? flip(-1, p) : null;
  }
  return null;
}
// The answers of an equation that goes one way with such an unknown: those
// that give its other side exactly are a run of the whole numbers, whose
// ends are found by halving; the nearest 0 first, the positive first.
function ofInt(s: State, u: LVar, w: OfWhole, take: (v: number, s: State) => Stream): (() => Stream) | null {
  for (const { lhs, rhs } of w.eqs) {
    if (varsOf(lhs).size && varsOf(rhs).size) continue;
    const [side, other] = varsOf(lhs).size ? [lhs, rhs] : [rhs, lhs];
    const o = forwards(other, 0), up = slope(side, "x", true), down = slope(side, "x", false);
    if (up === null || down === null) continue;
    const at = (i: bigint) => forwards(side, wholeAt(i));
    // The first place from `lo` to `hi` where `yes`, which stays so after it.
    const first = (lo: bigint, hi: bigint, yes: (i: bigint) => boolean): bigint => {
      hi += 1n;
      while (lo < hi) { const m = (lo + hi) >> 1n; if (yes(m)) hi = m; else lo = m + 1n; }
      return lo;
    };
    // The run on one side of 0, by its distance from 0.
    const reach = (sign: 1n | -1n, d: 1 | -1): [bigint, bigint] => {
      const way = sign === 1n ? d : -d, f = (i: bigint) => at(sign * i);
      return [first(1n, WHOLE_LAST, (i) => (way > 0 ? f(i) >= o : f(i) <= o)), first(1n, WHOLE_LAST, (i) => (way > 0 ? f(i) > o : f(i) < o)) - 1n];
    };
    const above = reach(1n, up), below = reach(-1n, down);
    const next = (p: bigint, q: bigint): Stream => {
      const a = p <= above[1], b = q <= below[1];
      if (!a && !b) return null;
      if (s.spend && !s.spend()) return null;
      const plus = a && (!b || p <= q), v = wholeAt(plus ? p : -q);
      const rest = () => (plus ? next(p + 1n, q) : next(p, q + 1n));
      return fitsWhole(w, v) ? split(() => take(v, again(w, v, s)), rest) : deeper(rest);
    };
    return () => (fitsWhole(w, 0) ? split(() => take(0, again(w, 0, s)), () => next(above[0], below[0])) : next(above[0], below[0]));
  }
  return null;
}
// The whole numbers beside a root the solver found, where such an unknown
// is there twice or in another function: those that hold exactly, and
// whether another might: where the two sides differ by no more than
// rounding does.
function wholesNear(w: OfWhole, root: number | null | undefined): { fits: number[]; unsure: boolean } | null {
  if (root === null || root === undefined || !Number.isFinite(root) || !w.eqs.length) return null;
  const by = Math.max(1, Math.abs(root) * 2 ** -52), low = Math.floor(root), at = [...new Set([-2, -1, 0, 1, 2, 3].map((k) => low + k * by))].filter(Number.isInteger);
  const fits = at.filter((v) => fitsWhole(w, v)).sort((p, q) => Math.abs(p) - Math.abs(q) || q - p);
  return { fits, unsure: !fits.length && at.some((v) => nearly(w, v)) };
}
// Whether v misses by no more than rounding does.
const nearly = (w: OfWhole, v: number) => w.eqs.every((e) => { let most = 0; const seen = (y: number) => { most = Math.max(most, Math.abs(y)); }; return Math.abs(forwards(e.lhs, v, seen) - forwards(e.rhs, v, seen)) <= most * 1e-13; });
// The same for a Float64 that is a Float32's (I2058): as float64(x) · 1.26
// undone lands beside the Float32 that gives the answer. Those next to it
// are tried forwards, and as far out either way as one misses by no more
// than rounding does; `unsure` where that is further than FLOAT32S of them.
const FLOAT32S = 2048;
function float32sNear(w: OfWhole, root: number): { fits: number[]; unsure: boolean } | null {
  if (!Number.isFinite(root) || !w.eqs.length) return null;
  const place = (x: number) => { bits.setFloat32(0, x); const i = bits.getInt32(0); return i < 0 ? -(i & 0x7fffffff) : i; };
  const from = (i: number) => { bits.setInt32(0, Math.abs(i)); const x = bits.getFloat32(0); return i < 0 ? -x : x; };
  const c = place(root), at = [from(c)].filter(Number.isFinite);
  let unsure = false;
  for (const way of [1, -1]) for (let k = 1; ; k++) {
    const v = from(c + way * k);
    if (!Number.isFinite(v)) break;
    const close = nearly(w, v);
    if (k > 2 && !close) break;
    if (k > FLOAT32S) { unsure = true; break; }
    at.push(v);
  }
  return { fits: at.filter((v) => fitsWhole(w, v)).sort((p, q) => Math.abs(p - root) - Math.abs(q - root)), unsure };
}

// Algebraic equations with one unknown left, as one polynomial with
// fraction coefficients: each other unknown is the output of an operation,
// so it is that operation of what it is made of (x · x + x = 12 is t = x · x,
// t + x = 12). Its real roots are the answers, exactly (algebraic.ts). Null
// when that isn't the shape: two unknowns left, a coefficient that isn't a
// fraction (√2 · x = 2), or nothing that pins x down yet.
type QPoly = Frac[];
const qp = {
  add: (a: QPoly, b: QPoly): QPoly => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => { const [x, y] = [a[i] ?? [0n, 1n], b[i] ?? [0n, 1n]]; return lowest(x[0] * y[1] + y[0] * x[1], x[1] * y[1]); }),
  neg: (a: QPoly): QPoly => a.map(([n, d]) => [-n, d] as Frac),
  mul: (a: QPoly, b: QPoly): QPoly => {
    const out: QPoly = Array.from({ length: Math.max(0, a.length + b.length - 1) }, () => [0n, 1n] as Frac);
    a.forEach((x, i) => b.forEach((y, j) => { const z = out[i + j]; out[i + j] = lowest(z[0] * x[1] * y[1] + x[0] * y[0] * z[1], z[1] * x[1] * y[1]); }));
    return out;
  },
};
// The fraction a finite Float64 is, exactly: its 53 bits over a power of 2.
function fractionOf(v: number): Frac {
  let d = 1n;
  while (!Number.isInteger(v)) { v *= 2; d *= 2n; }
  return [BigInt(v), d];
}
// `floats`: a number that isn't whole is read as the fraction it is (a
// Float64's equations, L314); else the equations aren't a polynomial here.
function exactRoots(eqs: Eq[], floats = false): { x: string; roots: Algebraic[] } | null {
  const defs = new Map<string, Expr>(), constraints: [Expr, Expr][] = [];
  for (const e of eqs) {
    if (e.lhs.k === "var" && !defs.has(e.lhs.name!)) defs.set(e.lhs.name!, e.rhs);
    else constraints.push([e.lhs, e.rhs]);
  }
  if (!constraints.length) return null;
  let x: string | null = null;
  const seen = new Set<string>();
  // Each side as one polynomial over another: a fraction's divide makes
  // x / (x + 1) = 0.5 the roots of x − 0.5 · (x + 1). A root that makes a
  // divisor 0 is no answer, and the divide's own wait says so after.
  type Over = { top: QPoly; under: QPoly };
  const whole: QPoly = [[1n, 1n]];
  const polyOf = (e: Expr): Over | null => {
    if (e.k === "num") { const f = e.at ? Alg.asFraction(e.at) : Number.isInteger(e.v) ? [BigInt(e.v!), 1n] as Frac : floats && Number.isFinite(e.v) ? fractionOf(e.v!) : null; return f ? { top: [f], under: whole } : null; }
    if (e.k === "var") {
      const d = defs.get(e.name!);
      if (d && !seen.has(e.name!)) { seen.add(e.name!); const p = polyOf(d); seen.delete(e.name!); return p; }
      if (x !== null && x !== e.name) return null;
      x = e.name!;
      return { top: [[0n, 1n], [1n, 1n]], under: whole };
    }
    const ps = e.args!.map(polyOf);
    if (ps.some((p) => !p)) return null;
    const [a, b] = ps as Over[];
    const sum = (b: Over): Over => ({ top: qp.add(qp.mul(a.top, b.under), qp.mul(b.top, a.under)), under: qp.mul(a.under, b.under) });
    return e.f === "add" ? sum(b) : e.f === "sub" ? sum({ top: qp.neg(b.top), under: b.under }) : e.f === "mul" ? { top: qp.mul(a.top, b.top), under: qp.mul(a.under, b.under) }
      : e.f === "div" ? { top: qp.mul(a.top, b.under), under: qp.mul(a.under, b.top) } : e.f === "neg" ? { top: qp.neg(a.top), under: a.under } : null;
  };
  let p: QPoly | null = null;
  for (const [l, r] of constraints) {
    const a = polyOf(l), b = polyOf(r);
    if (!a || !b) return null;
    const d = qp.add(qp.mul(a.top, b.under), qp.neg(qp.mul(b.top, a.under)));
    while (d.length && d[d.length - 1][0] === 0n) d.pop();
    if (d.length > 1) { p = d; break; }
    if (d.length === 1) return { x: x ?? "?0", roots: [] }; // a constant that isn't 0: no answer
  }
  if (!p || x === null) return null;
  const den = p.reduce((m, [, d]) => (m * d) / gcdBig(m, d), 1n);
  return { x, roots: realRoots(p.map(([n, d]) => (n * den) / d)) };
}

// Equations that are linear over fractions, eliminated between (Gauss-Jordan)
// as CLP(Q) does its own (Holzbaur's clpqr): each row says what one unknown
// is in the others. `bent`: the equations that aren't linear. `never`: two of
// them can't both hold. `floats` as in exactRoots.
type Row = Map<string, Frac>; // "" is the constant; the row is 0
const timesFrac = (a: Frac, b: Frac) => lowest(a[0] * b[0], a[1] * b[1]);
const plusRow = (a: Row, b: Row, by: Frac): Row => {
  const out = new Map(a);
  for (const [x, c] of b) {
    const d = timesFrac(c, by), o = out.get(x) ?? [0n, 1n], sum = lowest(o[0] * d[1] + d[0] * o[1], o[1] * d[1]);
    if (sum[0] === 0n) out.delete(x); else out.set(x, sum);
  }
  return out;
};
const scaledRow = (a: Row, by: Frac) => plusRow(new Map(), a, by);
function straightened(eqs: Eq[], floats = false): { rows: { x: string; row: Row }[]; bent: Eq[]; never?: string } {
  const one: Frac = [1n, 1n], plus = plusRow, scaled = scaledRow;
  const constant = (a: Row): Frac | null => (a.size === 0 ? [0n, 1n] : a.size === 1 && a.has("") ? a.get("")! : null);
  const rowOf = (e: Expr): Row | null => {
    if (e.k === "num") { const f = e.at ? Alg.asFraction(e.at) : Number.isInteger(e.v) ? [BigInt(e.v!), 1n] as Frac : floats && Number.isFinite(e.v) ? fractionOf(e.v!) : null; return f && scaled(new Map([["", f]]), one); }
    if (e.k === "var") return new Map([[e.name!, one]]);
    const [a, b] = e.args!.map(rowOf);
    if (!a || (e.args!.length > 1 && !b)) return null;
    if (e.f === "neg") return scaled(a, [-1n, 1n]);
    if (e.f === "add" || e.f === "sub") return plus(a, b!, e.f === "add" ? one : [-1n, 1n]);
    const p = constant(a), q = b ? constant(b) : null;
    if (e.f === "mul") return q ? scaled(a, q) : p ? scaled(b!, p) : null;
    return e.f === "div" && q && q[0] !== 0n ? scaled(a, lowest(q[1], q[0])) : null;
  };
  const rows: { x: string; row: Row }[] = [], bent: Eq[] = [];
  for (const e of eqs) {
    const l = rowOf(e.lhs), r = rowOf(e.rhs);
    if (!l || !r) { bent.push(e); continue; }
    let row = plus(l, r, [-1n, 1n]);
    for (const p of rows) { const c = row.get(p.x); if (c) row = plus(row, p.row, [-c[0], c[1]]); }
    const x = [...row.keys()].find((k) => k !== "");
    if (x === undefined) { if (row.size) return { rows, bent, never: [...varsOf(e.lhs), ...varsOf(e.rhs)][0] ?? "?0" }; continue; }
    const c = row.get(x)!;
    row = scaled(row, lowest(c[1], c[0]));
    for (const p of rows) { const c = p.row.get(x); if (c) p.row = plus(p.row, row, [-c[0], c[1]]); }
    rows.push({ x, row });
  }
  return { rows, bent };
}
// How many unknowns the equations pin down in terms of the others, where all
// of them are linear.
const rankOf = (eqs: Eq[]): number | null => { const { rows, bent } = straightened(eqs, true); return bent.length ? null : rows.length; };

// Exact equations of several unknowns: x + y = 10 and x = 2 · y give y =
// 10/3. What isn't linear waits, then has the linear ones put into it:
// x² + y² = 25 and y = x − 1 is one polynomial of x. Null when that pins
// nothing down.
function eliminated(eqs: Eq[]): { x: string; roots: Algebraic[] } | null {
  const { rows, bent, never } = straightened(eqs);
  if (never !== undefined) return { x: never, roots: [] };
  for (const { x, row } of rows) if ([...row.keys()].every((k) => k === x || k === "")) { const c = row.get("") ?? [0n, 1n]; return { x, roots: [Alg.fraction(-c[0], c[1])] }; }
  if (!rows.length || !bent.length) return null;
  const num = (f: Frac): Expr => ({ k: "num", v: Number(f[0]) / Number(f[1]), at: Alg.fraction(f[0], f[1]) });
  const put = new Map(rows.map(({ x, row }) => [x, [...row].filter(([k]) => k !== x).map(([k, c]): Expr => (k === "" ? num([-c[0], c[1]]) : ecall("mul", num([-c[0], c[1]]), { k: "var", name: k }) as Expr)).reduce<Expr>((a, b) => ecall("add", a, b) as Expr, num([0n, 1n]))]));
  const into = (e: Expr): Expr => (e.k === "var" ? put.get(e.name!) ?? e : e.k === "call" ? { ...e, args: e.args!.map(into) } : e);
  return exactRoots(bent.map((e) => ({ ...e, lhs: into(e.lhs), rhs: into(e.rhs) })));
}
const gcdBig = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcdBig(b, a % b));

const showNumber = STD_IMPL[S.show] as (x: number) => string, showExactly = STD_IMPL[S.showExact] as (x: number) => string;

function wake(w: Wait, s: State): Goal | null {
  switch (w.k) {
    case "concat": {
      const a = walk(w.a, s), b = walk(w.b, s), c = walk(w.c, s);
      if (typeof a === "string" && typeof b === "string") return eq(w.c, a + b);
      if (typeof c !== "string") return null;
      const r = s.read, p = r && placeOf(r, c);
      if (typeof a === "string") {
        if (!c.startsWith(a)) { if (p !== undefined) expect(r!, p, JSON.stringify(a)); return failG; }
        if (p !== undefined) { reached(r!, p + a.length); place(r!, c.slice(a.length), p + a.length); }
        return eq(w.b, c.slice(a.length));
      }
      if (typeof b === "string") {
        if (!c.endsWith(b)) { if (p !== undefined) expect(r!, p + c.length, JSON.stringify(b)); return failG; }
        if (p !== undefined) place(r!, c.slice(0, c.length - b.length), p);
        return eq(w.a, c.slice(0, c.length - b.length));
      }
      // Every way to cut the text in two that the two sides could be: a
      // side that is itself a join with a known part, or a number shown,
      // rules most cuts out before any branch is made (in "1 22 333", the
      // front of `show(n) ++ " " ++ rest` must end in a space, and before
      // it must be a number). Without this, reading text back is quadratic
      // in branches.
      const front = fits(w.a, s, 2), back = fits(w.b, s, 2);
      const cuts: Goal[] = [];
      for (let i = 0; i <= c.length; i++) {
        const x = c.slice(0, i);
        if (front?.past?.(x)) break;
        // Text is code points: never cut between a surrogate pair's halves.
        if (i > 0 && i < c.length && isHighSurrogate(c.charCodeAt(i - 1)) && isLowSurrogate(c.charCodeAt(i))) continue;
        const y = c.slice(i);
        if ((!front || front(x)) && (!back || back(y))) {
          if (p !== undefined) { place(r!, x, p); place(r!, y, p + i); }
          cuts.push(conj(eq(w.a, x), eq(w.b, y)));
        }
      }
      return disj(...cuts);
    }
    case "show": {
      const n = walk(w.n, s), t = walk(w.s, s);
      if (typeof n === "number") return eq(w.s, w.as(n));
      if (typeof t !== "string") return null;
      // Read it back, and accept only the spelling show would produce.
      const x = Number(t);
      const ok = t.trim() === t && t !== "" && Number.isFinite(x) && w.as(x) === t;
      const p = s.read && placeOf(s.read, t);
      if (p !== undefined) { if (ok) reached(s.read!, p + t.length); else expect(s.read!, p, "a number"); }
      return ok ? eq(w.n, x) : failG;
    }
    case "test": {
      const xs = w.args.map((a) => ground(a, s));
      if (xs.some((x) => x === undefined)) return null;
      return w.f(...(xs as Value[])) ? succeed : failG;
    }
    case "compute": {
      const xs = w.args.map((a) => ground(a, s));
      if (xs.some((x) => x === undefined)) return null;
      return eq(w.out, fromValue(w.f(...(xs as Value[]))));
    }
    case "later": return w.ready(s) ? w.then : null;
    case "range": {
      const n = walk(w.n, s);
      if (typeof n === "number") return eq(w.out, list(Array.from({ length: Math.max(0, n) }, (_, i) => i)));
      // Once the list's length is known, so is n; then compare the items.
      let length = 0;
      for (let d = walk(w.out, s); ; d = walk((d as DataT).fields[1], s), length++) {
        if (d instanceof LVar) return null;
        if (!isData(d)) return failG;
        if (d.tag === NIL) break;
      }
      return conj(eq(w.n, length), wait(w));
    }
  }
}

// A quick test of which texts an unknown could turn out to be, from the
// constraint waiting to produce it (null: no idea, anything fits). Looks a
// couple of joins deep, never branches.
type Fits = ((text: string) => boolean) & { past?: (text: string) => boolean };
// `past(x)`: neither x nor any longer text starting with it fits, so a
// search for a cut can stop there (a number shown has no space in it, so
// in "1 22 333 …" the front of `show(n) ++ " " ++ rest` is never past the
// first space). Without it, each item read back tried every cut of the
// rest: quadratic in the text.
function fits(t: Term, s: State, depth: number): Fits | null {
  t = walk(t, s);
  if (typeof t === "string") { const k = t; return Object.assign((x: string) => x === k, { past: (x: string) => !k.startsWith(x) }); }
  if (!(t instanceof LVar) || depth === 0) return null;
  for (const w of everyWait(s)) {
    if (w.k === "show" && walk(w.s, s) === t) return Object.assign((x: string) => x.trim() === x && x !== "" && w.as(Number(x)) === x, { past: (x: string) => /\s/.test(x) });
    if (w.k !== "concat" || walk(w.c, s) !== t) continue;
    const a = walk(w.a, s), b = walk(w.b, s);
    if (typeof b === "string") {
      const f = fits(a, s, depth - 1);
      return Object.assign((x: string) => x.endsWith(b) && (!f || f(x.slice(0, x.length - b.length))), { past: (x: string) => x.length >= b.length && !!f?.past?.(x.slice(0, x.length - b.length)) });
    }
    if (typeof a === "string") {
      const f = fits(b, s, depth - 1);
      return Object.assign((x: string) => x.startsWith(a) && (!f || f(x.slice(a.length))), { past: (x: string) => (x.length < a.length ? !a.startsWith(x) : !x.startsWith(a) || !!f?.past?.(x.slice(a.length))) });
    }
    return null;
  }
  return null;
}

const list = (xs: Term[]): DataT => xs.reduceRight<DataT>((tail, x) => dataT(CONS, [x, tail]), dataT(NIL));

const wait = (w: Wait): Goal => (s) => settle({ ...s, waits: [...s.waits, w] });
// The waits of one call, which each say so.
const waits = (of: Id | Term, args: Term[], out: Term): typeof wait => { const asked = { of, args, out }; return (w) => wait({ asked, ...w }); };

// The rule a library type keeps for its values (L374), by its private
// constructor: the days a month has, the seconds one day has. A program
// builds one only with the library's functions, which check it; the
// search builds one where a value not yet known is taken apart, and
// keeps to the rule by these.
const whole = (v: unknown): v is number | bigint => (typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint");
const daysIn = (year: bigint, month: number): number => [31, year % 4n === 0n && (year % 100n !== 0n || year % 400n === 0n) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
// Its cases are modes.ts KEPT_TAGS, so a mode plan building one may fail.
const KEPT: Record<Id, (fields: unknown[]) => boolean> = {
  [DATE_V]: ([y, m, d]) => whole(y) && whole(m) && whole(d) && m >= 1 && m <= 12 && d >= 1 && Number(d) <= daysIn(BigInt(y), Number(m)),
  [TIME_OF_DAY_V]: ([n]) => whole(n) && n >= 0 && n < 86400,
  // Float32 (I412): a value one binary32 has, so `as float64(x) · 3.0 =
  // 1.0` finds none, as no Float32 times 3 is 1.
  [FLOAT32_VARIANT]: ([v]) => typeof v === "number" && Math.fround(v) === v,
  // Bytes (L375): each item a whole number from 0 to 255.
  [BYTES_V]: ([items]) => {
    let d: unknown = items;
    for (; isData(d) && d.tag === CONS; d = d.fields[1]) {
      const x: unknown = d.fields[0];
      if (!whole(x) || x < 0 || x > 255) return false;
    }
    return isData(d) && d.tag === NIL;
  },
};

// A goal over a map or a set that waits until there is one (L362): a
// search for a map from what it holds has no end, a map of any other keys
// besides.
const heldBy = (wait: (w: Wait) => Goal) => (holder: Term, text: string, go: Goal): Goal => (s) =>
  (walk(holder, s) instanceof LVar ? wait({ k: "later", text, on: [holder], ready: (st) => !(walk(holder, st) instanceof LVar), then: go })(s) : go(s));

// ---------------------------------------------------------------- the interpreter

export interface Options {
  // Answers taken as values (a solve, inverse): a list or text left open
  // past what the search fixed is its shortest (tailsTried). Without it an
  // open answer is listed open, with what is left of it.
  shortest?: boolean;
  // Called at every step that might repeat forever (unfolding a fold,
  // calling a recursive definition). Returning false ends the search there:
  // this is how `with fuel` bounds a backwards search.
  spend?: () => boolean;
  // Called at each settle (budgeted, below).
  work?: () => boolean;
  // The names generic `show` prints cases with; std's if not given.
  names?: Names;
  // What `random()` answers with, inside `seeded` (set by its reading below).
  random?: () => number;
  // Asked only whether a condition can hold (`decided`): what a for some in
  // it can't tell is then left open, and what holds it isn't settled.
  deciding?: { asks: number };
  // The schedules, when an interpreter inside this one (seeded, with fuel)
  // runs the same code.
  plans?: ReturnType<typeof analyzer>;
  // Told, when a function run backwards from a known text (its result)
  // finds no answer, how far the reading got (L70c; stuckReading words it).
  stuck?: (r: Reading) => void;
  // The program's check, when the caller has it (the editor does): the
  // search then doesn't check the whole program again first (I158).
  info?: ReturnType<typeof infer>;
  // How a value of a type with a Shown implementation shows (L205), the
  // evaluator's own, so `show any` inside a search shows as outside it.
  shown?: (v: Data) => string | undefined;
  // How compare orders a value of a type with an Ordered implementation
  // (L204g), the evaluator's own.
  ordered?: (x: Data, y: Data) => number | undefined;
  // Definitions' values already made, for the evaluator that known calls
  // are run with (run.ts Shared); read when the program's first search
  // makes that evaluator.
  shared?: Shared;
}

// One analyzer per program, brought up to date as nodes are added.
const analyzers = new WeakMap<Code, ReturnType<typeof analyzer>>();
function plansFor(code: Code, names?: Names): ReturnType<typeof analyzer> {
  let a = analyzers.get(code);
  if (!a) { a = analyzer(code, names as Record<Id, string> | undefined, { plansOnly: true }); analyzers.set(code, a); }
  return a;
}

// Fractions as (top, bottom) in lowest terms, the sign on top (int.ts).
type Q = [Int, Int];
const FRACTION_OPS = ["add fractions", "subtract fractions", "multiply fractions", "divide fractions", "negate fraction"] as const;
type FractionOp = (typeof FRACTION_OPS)[number];
const GRAMMAR_OPS = ["spaced", "optional parens"] as const;
type GrammarOp = (typeof GRAMMAR_OPS)[number];
// "(…)" whose first parenthesis closes at its last character.
const wrapped = (t: string): boolean => {
  if (t[0] !== "(" || t[t.length - 1] !== ")") return false;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    depth += t[i] === "(" ? 1 : t[i] === ")" ? -1 : 0;
    if (depth === 0 && i < t.length - 1) return false;
  }
  return depth === 0;
};
const isZero = (a: Q) => a[0] === 0;
const qAdd = ([p, q]: Q, [r, t]: Q): Q => lowestTerms(intAdd(intMul(p, t), intMul(r, q)), intMul(q, t));
const qNeg = ([p, q]: Q): Q => [intNeg(p), q];
const qMul = ([p, q]: Q, [r, t]: Q): Q => lowestTerms(intMul(p, r), intMul(q, t));
const qDiv = (a: Q, [r, t]: Q): Q | null => (r === 0 ? null : qMul(a, lowestTerms(t, r)));
// Side `at` of a fraction operation from the others (args, then out);
// with every side known, `at` is out, and it's checked. Null: no answer.
// "free": every value fits.
function solveFraction(op: FractionOp, at: number, xs: (Q | undefined)[]): Q | null | "free" {
  const [a, b, o] = xs as Q[];
  // a · b = o for the unknown factor x: x = o / k, and when k = 0 any x
  // gives 0.
  const factor = (k: Q, o: Q) => (isZero(k) ? (isZero(o) ? "free" : null) : qDiv(o, k));
  switch (op) {
    case "add fractions": return [() => qAdd(o, qNeg(b)), () => qAdd(o, qNeg(a)), () => qAdd(a, b)][at]();
    case "subtract fractions": return [() => qAdd(o, b), () => qAdd(a, qNeg(o)), () => qAdd(a, qNeg(b))][at]();
    case "negate fraction": return qNeg(xs[at === 0 ? 1 : 0]!);
    case "multiply fractions": return [() => factor(b, o), () => factor(a, o), () => qMul(a, b)][at]();
    // a ÷ b = o, and b isn't 0: a = o · b, b = a ÷ o. With a and o both 0
    // every b but 0 fits, and b stays unknown.
    case "divide fractions": return [() => (isZero(b) ? null : qMul(o, b)), () => (isZero(o) ? (isZero(a) ? "free" : null) : qDiv(a, o)), () => qDiv(a, b)][at]();
  }
}

// What interpreter() works out from the whole program before it runs: the
// program with its arithmetic resolved, and which type each variant is
// part of. Each is a pass over every node, the prelude's too, and a page
// that reads a slider with inverse(show, …) relates once per input, so a
// program's are kept (as equations.ts keeps its relations). Spacetime's
// sliders spent about 60 ms an input here.
// The search's budget ran out inside a call worked out forward.
class OutOfSteps extends Error {}
const prepared = new WeakMap<Code, { code: Code; owner: Map<Id, Id>; recursive: Map<Id, boolean>; runner?: ReturnType<typeof makeRunner> | null; info?: ReturnType<typeof infer>; spend?: () => boolean }>();

// The library's definitions a rule run backwards reads besides the one it
// runs (below: date year's dates made from day numbers, a text's reader
// for its writer and back, show decimals' reader). A program cut down to
// what main reaches (reached.ts: `ters run`, a compiled program's solver)
// has the one and not the other, and the rule was skipped: date year(x) =
// 2024 listed nothing (I427). Those are brought in from the library.
const COMPANIONS: [string, string[]][] = [
  ["date year", ["date of day number"]], ["instant at", ["date of day number", "time of seconds"]], ["json printed", ["json read"]],
  ["show decimals of fraction", ["read fraction"]], ["show decimals of algebraic", ["read algebraic"]],
  ...([["date text", "date read"], ["time text", "time read"], ["seconds of day", "time of seconds"], ["day number", "date of day number"], ["hex of", "bytes of hex"],
    ["base64 of", "bytes of base64"], ["utf8 of", "text of utf8"], ["instant text", "instant read"], ["duration text", "duration read"], ["csv printed", "csv rows"]] as const)
    .flatMap(([a, b]): [string, string[]][] => [[a, [b]], [b, [a]]]),
];
function withCompanions(code: Code): Code {
  const wanted = COMPANIONS.flatMap(([d, more]) => (preludeDef(d) && code.nodes[preludeDef(d)!] ? more.map(preludeDef) : [])).filter((d): d is Id => !!d && !code.nodes[d] && !!LIBRARY.code.nodes[d]);
  if (!wanted.length) return code;
  const extra = reachedFrom(LIBRARY.code, wanted), mine: Code["nodes"] = {};
  for (const id of nodeIds(extra.nodes)) if (!code.nodes[id]) mine[id] = extra.nodes[id];
  return { nodes: nodesOver(code.nodes, mine), defs: [...code.defs, ...extra.defs.filter((d) => !code.nodes[d])] };
}

export function interpreter(given: Code, opts: Options = {}) {
  let ready = prepared.get(given);
  if (!ready) {
    // The generic + resolved to each type's own first (arith.ts), as the
    // evaluator does; a program from the evaluator is resolved already.
    // A program known to be resolved (a runner's own, run.ts) isn't
    // scanned for what resolving does.
    const r = resolvedKnown(given, opts.info) ?? (needsResolving(given) ? resolvedFor(given, opts.info ?? infer(given), opts.names) : { code: given, info: opts.info });
    // A use with no body is read with its ports bound (L211e), and is as
    // resolved as the program it is made from.
    const code = withCompanions(filled(r.code));
    if (r.info) resolvedAlready(code, r.info);
    prepared.set(given, (ready = { code, info: r.info, owner: ownerOfTypeParts(code), recursive: new Map() }));
  }
  const code = ready.code;
  const nodes = code.nodes;
  const owner = ready.owner;
  const spend = opts.spend ?? (() => true);
  // How a value of a type with a Shown shows (a fraction as 5/2, L205c):
  // the caller's, or one worked out here. Compiled JavaScript's solve gave
  // none, so read number run backwards showed ratio(5, 1) (I439).
  let ownShown: ((v: Data) => string | undefined) | undefined | null = null;
  const shownBy = (): ((v: Data) => string | undefined) | undefined => opts.shown ?? (ownShown === null ? (ownShown = makeRunner(code, ready!.info ??= infer(code), { print: () => {} }).shown) : ownShown);
  // Which lambdas call themselves: kept with the program, as a solve on a
  // page's sound relates once a sample (C137d8).
  const recursive = ready.recursive;
  const fractionOps = new Map<Id, FractionOp>();
  for (const name of FRACTION_OPS) {
    const d = preludeDef(name), n = d ? nodes[d] : undefined;
    if (n?.kind === "def" && n.body) fractionOps.set(n.body, name);
  }
  // A fraction's whole power (L299n): its lambda.
  const powerDef = preludeDef("power of fraction"), powerNode = powerDef ? nodes[powerDef] : undefined;
  const fractionPower = powerNode?.kind === "def" ? powerNode.body : undefined;
  // A fraction's < (L316): its lambda.
  const lessDef = preludeDef("fraction less than"), lessNode = lessDef ? nodes[lessDef] : undefined;
  const fractionLess = lessNode?.kind === "def" ? lessNode.body : undefined;
  // mod at a fraction and at an Int (L326): their lambdas.
  const bodyOf = (name: string) => { const d = preludeDef(name), n = d ? nodes[d] : undefined; return n?.kind === "def" ? n.body : undefined; };
  const fractionMod = bodyOf("mod of fractions"), intMod = bodyOf("mod of ints");
  // Whether a function is a comparison of its two inputs: a number's <, or
  // that with its inputs turned round or under not, as >, <= and >= are.
  // Each type's copy of those is its own, so it is known by what it does.
  const comparisons = new Map<Id, boolean>([...(fractionLess ? [[fractionLess, true] as const] : [])]);
  const isComparison = (body: Id): boolean => {
    let is = comparisons.get(body);
    if (is === undefined) {
      const lam = nodes[body], params = lam?.kind === "lambda" ? lam.params : [];
      const refOf = (id: Id): Id | undefined => { const n = nodes[id]; return n?.kind === "ref" ? n.target : undefined; };
      let c = lam?.kind === "lambda" ? nodes[lam.body] : undefined;
      if (c && isCall(c) && refOf(c.fn) === S.not) c = nodes[c.args[0]];
      const less = c && isCall(c) ? refOf(c.fn) : undefined, t = less !== undefined ? nodes[less] : undefined;
      is = params.length === 2 && !!c && isCall(c) && c.args.length === 2 && c.args.every((a) => params.includes(refOf(a) ?? "")) &&
        (less === S.less || less === INT_OPS.less || (t?.kind === "def" && !!t.body && t.body === fractionLess));
      comparisons.set(body, is);
    }
    return is;
  };
  // reverse (L333): its lambda.
  const reverseDef = bodyOf("reverse");
  // reverse onto (L413): its lambda.
  const reverseOntoDef = bodyOf("reverse onto");
  // sort (L334): its lambda.
  const sortDef = bodyOf("sort");
  const sortByDef = bodyOf("sort by");
  // repeated (L335): its lambda.
  const repeatedDef = bodyOf("repeated");
  // after prefix (L341): its lambda.
  const afterPrefixDef = bodyOf("after prefix");
  // keep (L359d): its lambda.
  const keepDef = bodyOf("keep");
  // flat map (L359b): its lambda.
  const flatMapDef = bodyOf("flat map");
  // flatten (L391): its lambda.
  const flattenDef = bodyOf("flatten");
  // length (L359a): its lambda.
  const lengthDef = bodyOf("length");
  // item at (L342): its lambda.
  const itemAtDef = bodyOf("item at");
  // replace at (L356): its lambda.
  const replaceAtDef = bodyOf("replace at");
  // take and drop (L343): their lambdas.
  const takeDef = bodyOf("take"), dropDef = bodyOf("drop");
  // zipped (L344): its lambda.
  const zippedDef = bodyOf("zipped");
  // range from (L409): its lambda.
  const rangeFromDef = bodyOf("range from");
  // append, map and numbered (L405): their lambdas.
  const appendDef = bodyOf("append"), mapDef = bodyOf("map"), attemptDef = bodyOf("attempt"), numberedDef = bodyOf("numbered");
  // as map (L360): its lambda.
  const asMapDef = bodyOf("as map");
  // value at (L345): its lambda.
  const valueAtDef = bodyOf("value at");
  // has item (L346): its lambda.
  const hasItemDef = bodyOf("has item");
  // is digit and is letter (L355), with the characters each holds of.
  const kinds: [unknown, string][] = [[bodyOf("is digit"), "0123456789"], [bodyOf("is letter"), "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"]];
  // starts with and ends with (L347): their lambdas.
  const startsWithDef = bodyOf("starts with"), endsWithDef = bodyOf("ends with");
  // A text of a library type and its reader (L371): their lambdas, and
  // which texts the reader takes (it stops the program on any other).
  // The same for a number of one (L373): a time's seconds from midnight
  // and a date's day number, each with the function that makes the
  // value of it.
  const wholeNumber = (v: unknown): v is Int => (typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint");
  const written: { names: [string, string]; text: Id | null | undefined; read: Id | null | undefined; reads: (t: unknown) => boolean; whole?: (v: unknown) => boolean; readerOnly?: boolean }[] = [{
    names: ["date text", "date read"], text: bodyOf("date text"), read: bodyOf("date read"),
    reads: (t) => {
      const m = typeof t === "string" && /^((?!-0+-)-?\d{4,}|\+(?=0*[1-9]\d{4})\d+)-(\d\d)-(\d\d)$/.exec(t);
      if (!m) return false;
      const month = Number(m[2]), day = Number(m[3]);
      return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(BigInt(m[1]), month);
    },
  }, {
    // A time of day's (L372): hour:minute:second, two digits each.
    names: ["time text", "time read"], text: bodyOf("time text"), read: bodyOf("time read"),
    reads: (t) => { const m = typeof t === "string" && /^(\d\d):(\d\d):(\d\d)$/.exec(t); return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59 && Number(m[3]) <= 59; },
  }, {
    // A time of day is the seconds of one day, 0 to 86399.
    names: ["seconds of day", "time of seconds"], text: bodyOf("seconds of day"), read: bodyOf("time of seconds"),
    reads: (n) => wholeNumber(n) && BigInt(n) >= 0n && BigInt(n) < 86400n,
  }, {
    names: ["day number", "date of day number"], text: bodyOf("day number"), read: bodyOf("date of day number"), reads: wholeNumber,
  }, {
    // Bytes as text and back (L376): hex in pairs of digits, base64 in
    // fours with its padding, and UTF-8, which text of utf8 reads where
    // the bytes are a text's.
    names: ["hex of", "bytes of hex"], text: bodyOf("hex of"), read: bodyOf("bytes of hex"), reads: (t) => typeof t === "string" && /^([0-9a-fA-F]{2})*$/.test(t),
  }, {
    names: ["base64 of", "bytes of base64"], text: bodyOf("base64 of"), read: bodyOf("bytes of base64"),
    reads: (t) => typeof t === "string" && /^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(t),
  }, {
    names: ["utf8 of", "text of utf8"], text: bodyOf("utf8 of"), read: bodyOf("text of utf8"),
    reads: (b) => {
      if (!isData(b) || b.fields.length !== 1) return false;
      const items: number[] = [];
      let d: unknown = b.fields[0];
      for (; isData(d) && d.tag === CONS; d = d.fields[1]) items.push(Number(d.fields[0]));
      try { new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(items)); return true; } catch { return false; }
    },
  }, {
    // An instant's text and a duration's (L377): a date, T, a time and Z
    // as instant text writes them, and PT with whole hours, minutes and
    // seconds.
    names: ["instant text", "instant read"], text: bodyOf("instant text"), read: bodyOf("instant read"),
    reads: (t) => { const m = typeof t === "string" && /^(.*)T(.*)Z$/.exec(t); return !!m && written[0].reads(m[1]) && written[1].reads(m[2]); },
    // Their texts are of whole seconds.
    whole: (i) => isData(i) && i.fields.length === 1 && Number.isInteger(i.fields[0]),
  }, {
    names: ["duration text", "duration read"], text: bodyOf("duration text"), read: bodyOf("duration read"),
    reads: (t) => typeof t === "string" && /^-?PT(?=\d)(\d+H)?(\d+M)?(\d+S)?$/.test(t),
    whole: (d) => Number.isInteger(d),
  }, {
    // CSV's reader only (L380): csv printed runs backwards as its own
    // code. The text printed of the rows is checked by reading it, since
    // not every list of rows is one a text reads as (a last empty row).
    names: ["csv printed", "csv rows"], text: bodyOf("csv printed"), read: bodyOf("csv rows"), reads: () => false, readerOnly: true,
  }];
  // padded start and padded end (L369): their lambdas.
  const paddedDefs = [bodyOf("padded start"), bodyOf("padded end")];
  // contains text (L366): its lambda.
  const containsTextDef = bodyOf("contains text");
  // map size and set size (L362): their lambdas.
  const mapSizeDef = bodyOf("map size"), setSizeDef = bodyOf("set size");
  const asSetDef = bodyOf("as set");
  // What reads a set or a map whole (L363): their lambdas, and how many
  // of their inputs are the sets.
  const wholeReaders: [unknown, number][] = [[bodyOf("set difference"), 2], [bodyOf("set intersection"), 2], [bodyOf("smallest item"), 1], [bodyOf("largest item"), 1], [bodyOf("smallest key"), 1], [bodyOf("largest key"), 1]];
  // has key (L348): its lambda.
  const hasKeyDef = bodyOf("has key");
  // floor at a fraction and at an Algebraic, and round (L349): their
  // lambdas.
  const wholeDown = [bodyOf("floor of fraction"), bodyOf("floor of algebraic"), bodyOf("round")].filter((d) => d !== undefined);
  const roundDef = bodyOf("round");
  // The span said of an unknown, and saying one: a known fraction is
  // checked to be in it.
  const spanOf = (t: Term, s: State): Span | undefined => {
    const v = walk(t, s);
    if (!(v instanceof LVar)) return undefined;
    return s.spans?.findLast((sp) => { const w = walk(sp.v, s); return w instanceof LVar && w.n === v.n; });
  };
  const spanned = (t: Term, sp: SpanQ): Goal => (s) => {
    const v = walk(t, s);
    if (v instanceof LVar) return unit(rouse({ ...s, spans: [...(s.spans ?? []), { ...sp, v }] }, v.n));
    const g = ground(v, s);
    if (!isData(g) || g.tag !== ratioTag) return unit(s);
    return spanHas(sp, [BigInt(g.fields[0] as Int), BigInt(g.fields[1] as Int)]) ? unit(s) : null;
  };
  // ascii lowercase and ascii uppercase, with the letters each moves (from
  // lo to hi) and by how far (L354).
  const asciiCase: [unknown, string, string, number][] = [[bodyOf("ascii lowercase"), "A", "Z", 32], [bodyOf("ascii uppercase"), "a", "z", -32]];
  // read number at an exact fraction, an Int, a Float32 and an Algebraic
  // (L350): their lambdas.
  const readers = [bodyOf("read fraction"), bodyOf("read int"), bodyOf("read float32"), bodyOf("read algebraic")].filter((d) => d !== undefined);
  // show decimals at each number type, with the reader of its type
  // (L350; a Float64's is the builtin's and an Int's search needs no help,
  // so none here).
  const decimalsDefs: [Id | null | undefined, Id | null | undefined][] = [[bodyOf("show decimals of fraction"), bodyOf("read fraction")],
    [bodyOf("show decimals of algebraic"), bodyOf("read algebraic")], [bodyOf("show decimals"), null]];
  // whole part at an exact fraction and at an Algebraic (L351): their
  // lambdas, and the fraction a whole number is.
  const dividedOr = bodyOf("divided or");
  // merge maps (L387): its lambda.
  const mergeMapsDef = bodyOf("merge maps");
  // transposed (L390): its lambda.
  const transposedDef = bodyOf("transposed");
  // add item (L388): its lambda.
  const addItemDef = bodyOf("add item");
  // instant at (L386): its lambda, and the makers of its date and time.
  const dateYearDef = bodyOf("date year");
  // json printed and json read (L381): their lambdas.
  const jsonPrintedDef = bodyOf("json printed"), jsonReadDef = bodyOf("json read");
  const instantAtDef = bodyOf("instant at"), dateOfDayNumber = bodyOf("date of day number"), timeOfSeconds = bodyOf("time of seconds");
  const wholeOfFraction = bodyOf("whole part of fraction"), wholeOfAlgebraic = bodyOf("whole part of algebraic");
  // copies (L340): its lambda.
  const copiesDef = bodyOf("copies");
  // copies onto (L412): its lambda.
  const copiesOntoDef = bodyOf("copies onto");
  // Rational's case (L207f2), so this file names no number type of the
  // library's.
  const ratio = fractionCase(code)?.variant;
  if (ratio) ratioTag = ratio;
  // The grammar pieces (L70a), by their definitions' bodies.
  const grammarOps = new Map<Id, GrammarOp>();
  for (const name of GRAMMAR_OPS) {
    const d = preludeDef(name), n = d ? nodes[d] : undefined;
    if (n?.kind === "def" && n.body) grammarOps.set(n.body, name);
  }
  const isRecursive = (lambda: Id) => {
    if (!recursive.has(lambda)) {
      const def = code.defs.find((d) => (nodes[d] as NodeOf<"def">).body === lambda);
      recursive.set(lambda, !!def && dependencies(code, def).includes(def));
    }
    return recursive.get(lambda)!;
  };
  // A point where the search may go on forever: suspend (for fairness) and
  // spend fuel.
  // While a call is tabled (below), every step also spends from its budget.
  // A search cut short by fuel while tabling isn't kept either (starved).
  let budget: number | null = null, starved = false;
  const spent = () => (budget === null || --budget >= 0) && (spend() || ((starved = budget !== null), false));
  const step = (g: Goal): Goal => (s) => () => (spent() ? g(s) : null);
  // Tabling (L70b): a recursive call whose result is a known text and
  // whose inputs are each known or not yet anything is searched once, on
  // its own, for all its answers, and kept: a grammar printer read
  // backwards asks for the same piece of text again from every way of
  // cutting the text around it, and without this that is exponential.
  // Kept only when the search ends within its budget with every answer
  // known; otherwise the call is searched as usual. Prior art: tabling in
  // XSB Prolog (Tamaki and Sato's OLDT resolution, 1986) and packrat
  // parsing's memo (Ford, 2002).
  // A call reached again with the same text and inputs while it is being
  // tabled (left recursion through an empty piece) gets the answers found
  // so far, and the table is searched again until no new answer comes
  // (a least fixed point, as SLG resolution computes). A table that used
  // another's answers so far isn't kept, since they may grow.
  type Table = { answers: Term[][] | null; running: boolean; hit: boolean; leaned: boolean };
  const tables = new Map<string, Table>();
  const running: Table[] = [];
  const TABLE_BUDGET = 200_000, PASSES = 5;
  function tabled(c: Closure, args: Term[], out: Term, s: State): Stream | undefined {
    const text = walk(out, s);
    if (typeof text !== "string" || !isRecursive(c.lambda) || !known(c, s)) return undefined;
    const now = args.map((a) => walk(a, s));
    const open = now.map((a, i) => (a instanceof LVar ? i : -1)).filter((i) => i >= 0);
    if (!open.length || new Set(now.filter((a) => a instanceof LVar)).size !== open.length) return undefined;
    if (now.some((a) => !(a instanceof LVar) && !known(a, s))) return undefined;
    const key = `${c.lambda}\u0000${text}\u0000${now.map((a) => (a instanceof LVar ? "?" : showTerm(deep(a, s)))).join("\u0000")}`;
    const answer = (found: Term[][]) => disj(...found.map((vals) => conj(...open.map((i, j) => eq(args[i], vals[j])))))(s);
    let table = tables.get(key);
    if (table?.running) {
      table.hit = true;
      for (const t of running.slice(running.indexOf(table) + 1)) t.leaned = true;
      return answer(table.answers ?? []);
    }
    if (!table) {
      table = { answers: [], running: true, hit: false, leaned: false };
      tables.set(key, table);
      running.push(table);
      const outer = budget;
      if (budget === null) { budget = TABLE_BUDGET; starved = false; }
      let whole = true;
      for (let pass = 0; whole; pass++) {
        table.hit = false;
        const [vs, s0] = freshVars({ sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work, read: s.read }, open.length);
        const inner = now.map((a, i) => (a instanceof LVar ? vs[open.indexOf(i)] : deep(a, s)));
        const found: Term[][] = [], seen = new Set<string>();
        // Its plan is made for what is known now, whatever the caller planned.
        for (const t of pull(invoke(c, inner, text)(s0))) {
          const got = vs.map((v) => ground(v, t));
          if (t.waits.length || t.asleep?.waits || got.some((g) => g === undefined)) { whole = false; break; }
          const shown = got.map((g) => showTerm(g!)).join("\u0000");
          if (!seen.has(shown)) { seen.add(shown); found.push(got as Term[]); }
        }
        const grew = found.length > table.answers!.length;
        table.answers = found;
        if (!table.hit || !grew) break;
        if (pass === PASSES - 1) whole = false;
      }
      if ((budget !== null && budget < 0) || starved) whole = false;
      budget = outer === null ? null : budget;
      running.pop();
      table.running = false;
      if (!whole) table.answers = null;
      const kept = table.answers;
      if (table.leaned) tables.delete(key);
      if (!kept) return undefined;
      return answer(kept);
    }
    return table.answers ? answer(table.answers) : undefined;
  }
  // Values defined once, worked out once (refGoal): null when they can't be.
  const constants = new Map<Id, Term | null>();

  const variantsOf = (variant: Id): Id[] => {
    const def = owner.get(variant)!;
    return (nodes[(nodes[def] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants;
  };
  const fieldCount = (variant: Id) => (nodes[variant] as NodeOf<"variant">).fields.length;

  // The schedule (modes.ts, MODES.md): for a function in a mode, the order
  // its goals run in, decided before the search starts. A body runs in a
  // frame, one logic variable per slot (a node's value or a binder's: a
  // ref and its binder, a let's parameter and its argument, a let and its
  // body share one). Each goal below is one node's relation over its
  // slots, the same whichever way it runs; the plan says when it runs.
  // What the plan can't decide (a call of a function only known then) is
  // decided here, from what's known when it's reached.
  const plans = opts.plans ?? plansFor(code, opts.names);
  const slot = plans.slot;
  type Frame = Map<Id, Term>;
  const sl = (f: Frame, id: Id): Term => {
    const t = f.get(slot(id));
    if (t === undefined) throw new NotInvertible("a variable is used outside its scope");
    return t;
  };

  // The binders a lambda uses from outside itself.
  const lamFree = new Map<Id, Id[]>();
  const freeBinders = (lam: Id): Id[] => {
    let out = lamFree.get(lam);
    if (!out) {
      const inside = new Set(subtree(code, lam));
      out = [...new Set(subtree(code, lam).flatMap((x) => {
        const n = nodes[x];
        return n.kind === "ref" && nodes[n.target]?.kind === "binder" && !inside.has(n.target) ? [n.target] : [];
      }))];
      lamFree.set(lam, out);
    }
    return out;
  };

  // The slots a body has of its own, not going into the functions written
  // in it (each call of one gets its own frame), and the binders it uses
  // from outside.
  const owned = new Map<string, { own: Id[]; outside: Id[] }>();
  function slotsOf(key: string, starts: Id[]) {
    let hit = owned.get(key);
    if (hit) return hit;
    const roots = new Set<Id>(), inside = new Set<Id>(), used = new Set<Id>();
    const visit = (id: Id) => {
      const n = nodes[id];
      if (!n) return;
      roots.add(slot(id));
      switch (n.kind) {
        case "binder": inside.add(id); return;
        case "ref": if (nodes[n.target]?.kind === "binder") used.add(n.target); return;
        case "lambda": for (const b of freeBinders(id)) used.add(b); return;
        case "call":
          if (isCall(n) && plans.isLet(n)) {
            const lam = nodes[n.fn] as NodeOf<"lambda">;
            n.args.forEach(visit);
            lam.params.forEach(visit);
            visit(lam.body);
            return;
          }
      }
      children(n).forEach(visit);
    };
    starts.forEach(visit);
    const outside = [...used].filter((b) => !inside.has(b));
    const theirs = new Set(outside.map(slot));
    hit = { own: [...roots].filter((r) => !theirs.has(r)), outside };
    owned.set(key, hit);
    return hit;
  }

  // A new frame: its own slots fresh, what it uses from outside from
  // `outer`, and each port tied to what's passed in.
  function framed(key: string, starts: Id[], outer: (b: Id) => Term | undefined, ports: [Id, Term][], then: (f: Frame) => Goal): Goal {
    return (s0) => {
      const { own, outside } = slotsOf(key, starts);
      const [vs, s] = freshVars(s0, own.length);
      const f: Frame = new Map(own.map((r, i) => [r, vs[i]]));
      const set = new Set<Id>();
      for (const b of outside) {
        const t = outer(b);
        if (t === undefined) throw new NotInvertible("a variable is used outside its scope");
        f.set(slot(b), t);
        set.add(slot(b));
      }
      const ties: Goal[] = [];
      for (const [id, t] of ports) {
        const r = slot(id);
        if (set.has(r)) ties.push(eq(f.get(r)!, t));
        else { set.add(r); f.set(r, t); }
      }
      return conj(...ties, then(f))(s);
    };
  }

  // The mode a call runs in when the plan couldn't say: what's known now.
  const fnOf = (t: Term): Fn | null => {
    if (typeof t !== "object" || t instanceof LVar || isData(t)) return null;
    if (t.k === "closure") return t.gradient ? null : { k: "lambda", id: t.lambda };
    if (t.k === "outside") return null;
    const k = nodes[t.id]?.kind;
    return k === "builtin" || k === "variant" || k === "field" ? { k, id: t.id } : null;
  };
  const modeNow = (args: Term[], out: Term, s: State): Mode => ({
    known: [...args.flatMap((a, i) => (known(a, s) ? [String(i)] : [])), ...(known(out, s) ? ["out"] : [])],
    spec: args.flatMap((a, i): [number, Fn][] => { const g = fnOf(walk(a, s)); return g ? [[i, g]] : []; }),
  });

  function invoke(c: Closure, args: Term[], out: Term, mode?: Mode): Goal {
    plans.fresh(c.lambda);
    const lam = nodes[c.lambda] as NodeOf<"lambda">;
    return framed(c.lambda, [...lam.params, lam.body], (b) => (c.env.has(b) ? fromValue(c.env.get(b)) : undefined),
      [...lam.params.map((p, i): [Id, Term] => [p, args[i]]), [lam.body, out]],
      (f) => (s) => runPlan(plans.planOf({ k: "lambda", id: c.lambda }, mode ?? modeNow(args, out, s)), f)(s));
  }

  // Whether a function only carries a parameter into the value it makes:
  // every use of it is an input of a construction, the function's own
  // value, or an input another definition only carries. (Asked again
  // while being worked out, it holds: a walk passes its item on to itself.)
  const carriedKept = new Map<string, boolean>();
  function carried(lam: Id, i: number): boolean {
    const key = `${lam} ${i}`, kept = carriedKept.get(key);
    if (kept !== undefined) return kept;
    carriedKept.set(key, true);
    const l = nodes[lam] as NodeOf<"lambda">, b = l.params[i];
    const isIt = (id: Id) => { const n = nodes[id]; return n?.kind === "ref" && n.target === b; };
    let ok = true;
    for (const x of subtree(code, lam)) {
      const n = nodes[x];
      if (!children(n).some(isIt)) continue;
      if (n.kind === "lambda" || n.kind === "arm") { if (!isIt(n.body) || children(n).filter(isIt).length > 1) ok = false; }
      else if (n.kind === "call" && n.args) {
        const h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
        if (isIt(n.fn)) ok = false;
        else if (h.kind === "lambda") { if (!n.args.every((a, j) => !isIt(a) || carried(h.id, j))) ok = false; }
        else if (t?.kind === "variant" || (h.kind === "ref" && h.target === S.listOf)) { /* built into a value */ }
        else if (t?.kind === "def" && t.body && nodes[t.body].kind === "lambda") { const inner = t.body; if (!n.args.every((a, j) => !isIt(a) || carried(inner, j))) ok = false; }
        else ok = false;
      } else ok = false;
      if (!ok) break;
    }
    carriedKept.set(key, ok);
    return ok;
  }

  function runPlan(p: Plan, f: Frame): Goal {
    // A value built from its parts, or taken apart into them, is those
    // parts whether or not they are known yet, so it goes first (L357):
    // the plan, which knows a value only whole, put all pass([x], test)
    // before the list [x] was made, and searched for a list without end.
    const built = (e: Exec) => e.k === "case" || (e.k === "call" && isConstruction(e.node));
    // flatten goes next (L391): it only waits for its lists' shape, and
    // the plan put what reads its answer before it (`sum(flatten([[1, x],
    // [3, 4]])) = 10` searched for the list to sum without end).
    // It goes before the first other call, after what is given.
    const shaped = (e: Exec) => e.k === "call" && isFlatten(e.node);
    // A function written in place goes first too (L400): it is made from
    // what it reads whether or not that is known, and the plan, finding
    // sum(map([1], (y) => y + x)) = 9's function from map's answer, put
    // it last, so map ran with no function and sum searched for its list
    // without end. So does one the plan has waiting (L402): a closure
    // is bound at once whatever the plan says, and placed last,
    // sum(keep([1, 2, 3, 4], (y) => x < y)) = 7 searched without end.
    const written = (e: Exec) => e.k === "closure";
    const rest = p.steps.filter((e) => !built(e) && !shaped(e) && !written(e)), at = rest.findIndex((e) => e.k !== "given" && e.k !== "closure" && e.k !== "same");
    // What reads a value another call of the plan makes waits for it
    // (L392), where that call has something of its inputs to make it
    // from: the plan, running backwards from the answer, put sum before
    // take in sum(take([1, x, 3], 2)) = 3, and sum searched for its list
    // without end.
    const makers = new Map<Term, Term[]>();
    for (const e of p.steps) if (e.k === "call" && !built(e)) { const n = nodes[e.node] as Call; makers.set(sl(f, n.id), n.args.map((a) => sl(f, a))); }
    // A range is made from its count alone (L395), so what reads it waits
    // for it whether or not the count is there: sum(range(x)) = 6 searched
    // for a list to sum without end. So are copies (L395b), from their
    // count and an item they only carry.
    // So is range from (L409): sum(range from(2, x)) = 9 searched too.
    const counted = new Set<Term>();
    for (const e of p.steps) if (e.k === "call" && !built(e)) {
      const n = nodes[e.node] as Call, h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
      if ((h.kind === "ref" && h.target === INT_OPS.range) || (t?.kind === "def" && !!t.body && (t.body === copiesDef || t.body === rangeFromDef))) counted.add(sl(f, n.id));
    }
    // take and drop of a list are made from the list alone (L398): their
    // rule lists each count a list of known length can take, so what reads
    // them waits: sum(drop(range(5), x)) = 9 searched without end. So
    // are item at and replace at (L408), whose rule lists each place in
    // the list: sum(replace at(range(3), x, 9)) = 11 searched too. Each
    // with the place of its count, which need not be made.
    const cut = new Map<Term, number>();
    for (const e of p.steps) if (e.k === "call" && !built(e)) {
      const n = nodes[e.node] as Call, h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
      if (t?.kind === "def" && !!t.body && (((t.body === takeDef || t.body === dropDef) && n.args.length === 2) || ((t.body === itemAtDef || t.body === replaceAtDef) && n.args.length === 3))) cut.set(sl(f, n.id), 1);
    }
    // Nor does a maker need an input it only carries into what it makes
    // (L396): added at end([1, 2], x) is [1, 2, x] whatever x is.
    const carries = new Map<Term, boolean[]>();
    for (const e of p.steps) if (e.k === "call" && !built(e)) {
      const n = nodes[e.node] as Call, h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined, lam = t?.kind === "def" && t.body ? nodes[t.body] : undefined;
      if (lam?.kind === "lambda" && lam.params.length === n.args.length) carries.set(sl(f, n.id), n.args.map((_, i) => carried(lam.id, i)));
    }
    const reading = (e: Exec, g: Goal): Goal => {
      // (A builtin waits on its own for what it needs. Not flatten (L401):
      // with its answer's length known it searched for lists of lists
      // that make it, where copies would make its list.)
      if (e.k !== "call" || built(e) || (isBuiltinCall(e.node) && !isFlatten(e.node))) return g;
      const from = (nodes[e.node] as Call).args.map((a) => sl(f, a)).filter((a) => makers.has(a));
      if (!from.length) return g;
      // Something of each of its inputs is there, or will be made so.
      const made = (a: Term, s: State, deep = 0): boolean => !(walk(a, s) instanceof LVar) || counted.has(a) || (deep < 20 && cut.has(a) && !!makers.get(a)?.every((i, at) => at === cut.get(a) || made(i, s, deep + 1) || !!carries.get(a)?.[at])) || (deep < 20 && !!makers.get(a)?.every((i, at) => made(i, s, deep + 1) || !!carries.get(a)?.[at]) && !!makers.get(a)?.some((i) => made(i, s, deep + 1)));
      // Nor does a call whose input its answer gives, one list or a few
      // (L403), wait once its answer is there: reverse(range(x)) = [2, 1,
      // 0] waited for range, and range for its count. So do append, map
      // and numbered (L405), whose answer fixes their list's length, and
      // drop with its count there and zipped with its other list (L406):
      // drop(range(x), 1) = [1, 2] listed nothing.
      const n = nodes[e.node] as Call, h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined, body = t?.kind === "def" ? t.body : undefined;
      const ins = n.args.map((a) => sl(f, a)), answer = sl(f, n.id), there = (a: Term, s: State) => !(walk(a, s) instanceof LVar);
      // A comparison waits on its own, as a builtin does (L436): >, <= and
      // >= are functions of <.
      if (body && isComparison(body)) return g;
      const undone = (s: State) => !!body && (((body === reverseDef || body === sortDef || body === numberedDef) && ins.length === 1) || ((body === appendDef || body === mapDef) && ins.length === 2)
        || (body === dropDef && ins.length === 2 && there(ins[1], s)) || (body === zippedDef && ins.length === 2 && ins.some((a) => there(a, s))));
      const ready = (s: State) => from.every((a) => there(a, s)) || (there(answer, s) && undone(s));
      return (s) => (ready(s) || !from.every((a) => made(a, s)) ? g(s) : wait({ k: "later", text: "a call waiting for its input to be made", asked: askedOf(e, f), on: from, ready, then: g })(s));
    };
    const goals = [...p.steps.filter(written), ...p.steps.filter(built), ...rest.slice(0, at < 0 ? rest.length : at), ...p.steps.filter(shaped), ...rest.slice(at < 0 ? rest.length : at)].map((e) => reading(e, exec(e, f)));
    if (p.branch) goals.push(choose(p.branch, f));
    return conj(...goals);
  }

  function exec(e: Exec, f: Frame): Goal {
    // A goal the mode never got to: it waits for what it needs.
    // A builtin waits on its own for what it needs, so it goes in as it is.
    // Nor does a value built from its parts wait for them (L360), nor a
    // field read off a record nothing is known of (L424a): it has one case,
    // so it is that case with its fields unknown, and p.first + p.second =
    // 10 is an equation on them. It waited for the record, so inverse of a
    // function of two inputs, (x, y) ↦ x + y = 10 and x = 2 · y, listed
    // nothing where a solve on it gives its one answer.
    if (e.waits && (e.k === "call" && !isBuiltinCall(e.node) && !isConstruction(e.node) && !isFieldRead(e.node) || e.k === "solve" || e.k === "unfold")) {
      // When it runs, it runs in the mode it's in then.
      const g = exec({ ...e, waits: undefined, ...("callee" in e ? { callee: undefined } : {}) }, f);
      const ready = needs(e, f);
      const later = wait({ k: "later", text: waitText(e), asked: askedOf(e, f), ready, then: g, on: reads(e, f) });
      // One of a function that only answers, the same as one made before
      // on these inputs, is that one's answer (I418).
      const n = e.k === "call" ? nodes[e.node] as Call : undefined, head = n && nodes[n.fn], target = head?.kind === "ref" ? head.target : undefined;
      if (!n || !target || !answersOnly(target)) return later;
      const args = n.args.map((a) => sl(f, a)), out = sl(f, n.id);
      return (s) => {
        const m = madeBefore(target, args, out, s);
        return m ? eq(out, m.out)(s) : later({ ...s, made: { fn: target, args, out, next: s.made } });
      };
    }
    switch (e.k) {
      case "given": {
        const n = nodes[e.node];
        if (n.kind === "lit") return eq(sl(f, e.node), n.of === INT ? intLit(n.value) as Term : n.value);
        return refGoal((n as NodeOf<"ref">).target, sl(f, e.node));
      }
      case "closure": {
        const env: Env = new Map();
        for (const b of freeBinders(e.node)) env.set(b, sl(f, b));
        return eq(sl(f, e.node), { k: "closure", lambda: e.node, env });
      }
      case "call": return callGoal(nodes[e.node] as Call, f, e.callee);
      case "same": return e.a === e.b ? succeed : eq(sl(f, e.a), sl(f, e.b));
      case "case": return built(sl(f, e.value), dataT(e.variant, e.binds.map((b) => sl(f, b))));
      case "unfold": return unfoldGoal(e, f);
      case "solve": return solveGoal(nodes[e.node] as Use, f, e.callee);
      case "hole": return () => { throw new NotInvertible("the program has a hole here"); };
    }
  }

  const isConstruction = (id: Id) => {
    const h = nodes[(nodes[id] as Call).fn];
    return h.kind === "ref" && (nodes[h.target]?.kind === "variant" || h.target === S.listOf);
  };
  // A record's field read by name; not an interface's operation, which is
  // a field too but runs its implementation.
  const isFieldRead = (id: Id) => {
    const h = nodes[(nodes[id] as Call).fn];
    if (h.kind !== "ref" || nodes[h.target]?.kind !== "field") return false;
    const td = nodes[(nodes[owner.get(h.target) ?? ""] as NodeOf<"def"> | undefined)?.body ?? ""] as NodeOf<"typedef"> | undefined;
    return !!td && !td.interface && td.variants.length === 1;
  };
  // So does a fraction operation (fractionGoal), and with its inputs
  // unknown it is an equation as Int's are (L299j).
  const isFlatten = (id: Id) => {
    const h = nodes[(nodes[id] as Call).fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
    return t?.kind === "def" && !!t.body && t.body === flattenDef;
  };
  const isBuiltinCall = (id: Id) => {
    const h = nodes[(nodes[id] as Call).fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
    return t?.kind === "builtin" || (t?.kind === "def" && !!t.body && (fractionOps.has(t.body) || t.body === fractionPower || t.body === lengthDef || t.body === flattenDef || t.body === asMapDef || t.body === asSetDef || t.body === mapSizeDef || t.body === setSizeDef));
  };

  // What a waiting goal needs: a call its inputs or its value, a solve
  // what it's given, a fold one level down its part or its result.
  function needs(e: Exec, f: Frame): (s: State) => boolean {
    if (e.k === "call") {
      const n = nodes[e.node] as Call;
      const ins = n.args.map((a) => sl(f, a)), out = sl(f, n.id);
      // A function that doesn't call itself runs once something of its
      // inputs or its value is known (L379): its body is so many steps
      // and no more, each waiting for what it needs. Waiting for all of
      // an input, front of(queue of([x, 2])) = 1 listed nothing: the
      // queue of a list with an unknown item was never made.
      const h = nodes[n.fn], t = h.kind === "ref" ? nodes[h.target] : undefined;
      const open = t?.kind === "def" && !!t.body && nodes[t.body]?.kind === "lambda" && !isRecursive(t.body);
      // Or its value is said to be between two fractions (as fraction's, at
      // the spans).
      return (s) => ins.every((t) => known(t, s)) || known(out, s) || (open && (ins.some((t) => !(walk(t, s) instanceof LVar)) || !(walk(out, s) instanceof LVar) || !!spanOf(out, s)));
    }
    if (e.k === "solve") {
      const ins = Object.values((nodes[e.node] as Use).given).map((x) => sl(f, x));
      return (s) => ins.every((t) => known(t, s));
    }
    if (e.k === "unfold") { const p = sl(f, e.part), r = sl(f, e.result); return (s) => known(p, s) || known(r, s); }
    return () => true;
  }
  // What needs reads.
  function reads(e: Exec, f: Frame): Term[] | undefined {
    if (e.k === "call") { const n = nodes[e.node] as Call; return [...n.args.map((a) => sl(f, a)), sl(f, n.id)]; }
    if (e.k === "solve") return Object.values((nodes[e.node] as Use).given).map((x) => sl(f, x));
    if (e.k === "unfold") return [sl(f, e.part), sl(f, e.result)];
    return undefined;
  }
  const askedOf = (e: Exec, f: Frame): Asked | undefined => {
    if (e.k === "unfold") return { of: "fold", args: [sl(f, e.part)], out: sl(f, e.result) };
    if (e.k === "solve") { const n = nodes[e.node] as Use, [b] = Object.values(bindsOf(n)); return { of: useTarget(nodes, n), args: Object.values(n.given).map((x) => sl(f, x)), out: b ? sl(f, b) : boolT(true) }; }
    if (e.k !== "call") return undefined;
    const n = nodes[e.node] as Call, h = nodes[n.fn], to = h.kind === "ref" ? nodes[h.target] : undefined;
    return { of: h.kind === "ref" && to && to.kind !== "binder" ? h.target : sl(f, n.fn), args: n.args.map((a) => sl(f, a)), out: sl(f, n.id) };
  };
  const waitText = (e: Exec): string => {
    if (e.k === "call") { const h = nodes[(nodes[e.node] as Call).fn]; return h.kind === "ref" ? opts.names?.[h.target] ?? stdNames[h.target] ?? "call" : "call"; }
    return e.k === "solve" ? "solve" : "fold";
  };

  function refGoal(target: Id, out: Term): Goal {
    const t = nodes[target];
    switch (t.kind) {
      case "def": {
        const body = nodes[t.body!];
        if (body.kind === "lambda") return eq(out, { k: "closure", lambda: body.id, env: new Map() });
        // A value defined once: its body, in a frame of its own.
        const value = (o: Term): Goal => framed(body.id, [body.id], () => undefined, [[body.id, o]], (f) => (s) => runPlan(plans.planOfValue(target, known(o, s)), f)(s));
        // Worked out once per search when it has exactly one answer with
        // nothing unknown in it (C83: an algebra's table, built from its
        // signature, is otherwise built again at each use: the ray
        // marcher's PGA motor ran out of steps).
        if (!constants.has(target)) {
          constants.set(target, null);
          let found: Term | null = null, answers = 0;
          try {
            const [[x], s1] = freshVars({ sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work }, 1);
            for (const st of pull(value(x)(s1))) {
              const g = everyEq(st).length || everyWait(st).length ? undefined : ground(x, st);
              if (!g || ++answers > 1) { found = null; break; }
              found = g;
            }
          } catch (e) { if (!(e instanceof NotInvertible)) throw e; found = null; }
          constants.set(target, found);
        }
        const c = constants.get(target);
        return c ? eq(out, c) : value(out);
      }
      case "builtin": return eq(out, { k: "prim", id: target });
      case "variant": return eq(out, t.fields.length ? { k: "prim", id: target } : dataT(target));
      case "field": return eq(out, { k: "prim", id: target });
      default: throw new NotInvertible(`can't refer to a ${t.kind}`);
    }
  }

  function callGoal(n: Call, f: Frame, callee?: Mode): Goal {
    const args = n.args.map((a) => sl(f, a)), out = sl(f, n.id), fn = sl(f, n.fn);
    const head = nodes[n.fn];
    const applyG: Goal = (s) => apply(walk(fn, s), args, out, callee)(s);
    // show of anything (typed text's show since L299i) is the number's own
    // show where its input's type is a number's, so it reads back as that
    // does: a printer run backwards is still a parser.
    if (head.kind === "ref" && head.target === SHOW_ANY && args.length === 1) {
      const info = (ready!.info ??= infer(code)), t = info.subst.zonk(info.typeOf.get(n.args[0]) ?? { t: "var", v: -1 });
      const own = t.t !== "con" ? null : t.id === NUMBER ? S.show : t.id === INT ? INT_OPS.show : null;
      if (own) return builtin(own, args, out);
      if (t.t === "con" && ratioTag !== undefined && t.id === fractionCase(code)?.type) {
        return (s) => {
          const text = walk(out, s);
          if (known(args[0], s) || typeof text !== "string") return applyG(s);
          const read = fractionRead(text);
          return read ? eq(args[0], read)(s) : null;
        };
      }
      // Inside a generic definition the input's type is open, so the text
      // is read as a written number would be (I438, Ersagun 12-12): whole
      // digits an Int, a decimal or fraction exact. The answer is checked
      // against the caller's type where it comes out (relate's `fit`).
      if (t.t === "var") {
        return (s) => {
          const text = walk(out, s);
          if (known(args[0], s) || typeof text !== "string") return applyG(s);
          const read = literalRead(text);
          return read !== null ? eq(args[0], read)(s) : applyG(s);
        };
      }
    }
    // A function named here: its value is known before anything runs.
    if (head.kind === "ref" && nodes[head.target]?.kind !== "binder") return conj(refGoal(head.target, fn), applyG);
    return applyG;
  }

  // A choice of arms (a match, or a fold's first level). The value
  // examined known: its arm. Else each arm is a branch.
  // A value taken apart as a case with these parts. One of a library
  // type built here, the value not yet known, is kept to the type's rule
  // (L374) once its parts are known: taking a date apart and asking for
  // (2026, 2, 30) built a 30th of February.
  function built(v: Term, made: DataT): Goal {
    const rule = KEPT[made.tag];
    if (!rule) return eq(v, made);
    const holds: Goal = (s) => (rule(made.fields.map((x) => deep(x, s))) ? succeed(s) : null);
    const kept = wait({ k: "later", text: "the type's rule", asked: { made }, on: [made], ready: (s) => known(made, s), then: made.tag === FLOAT32_VARIANT ? beside32(made.fields[0], holds) : holds });
    // Bytes whose count is known and some items not: each item is a byte,
    // tried from 0 to 255 at the end where nothing else pins it, so byte
    // count(x) = 1 lists bytes([0]) to bytes([255]).
    const items = made.tag === BYTES_V ? made.fields[0] : undefined;
    const each: Goal | undefined = items === undefined ? undefined : wait({ k: "later", text: "the bytes' count", asked: { made }, on: [items], ready: (s) => !!spine(items, s), then: (s) => {
      let st: State | null = s;
      for (const x of spine(items, s)!) if (st) st = bounding(x, 0n, 255n, st);
      return st ? succeed(st) : null;
    } });
    const rules = each ? conj(kept, each) : kept;
    return (s) => (isData(walk(v, s)) ? eq(v, made)(s) : conj(eq(v, made), rules)(s));
  }

  // A Float32's number worked out by undoing operations: the Float32s
  // beside it that give what was asked (I2058).
  function beside32(x: Term, holds: Goal): Goal {
    return (s) => {
      const root = rootOf(x, s), v = walk(x, s);
      let g = root ? s.guessed : undefined;
      while (g && rootOf(g.v, s)!.n !== root!.n) g = g.next;
      if (!g || typeof v !== "number") return holds(s);
      const w = ofWhole(s, root!), near = float32sNear(w, v);
      if (!near) return holds(s);
      // Not found and not ruled out: unknown again, and said as left over.
      const open: Goal = (t) => { const [[y], u] = freshVars(t, 1); return wait({ k: "later", text: "a Float32", on: [y], ready: (v) => !(walk(y, v) instanceof LVar), then: holds })({ ...u, guessed: others(u, root!), sub: u.sub.set(root!.n, y) }); };
      return split(() => disj(...near.fits.map((y): Goal => (t) => { const a = again(w, y, t); return settle({ ...a, guessed: others(a, root!), sub: a.sub.set(root!.n, y) }); }))(s), () => (near.unsure ? open(s) : null));
    };
  }

  function choose(c: Choice, f: Frame): Goal {
    const node = nodes[c.node] as NodeOf<"match"> | NodeOf<"fold">;
    const v = sl(f, c.value);
    const written = node.arms.map((a) => (nodes[a] as NodeOf<"arm">).variant);
    const others = node.kind === "match" && node.otherwise && written.length ? variantsOf(written[0]).filter((x) => !written.includes(x)) : [];
    const arm = (a: Choice["arms"][number]): Goal => {
      const rest = runPlan(a.plan, f);
      // Otherwise: the value is one of the cases not written.
      if (a.variant === null) {
        if (!written.length) return rest;
        return (s) => {
          const d = walk(v, s);
          if (isData(d)) return others.includes(d.tag) ? rest(s) : null;
          return disj(...others.map((o) => (s1: State) => {
            const [fs, s2] = freshVars(s1, fieldCount(o));
            return conj(eq(v, dataT(o, fs)), rest)(s2);
          }))(s);
        };
      }
      return c.exclusive ? conj(built(v, dataT(a.variant, a.binds.map((b) => sl(f, b)))), rest) : rest;
    };
    // A handler of Abort (attempt): the code it handles ends with a value,
    // which is what it gives. Where it stops is attempt's own (called).
    if (node.kind === "match" && !node.otherwise && written.includes(ABORT_OP)) return eq(sl(f, c.out), v);
    return (s) => {
      const d = walk(v, s);
      if (isData(d)) {
        const a = c.arms.find((x) => x.variant === d.tag) ?? c.arms.find((x) => x.variant === null);
        return a ? arm(a)(s) : null;
      }
      const g = disj(...c.arms.map(arm));
      // Unfolding a value whose case isn't known may go on forever.
      return (node.kind === "fold" ? step(g) : g)(s);
    };
  }

  // A recursive part and its folded value: the fold one level down, in a
  // frame of its own. A container of trees (a rose tree's children) is the
  // same container with each tree's folded value in its place.
  function unfoldGoal(e: Extract<Exec, { k: "unfold" }>, f: Frame): Goal {
    const n = nodes[e.fold] as NodeOf<"fold">;
    // Each level starts on a fresh stack (a suspension, which spends no
    // fuel): a long list read back would otherwise run out of it.
    const once = (p: Term, r: Term): Goal => {
      const g = framed(`${e.fold}#arms`, n.arms, (b) => f.get(slot(b)), [[`${e.fold}#part`, p], [`${e.fold}#out`, r]], (h) => runPlan(e.plan(), h));
      return (s) => () => g(s);
    };
    const def = owner.get(e.variant)!;
    const part = sl(f, e.part), result = sl(f, e.result);
    if (fieldShapes(code, def, e.variant)[e.index] !== "nested") return once(part, result);
    const fid = (nodes[e.variant] as NodeOf<"variant">).fields[e.index];
    return mapped(def, { tid: (nodes[fid] as NodeOf<"field">).type, env: new Map() }, part, result, once);
  }

  // Either side may be what's known, so the shape comes from whichever is.
  function mapped(def: Id, at: { tid: Id; env: TypeEnv }, v: Term, r: Term, once: (v: Term, r: Term) => Goal): Goal {
    const place = look(code, def, at.tid, at.env);
    if (place.k === "self") return once(v, r);
    if (place.k === "other") return eq(r, v);
    const shape = (variant: Id): Goal => (s0) => {
      const n = fieldCount(variant);
      const [vs, s1] = freshVars(s0, n);
      const [rs, s2] = freshVars(s1, n);
      const fs = place.fields(variant);
      return conj(eq(v, dataT(variant, vs)), eq(r, dataT(variant, rs)), ...fs.map((x, i) => mapped(def, x, vs[i], rs[i], once)))(s2);
    };
    return (s) => {
      const d = walk(v, s), e = walk(r, s);
      if (isData(d)) return shape(d.tag)(s);
      if (isData(e)) return shape(e.tag)(s);
      return step(disj(...place.variants.map(shape)))(s);
    };
  }

  // A solve node is a call with some ports connected to expressions and the
  // others to binders: the same thing as any other call, read sideways.
  function solveGoal(n: Use, f: Frame, callee?: Mode): Goal {
    const at: Record<string, Term> = {};
    for (const [p, e] of Object.entries(n.given)) at[p] = sl(f, e);
    for (const [p, b] of Object.entries(bindsOf(n))) at[p] = sl(f, b);
    return relationGoal(useTarget(nodes, n), at, callee);
  }

  // A recursive call asked for a number it can't return, judged from the
  // intervals its known inputs keep to (bounds.ts): `fib3(13, 21, k) = 8`,
  // where every call it makes has `a` at 13 or more. Only when the answer
  // and some input are known numbers.
  // An exact fraction (L299b) is the doubles around it.
  const numberIn = (t: Term, s: State): Iv | null => {
    const x = walk(t, s);
    if (typeof x === "number" || typeof x === "bigint") return around(x);
    if (!isData(x) || x.tag !== ratio) return null;
    const [top, bottom] = x.fields.map((p) => walk(p, s));
    return (typeof top === "number" || typeof top === "bigint") && (typeof bottom === "number" || typeof bottom === "bigint") ? aroundFraction(top, bottom) : null;
  };
  const literal = preludeDef("rational literal");
  const fractions: Fractions = { ...(literal && nodes[literal] ? { literal } : {}), ops: new Map() };
  for (const [name, op] of [["add fractions", "add"], ["subtract fractions", "sub"], ["multiply fractions", "mul"], ["negate fraction", "neg"]] as const) {
    const d = preludeDef(name);
    if (d && nodes[d]) fractions.ops.set(d, op);
  }
  function outOfReach(c: Closure, args: Term[], out: Term, s: State): boolean {
    const o = numberIn(out, s);
    if (!o) return false;
    const ins = args.map((a) => numberIn(a, s));
    if (!ins.some(Boolean)) return false;
    const outside = (b: Id) => { const v = c.env.get(b); return v === undefined ? null : numberIn(v as Term, s); };
    const b = resultBounds(code, c.lambda, ins, outside, fractions);
    return !!b && !within((o.lo + o.hi) / 2, b);
  }

  // mode: the mode the plan says the function runs in, when it says.
  // A call whose function and inputs are all known is a value, worked out
  // forward by the evaluator, at its speed rather than a search's (C83).
  // So is a gradient whose function and point are known: the same
  // derivative code (derive.ts). The ray marcher's normal through a PGA
  // motor took relate about 7,500 steps and 9 s, and its march through the
  // scene about 11,000 steps and 15 s. As Mercury runs a goal whose inputs
  // are all bound in its det mode, a plain function call. Only a function
  // that performs nothing but Choice (the evaluator gives every answer) and
  // Diverge (the budget stops it), and null when anything in it is still unknown or the evaluator can't
  // be had.
  // A value with no function in it (a generic input may be given one).
  // With a stack of its own, as a long list is (I357).
  const plain = (v: Value): boolean => {
    for (const todo = [v]; todo.length; ) {
      const x = todo.pop()!;
      if (typeof x !== "object") continue;
      if (!("tag" in x) || !Array.isArray((x as Data).fields)) return false;
      todo.push(...((x as Data).fields as Value[]));
    }
    return true;
  };
  // `aborts`: the caller has checked the inputs are ones it doesn't stop
  // the program on (L381), so a function that may is run too.
  function forward(c: Closure, args: Term[], s: State, gradient = false, aborts = false, acts = false): Value[] | null {
    const prep = ready!;
    if (prep.runner === undefined) {
      // Every hundred functions the evaluator enters cost a step of the
      // search's budget (a step of the search does about as much work: the
      // ray marcher's trace enters 94,000 in half a second), so a call that
      // runs long (a march that never hits) stops where the search would.
      // A definition's value worked out the first time it is asked for
      // isn't the call's work: the evaluator keeps it, and a call that ran
      // out of steps making it made it again each time (mnist-page's pixel
      // reads digits decoded from 74 KB of text, half a million entries).
      // Only one known to end: one that may not is charged as the call is.
      let entries = 0, valuing = 0;
      try {
        const info = (prep.info ??= infer(code));
        prep.runner = makeRunner(code, info, {
          // Its readers find a grammar's definitions by name (json read
          // reads by descent, L381): without them it searched. Compiled
          // code's solve gives none (core-solve.ts): the library's then,
          // where the grammar's definitions are (I443).
          names: opts.names ?? LIBRARY.names,
          print: () => {},
          shared: opts.shared,
          entered: () => { if (!valuing && ++entries % 100 === 0 && !prep.spend!()) throw new OutOfSteps(); },
          valuing: (d, on) => { if (!info.divergent.has(d)) valuing += on ? 1 : -1; },
        });
      } catch { prep.runner = null; }
    }
    const r = prep.runner;
    if (!r || (!gradient && !aborts && !performsOnlyChoice(c.lambda))) return null;
    const known = (t: Term): Value | undefined => { try { return toValue(deep(t, s)); } catch (e) { if (e instanceof NotInvertible) return undefined; throw e; } };
    const ins: Value[] = [];
    // `acts`: an action made in the search, made again for the evaluator.
    const action = (t: Term): Value | undefined => {
      const a = walk(t, s) as unknown as Closure, scope = new Map<Id, Value>();
      if (a?.k !== "closure") return known(t);
      for (const [b, x] of a.env) { const v = known(x as Term); if (v !== undefined) scope.set(b, v); }
      for (const f of r.ev(a.lambda, scope)) return f;
      return undefined;
    };
    for (const a of args) { const v = acts ? action(a) : known(a); if (v === undefined || (!acts && !plain(v))) return null; ins.push(v); }
    const env = new Map<Id, Value>();
    for (const [b, t] of c.env) { const v = known(t as Term); if (v === undefined) return null; env.set(b, v); }
    prep.spend = spend;
    try {
      const out: Value[] = [];
      for (const fn of r.ev(c.lambda, env)) {
        const f = gradient ? [...r.call(r.value(S.gradient), fn)] : [fn];
        // Each answer costs a step too: a search can have no end of them.
        for (const d of f) for (const v of r.call(d, ...ins)) { if (!spend()) return null; out.push(v); }
      }
      return out;
    } catch { return null; }
  }
  // Whether a lambda performs nothing but Choice and Diverge, by its type:
  // no other effect, and no input a function, whose effects it would perform (its
  // row may be open, so a caller's row can stand there).
  const pure = new Map<Id, boolean>();
  // A call of target on these inputs made before, another than this one.
  function madeBefore(target: Id, args: Term[], out: Term, s: State): Made | undefined {
    for (let m = s.made; m; m = m.next) if (m.fn === target && m.args.length === args.length && !same(m.out, out, s) && m.args.every((a, i) => same(a, args[i], s))) return m;
    return undefined;
  }
  // A definition or builtin that gives its answer and does nothing else:
  // no Choice, no effect, no function among its inputs (I418).
  const answering = new Map<Id, boolean>();
  function answersOnly(target: Id): boolean {
    let ok = answering.get(target);
    if (ok !== undefined) return ok;
    const k = nodes[target]?.kind, info = ready!.info;
    const t = k === "builtin" ? SIGS[target]?.(new Subst()) : k === "def" && info ? info.subst.zonk(info.schemes.get(target)?.type ?? info.typeOf.get(target) ?? { t: "var", v: -1 }) : undefined;
    const hasFn = (x: Type): boolean => x.t === "fn" || (x.t === "con" && x.args.some(hasFn));
    ok = !!t && t.t === "fn" && !t.eff.effs.length && !t.params.some(hasFn);
    answering.set(target, ok);
    return ok;
  }
  function performsOnlyChoice(lambda: Id): boolean {
    if (pure.has(lambda)) return pure.get(lambda)!;
    const info = ready!.info!;
    const t = info.subst.zonk(info.typeOf.get(lambda) ?? { t: "var", v: -1 });
    const hasFn = (x: Type): boolean => x.t === "fn" || (x.t === "con" && x.args.some(hasFn));
    const ok = t.t === "fn" && t.eff.effs.every((e) => e === CHOICE || e === DIVERGE) && !t.params.some(hasFn);
    pure.set(lambda, ok);
    return ok;
  }

  function apply(f: Term, args: Term[], out: Term, mode?: Mode): Goal {
    const wait = waits(f, args, out), whenHeld = heldBy(wait);
    // Functions can't be guessed: wait until it's known which one this is.
    if (f instanceof LVar) return wait({ k: "later", ready: (s) => !(walk(f, s) instanceof LVar), then: (s) => apply(walk(f, s), args, out, mode)(s), text: "call", on: [f] });
    if (isData(f) && f.tag === RANDOM_OP && !args.length) {
      if (!opts.random) throw new NotInvertible("random() outside seeded answers from the world, which only runs forward");
      const next = opts.random;
      return (s) => eq(out, next())(s);
    }
    if (typeof f !== "object" || isData(f)) throw new NotInvertible("calling something that isn't a function");
    if (f.k === "outside") throw new OutsideFunction("this function came from outside the program, so it can't be looked inside");
    if (f.k === "closure" && f.gradient) {
      const g = f;
      return wait({
        k: "later", text: "gradient", on: [args[0]], ready: (s) => !(walk(args[0], s) instanceof LVar), then: (s) => {
          const p = walk(args[0], s);
          const known = forward(g, [p], s, true);
          if (known) return disj(...known.map((v) => eq(out, fromValue(v))))(s);
          const lambda = typeof p === "number" ? derivativeLambda(code, { lambda: g.lambda }) : isData(p) ? gradientLambda(code, { lambda: g.lambda }, (p as DataT).tag) : null;
          if (!lambda) throw new NotInvertible("gradient is taken at a record of Float64s");
          return apply({ k: "closure", lambda, env: g.env }, args, out)(s);
        },
      });
    }
    // A fraction's < waits for both (L316). Run as its own code, it took
    // an unknown fraction apart into a top and a bottom to compare them,
    // and x was then no unknown its other equations could solve for:
    // (if x < 0 then 0 − x else x) + x = 0.5 had no answer.
    if (f.k === "closure" && fractionLess !== undefined && f.lambda === fractionLess && args.length === 2) {
      const value = (t: Term, s: State): Q | undefined => { const g = ground(t, s); return isData(g) && g.tag === ratio ? [g.fields[0] as Int, g.fields[1] as Int] : undefined; };
      return wait({
        k: "later", text: "fraction less than", less: out, on: args, ready: (s) => args.every((t) => value(t, s)), then: (s) => {
          const [[p, q], [r, t]] = args.map((x) => value(x, s)!);
          return eq(out, boolT(BigInt(intMul(p, t)) < BigInt(intMul(r, q))))(s);
        },
      });
    }
    if (f.k === "closure" && fractionOps.has(f.lambda)) {
      const op = fractionOps.get(f.lambda)!, g = fractionGoal(op, args, out);
      // With an input unknown, + − · −x is also an equation, as an
      // Algebraic's is: one side from the other two is fractionGoal's, and
      // the unknown met more than once (x · x − x = 0.75) is a polynomial's
      // root (L299j).
      const eqOp = op === "add fractions" ? "add" : op === "subtract fractions" ? "sub" : op === "multiply fractions" ? "mul" : op === "divide fractions" ? "div" : op === "negate fraction" ? "neg" : null;
      if (!eqOp) return g;
      return (s) => {
        if (args.every((t) => !(walk(t, s) instanceof LVar))) return g(s);
        const expr = (t: Term) => { const x = walk(t, s); return x instanceof LVar ? evar(`?${x.n}`) as Expr : isRatio(x) ? ratioExpr(x, s) : null; };
        const es = args.map(expr), o = expr(out);
        if (!o || es.some((e) => !e)) return g(s);
        return g({ ...s, eqs: [...s.eqs, { lhs: o, rhs: ecall(eqOp, ...es) as Expr, exact: true, ratio: true }] });
      };
    }
    if (f.k === "closure" && grammarOps.has(f.lambda)) return grammarGoal(grammarOps.get(f.lambda)!, args, out);
    // A fraction to a known whole power, the fraction unknown: x · x · … is
    // the equation, as a product written out is, so its roots that are
    // fractions are the answers (power(x, 2) = 0.25 is 0.5 and −0.5), and a
    // negative power's is 1 over it. The power itself then runs forwards
    // on each root and checks it (L299n).
    if (f.k === "closure" && f.lambda === fractionPower && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const x = walk(args[0], s), n = walk(args[1], s), o = walk(out, s);
        const times = typeof n === "number" || typeof n === "bigint" ? Number(n) : 0;
        // The power unknown, the fraction and the answer known (L329).
        const parts = (t: Term): [bigint, bigint] | undefined => { const g = ground(t, s); return isData(g) && g.tag === ratio ? [BigInt(g.fields[0] as Int), BigInt(g.fields[1] as Int)] : undefined; };
        const base = parts(args[0]), answer = parts(out);
        if (n instanceof LVar && base && answer) return disj(...exponents(base, answer, true).map((e) => eq(args[1], norm(e) as Term)))(s);
        const oe = o instanceof LVar ? evar(`?${o.n}`) as Expr : isRatio(o) ? ratioExpr(o, s) : null;
        if (!(x instanceof LVar) || !oe || (typeof n !== "number" && typeof n !== "bigint") || Math.abs(times) > POWER_MOST) return usual(s);
        const xe = evar(`?${x.n}`) as Expr;
        // To the 0 it is 1, whatever the fraction.
        const one = ratioExpr(dataT(ratioTag!, [1, 1]), s)!;
        let product = times === 0 ? one : xe;
        for (let i = 1; i < Math.abs(times); i++) product = ecall("mul", product, xe) as Expr;
        const rhs = times < 0 ? ecall("div", one, product) as Expr : product;
        const checked = wait({ k: "later", text: "a power checked", on: [args[0]], ready: (st) => !(walk(args[0], st) instanceof LVar), then: usual });
        return checked({ ...s, eqs: [...s.eqs, { lhs: oe, rhs, exact: true, ratio: true }] });
      };
    }
    // mod run backwards (L326), as an Int's remainder is (L310): mod(x, 3)
    // = 1 is 1, −2, 4, −5, … at an Int and at a fraction alike, a whole
    // number of the steps either way. Endlessly many, so the nearer to 0
    // first, the positive first, PERIODS rounds of them; none where what
    // is left couldn't be (by 0, the wrong sign, too big).
    // reverse run backwards is reverse (L333): with the answer's length
    // known and the list's not, the list is the answer turned round. Run
    // as its own code the search found that and then tried every longer
    // list, with no end: all(inverse(reverse, [1, 2, 3])) never came back.
    if (f.k === "closure" && f.lambda === reverseDef && reverseDef !== undefined && args.length === 1) {
      const usual = called(f);
      return (s) => {
        const answer = spine(args[0], s) ? null : spine(out, s);
        return answer ? eq(args[0], list(answer.reverse()))(s) : usual(s);
      };
    }
    // reverse onto run backwards (L413): the answer is the list turned
    // round and then the one it went onto, so each split of a known
    // answer is tried, the shortest list first. Run as its own code with
    // the list not known it tried every longer list without end
    // (reverse onto(x, [9]) = [5, 1, 9]).
    if (f.k === "closure" && f.lambda === reverseOntoDef && reverseOntoDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const answer = spine(args[0], s) ? null : spine(out, s);
        if (!answer) return usual(s);
        const from = (k: number): Stream => (k > answer.length ? null : split(() => conj(eq(args[0], list(answer.slice(0, k).reverse())), eq(args[1], list(answer.slice(k))))(s), () => from(k + 1)));
        return from(0);
      };
    }
    // keep over a list with an item not yet known (L359d): each item in
    // turn is kept, where the test gives true for it and it is the
    // answer's next item, or dropped, where the test gives false. As its
    // own code it listed nothing: keep([x], (y) => y) = [true] waited
    // for the list.
    if (f.k === "closure" && f.lambda === keepDef && keepDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const xs = spine(args[0], s);
        if (!xs) return usual(s);
        const fn = walk(args[1], s);
        // So is a known list whose test reads an unknown (L404): its own
        // code's if waited for the test, which waited for the unknown.
        const opens = (t: Term) => typeof t === "object" && t !== null && "k" in t && t.k === "closure" && [...t.env.values()].some((v) => hasVars(deep(v as Term, s)));
        if ((known(args[0], s) && !opens(fn)) || fn instanceof LVar) return usual(s);
        const kept = (i: number, o: Term): Goal => (st) => {
          if (i === xs.length) return eq(o, dataT(NIL))(st);
          const [[rest], st2] = freshVars(st, 1);
          // The answer not there yet (L397), it is made whole, after the
          // test: what reads it would be woken by its first item, and
          // search for the rest (sum(keep([1, x], test)) = 5 had no end).
          const taken = walk(o, st) instanceof LVar
            ? conj(apply(fn, [xs[i]], dataT(TRUE)), kept(i + 1, rest), eq(o, dataT(CONS, [xs[i], rest])))
            : conj(eq(o, dataT(CONS, [xs[i], rest])), apply(fn, [xs[i]], dataT(TRUE)), kept(i + 1, rest));
          return split(() => taken(st2),
            () => conj(apply(fn, [xs[i]], dataT(FALSE)), kept(i + 1, o))(st));
        };
        return kept(0, out)(s);
      };
    }
    // flatten of lists whose items aren't all known (L391): the answer is
    // known once every list's shape is, its items theirs in order, so it
    // is made then, as length is from a shape (L359a). As its own code
    // it waited for every item, and what read the answer was searched
    // with no end: `sum(flatten([[1, x], [3, 4]])) = 10`.
    if (f.k === "closure" && f.lambda === flattenDef && !!flattenDef && args.length === 1) {
      const usual = called(f);
      const items = (s: State): Term[] | null => {
        const lists = spine(args[0], s)?.map((l) => spine(l, s));
        return lists?.every((l) => l !== null) ? lists.flat() : null;
      };
      return wait({
        k: "later", text: "flatten", on: [args[0], out], ready: (s) => items(s) !== null || !(walk(out, s) instanceof LVar),
        then: (s) => { const all = items(s); return all === null ? usual(s) : eq(out, list(all))(s); },
      });
    }
    // flat map over a list whose items aren't all known, backwards
    // (L359b): the answer is cut into as many runs as the list has items,
    // each run what the function gives for its item, the shorter first
    // runs first. As its own code it never ended: flatten was searched
    // for a list of lists before map had given that list its length.
    if (f.k === "closure" && f.lambda === flatMapDef && flatMapDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const xs = known(args[0], s) ? null : spine(args[0], s), ys = xs && spine(out, s), fn = walk(args[1], s);
        if (!xs || !ys || fn instanceof LVar) return usual(s);
        const runs = (i: number, from: number): Goal => (st) => {
          if (i === xs.length) return from === ys.length ? unit(st) : null;
          const cut = (n: number): Stream => (n > ys.length ? null
            : split(() => conj(apply(fn, [xs[i]], list(ys.slice(from, n))), runs(i + 1, n))(st), () => cut(n + 1)));
          return i === xs.length - 1 ? conj(apply(fn, [xs[i]], list(ys.slice(from))), runs(i + 1, ys.length))(st) : cut(from);
        };
        return runs(0, 0)(s);
      };
    }
    // length of a list whose items aren't all known (L359a): how many
    // there are is known once the list's shape is, so it is worked out
    // then, and waits as its own code would until the shape or the answer
    // is known. `sum([x, 2]) + length([x, 2]) = 7` listed nothing: length
    // waited for x. With the answer known and the list not, the list is
    // that many unknown items (L389).
    if (f.k === "closure" && f.lambda === lengthDef && lengthDef !== undefined && args.length === 1) {
      const usual = called(f);
      const count = (s: State) => spine(args[0], s)?.length ?? null;
      return wait({
        k: "later", text: "length", on: [args[0], out], ready: (s) => count(s) !== null || known(out, s),
        then: (s) => {
          const n = count(s);
          if (n !== null) return eq(out, norm(BigInt(n)) as Term)(s);
          // The answer known and the list's end not (L389): the end is
          // that many more items, none of them known. As its own code the
          // search tried longer lists with no end.
          const o = walk(out, s);
          if (typeof o !== "bigint" && !(typeof o === "number" && Number.isInteger(o))) return usual(s);
          let had = 0, t = walk(args[0], s);
          for (; isData(t) && t.tag === CONS; had++) t = walk(t.fields[1] as Term, s);
          const more = Number(o) - had;
          if (!(t instanceof LVar)) return usual(s);
          if (more < 0 || more > 100000) return null;
          const [vs, s1] = freshVars(s, more);
          return eq(t, list(vs))(s1);
        },
      });
    }
    // sort run backwards (L334): the lists that sort to the answer are
    // its orders, each once (equal items make the same list), the answer's
    // own order first; none when the answer isn't in order. One at a time,
    // each a step and checked by sorting it: a long answer has many. Run
    // as its own code the search tried longer lists with no end.
    // sort by the same (L359c), its key known: each order is checked by
    // sorting it by the key, so the one it gives back is listed.
    if (f.k === "closure" && f.lambda !== undefined && ((f.lambda === sortDef && args.length === 1) || (f.lambda === sortByDef && args.length === 2))) {
      const usual = called(f);
      return (s) => {
        // A list with an item not yet known is searched for too (L358):
        // each order is tried against what is known of it.
        const answer = known(args[0], s) || (args.length === 2 && walk(args[1], s) instanceof LVar) ? null : spine(out, s)?.map((x) => ground(x, s));
        if (!answer || answer.some((x) => x === undefined)) return usual(s);
        const keys = answer.map((x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? `${v}n` : v)));
        // The orders after `taken`, each place's item one not taken yet and
        // not equal to one tried at that place already.
        const orders = (taken: number[], then: () => Stream): Stream => {
          if (taken.length === answer.length) {
            if (s.spend && !s.spend()) return null;
            // sort by is run forward on the order (its answer not yet
            // looked at: with it known, its own code is searched from the
            // answer back, without end), then the two compared.
            const order = eq(args[0], list(taken.map((i) => answer[i] as Term)));
            if (args.length === 2) {
              const [[sorted], s1] = freshVars(s, 1);
              return split(() => conj(order, apply(f, args, sorted), eq(sorted, out))(s1), then);
            }
            return split(() => conj(order, usual)(s), then);
          }
          const tried = new Set<string>();
          const at = (i: number): Stream => {
            if (i >= answer.length) return then();
            if (taken.includes(i) || tried.has(keys[i])) return at(i + 1);
            tried.add(keys[i]);
            return orders([...taken, i], () => at(i + 1));
          };
          return at(0);
        };
        return orders([], () => null);
      };
    }
    // repeated run backwards (L335): the text that many times over is the
    // answer is its first part of that many, when the rest repeats it
    // (repeated(x, 2) = "abab" is "ab"); and how many times a known text
    // makes the answer is their lengths' quotient, when it does. Run as
    // its own code it listed nothing: the parts join only once known.
    if (f.k === "closure" && f.lambda === repeatedDef && repeatedDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const t = walk(args[0], s), n = walk(args[1], s), o = walk(out, s);
        const whole = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        if (typeof o !== "string" || (typeof t === "string" && whole(n))) return usual(s);
        if (t instanceof LVar && whole(n)) {
          const times = Number(n);
          // No times, or fewer: any text gives "", so none is listed.
          if (times < 1 || o.length % times !== 0) return null;
          const part = o.slice(0, o.length / times);
          return part.repeat(times) === o ? eq(args[0], part)(s) : null;
        }
        if (typeof t === "string" && n instanceof LVar) {
          // Nothing repeated is "" however many times: none is listed.
          if (t === "" || o.length % t.length !== 0) return null;
          const times = o.length / t.length;
          return t.repeat(times) === o ? eq(args[1], times)(s) : null;
        }
        return usual(s);
      };
    }
    // copies run backwards for how many (L340): the answer's length, with
    // each item the one copied (checked by running it). No items is 0 and
    // every negative, the nearer to 0 first, as a range's are (L336). Run
    // as its own code the search counted down from an unknown with no end.
    if (f.k === "closure" && f.lambda === copiesDef && copiesDef !== undefined && args.length === 2) {
      const usual = called(f);
      const go: Goal = (s) => {
        if (!(walk(args[0], s) instanceof LVar)) return usual(s);
        // Neither the count nor the list there (L395b): it waits for one.
        // Its own code counted down from the unknown without end
        // (sum(copies(x, 3)) = 12).
        if (walk(out, s) instanceof LVar) return wait({ k: "later", text: "copies", on: [args[0], out], ready: (st) => !(walk(args[0], st) instanceof LVar) || !(walk(out, st) instanceof LVar), then: go })(counting(args[0], s));
        const length = spine(out, s)?.length;
        if (length === undefined) return usual(s);
        if (length > 0) return conj(eq(args[0], norm(BigInt(length)) as Term), usual)(s);
        const from = (k: number): Stream => (k > PERIODS ? null : split(() => eq(args[0], norm(BigInt(-k)) as Term)(s), () => from(k + 1)));
        return from(0);
      };
      return go;
    }
    // copies onto run backwards for how many (L412): the answer's length
    // bounds the count, each from 0 up to it tried (the run checks the
    // list it went onto), then the negatives, which put nothing on, the
    // nearer to 0 first. Run as its own code it counted down from the
    // unknown without end (copies onto(x, 7, [1]) = [7, 7, 1]).
    if (f.k === "closure" && f.lambda === copiesOntoDef && copiesOntoDef !== undefined && args.length === 3) {
      const usual = called(f);
      const go: Goal = (s) => {
        if (!(walk(args[0], s) instanceof LVar)) return usual(s);
        if (walk(out, s) instanceof LVar) return wait({ k: "later", text: "copies onto", on: [args[0], out], ready: (st) => !(walk(args[0], st) instanceof LVar) || !(walk(out, st) instanceof LVar), then: go })(s);
        const length = spine(out, s)?.length;
        if (length === undefined) return usual(s);
        const from = (k: number): Stream => (k > length + PERIODS ? null : split(() => conj(eq(args[0], norm(BigInt(k <= length ? k : length - k)) as Term), usual)(s), () => from(k + 1)));
        return from(0);
      };
      return go;
    }
    // after prefix run backwards (L341): the text is the prefix and then
    // the answer; and the prefix of a known text is what stands before the
    // answer at its end, none when it doesn't end so. Run as its own code
    // it listed nothing: starts with waited for the text.
    if (f.k === "closure" && f.lambda === afterPrefixDef && afterPrefixDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const t = walk(args[0], s), p = walk(args[1], s), o = walk(out, s);
        if (typeof o !== "string") return usual(s);
        if (t instanceof LVar && typeof p === "string") return eq(args[0], p + o)(s);
        if (typeof t === "string" && p instanceof LVar) return t.endsWith(o) ? eq(args[1], t.slice(0, t.length - o.length))(s) : null;
        return usual(s);
      };
    }
    // item at run backwards for the position (L342): each place of the
    // list in turn, kept where its item is the answer; then the places
    // outside it, where the answer is the otherwise, the nearer to 0 first
    // and PERIODS rounds of them, as a periodic family's are. Each is
    // checked by running it. Run as its own code it listed nothing: the
    // comparisons waited for the position.
    // replace at the same (L356): each place of the list in turn, kept
    // where putting the item there gives the answer; then the places
    // outside it, which leave the list as it was.
    if (f.k === "closure" && (f.lambda === itemAtDef || f.lambda === replaceAtDef) && f.lambda !== undefined && args.length === 3) {
      const usual = called(f);
      return (s) => {
        if (!(walk(args[1], s) instanceof LVar)) return usual(s);
        const length = spine(args[0], s)?.length;
        if (length === undefined) return usual(s);
        const places = Array.from({ length }, (_, i) => i);
        for (let k = 1; k <= PERIODS; k++) places.push(-k, length + k - 1);
        const from = (i: number): Stream => (i >= places.length ? null : split(() => conj(eq(args[1], norm(BigInt(places[i])) as Term), usual)(s), () => from(i + 1)));
        return from(0);
      };
    }
    // take and drop run backwards for how many (L343): by the lengths of
    // the list and the answer, the one count that leaves so many; where
    // any count past an end does (all of the list, or none of it), those,
    // the nearer first and PERIODS of them, as a periodic family's are.
    // Each is checked by running it. Run as their own code they listed
    // nothing: the comparison waited for the count.
    if (f.k === "closure" && (f.lambda === takeDef || f.lambda === dropDef) && f.lambda !== undefined && args.length === 2) {
      const usual = called(f), taking = f.lambda === takeDef;
      return (s) => {
        if (!(walk(args[1], s) instanceof LVar)) return usual(s);
        const all = spine(args[0], s)?.length ?? null, left = spine(out, s)?.length ?? null;
        // The answer open too (L398): each count from none to all, then
        // those past either end, nearer first, PERIODS of each.
        if (all !== null && left === null && walk(out, s) instanceof LVar) {
          const rounds = Array.from({ length: PERIODS }, (_, k) => k + 1);
          const counts = [...Array.from({ length: all + 1 }, (_, k) => k), ...rounds.flatMap((k) => [-k, all + k])];
          const from = (i: number): Stream => (i >= counts.length ? null : split(() => conj(eq(args[1], norm(BigInt(counts[i])) as Term), usual)(s), () => from(i + 1)));
          return from(0);
        }
        if (all === null || left === null) return usual(s);
        if (left > all) return null;
        // How many to take: for drop, what is left over is what isn't dropped.
        const kept = taking ? left : all - left, counts: number[] = [];
        const rounds = Array.from({ length: PERIODS }, (_, k) => k + 1);
        if (all === 0) counts.push(0, ...rounds.flatMap((k) => [k, -k]));
        else if (kept === 0) counts.push(0, ...rounds.map((k) => -k));
        else if (kept === all) counts.push(all, ...rounds.map((k) => all + k));
        else counts.push(kept);
        const from = (i: number): Stream => (i >= counts.length ? null : split(() => conj(eq(args[1], norm(BigInt(counts[i])) as Term), usual)(s), () => from(i + 1)));
        return from(0);
      };
    }
    // zipped run backwards for one of its lists (L344): the answer's
    // pairs' sides, in order: the shortest list that gives it (a longer
    // one against a known list that ends there gives it too; the nearest
    // is listed). Checked by running it. Run as its own code the second
    // list, unknown, was left open past the first one's end, and nothing
    // was listed, where the first list unknown gave its answer.
    if (f.k === "closure" && f.lambda === zippedDef && zippedDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const side = walk(args[0], s) instanceof LVar ? 0 : walk(args[1], s) instanceof LVar ? 1 : -1;
        if (side < 0) return usual(s);
        const both = pairsOf(out, s);
        return both ? conj(eq(args[side], list(both.map((p) => p.fields[side]))), usual)(s) : usual(s);
      };
    }
    // as map of a list whose tuples aren't all known, backwards (L360):
    // each tuple is one of the map's entries, or has the key of a later
    // tuple that is, so each is tried as each entry in the map's order and
    // then under each later key, and the list checked by making its map.
    // As its own code it never ended. (A list not known at all has no
    // end of answers, a key any number of times, and is left to it.)
    if (f.k === "closure" && f.lambda === asMapDef && asMapDef !== undefined && args.length === 1) {
      const usual = called(f);
      const go: Goal = (s) => {
        const m = walk(out, s);
        // Neither the list nor the map known yet: it waits for one (the
        // search for both has no end, L362).
        if (!known(args[0], s) && m instanceof LVar) {
          // Its keys all known, the map is made around the values: the
          // keys' map is made with each tuple's place for its value, and
          // the values put where their places came out.
          const given = spine(args[0], s) ?? [];
          const pairs = given.map((t) => walk(t, s));
          if (given.length && pairs.every((p) => isData(p) && p.tag === PAIR_V && known(p.fields[0] as Term, s))) {
            const placed = list(pairs.map((p, i) => dataT(PAIR_V, [(p as DataT).fields[0] as Term, norm(BigInt(i)) as Term])));
            const made = forward(f, [placed], s);
            if (made?.length === 1) {
              const put = (t: Term): Term => {
                const w = walk(t, s);
                if (!isData(w)) return w;
                if (w.tag === PAIR_V) return dataT(PAIR_V, [w.fields[0] as Term, (pairs[Number(w.fields[1])] as DataT).fields[1] as Term]);
                return dataT(w.tag, w.fields.map((x) => put(x as Term)));
              };
              return eq(out, put(fromValue(made[0])))(s);
            }
          }
          // Up to three keys not known (L394): the map is made once for
          // each place such a key can fall among the others (the same as
          // one of them, the later tuple's value kept, or in a gap), each
          // checked by its own code when the key is known. So what reads
          // the map finds the key: has key(as map([(x, 1)]), 4) = true
          // lists 4.
          const open = [...new Set(pairs.flatMap((p) => { const key = isData(p) && p.tag === PAIR_V ? walk(p.fields[0] as Term, s) : undefined; return key instanceof LVar ? [key as Term] : []; }))];
          if (given.length && open.length > 0 && open.length <= 3 && pairs.every((p) => isData(p) && p.tag === PAIR_V && (known(p.fields[0] as Term, s) || walk(p.fields[0] as Term, s) instanceof LVar))) {
            const at = pairs.map((p, i) => [p as DataT, i] as const);
            const placed = list(at.filter(([p]) => known(p.fields[0] as Term, s)).map(([p, i]) => dataT(PAIR_V, [p.fields[0] as Term, norm(BigInt(i)) as Term])));
            const made = forward(f, [placed], s), base = made?.length === 1 ? fromValue(made[0]) : undefined;
            if (base && isData(base) && base.tag === MAP_V) {
              // Each entry: its key, and which tuple's value it holds.
              const first: [Term, number][] = [];
              for (let d = base.fields[0] as Term; isData(d) && d.tag === CONS; d = d.fields[1] as Term) { const e = d.fields[0] as DataT; first.push([e.fields[0] as Term, Number(e.fields[1])]); }
              const mine = at.filter(([p]) => walk(p.fields[0] as Term, s) instanceof LVar);
              const place = (n: number, entries: [Term, number][], same: Goal[]): Stream => {
                if (n === mine.length) return conj(...same, eq(out, dataT(MAP_V, [list(entries.map(([key, i]) => dataT(PAIR_V, [key, pairs[i] === undefined ? key : (pairs[i] as DataT).fields[1] as Term])))])), usual)(s);
                const [p, i] = mine[n], u = p.fields[0] as Term;
                const gap = (j: number): Stream => (j > entries.length ? null : split(() => place(n + 1, [...entries.slice(0, j), [u, i], ...entries.slice(j)], same), () => gap(j + 1)));
                const one = (j: number): Stream => (j >= entries.length ? gap(0) : split(() => place(n + 1, entries.map((e, x): [Term, number] => (x === j ? [e[0], Math.max(e[1], i)] : e)), [...same, eq(u, entries[j][0])]), () => one(j + 1)));
                return one(0);
              };
              return place(0, first, []);
            }
          }
          return wait({ k: "later", text: "as map", on: [args[0], out], ready: (st) => known(args[0], st) || !(walk(out, st) instanceof LVar), then: go })(s);
        }
        if (known(args[0], s) || !isData(m) || m.tag !== MAP_V) return usual(s);
        const tuples = spine(args[0], s), entries = spine(m.fields[0], s);
        if (!tuples || !entries) return usual(s);
        // Or it is written over: its key is a later tuple's.
        const keyOf = (t: Term): Term | null => { const w = walk(t, s); return isData(w) && w.tag === PAIR_V ? w.fields[0] as Term : null; };
        const over = (i: number): Goal[] => {
          const key = keyOf(tuples[i]);
          return key === null ? [] : tuples.slice(i + 1).flatMap((t) => { const later = keyOf(t); return later === null ? [] : [eq(key, later)]; });
        };
        // A value written over can be anything, and stays unlisted.
        return conj(...tuples.map((t, i) => disj(...entries.map((e) => eq(t, e)), ...over(i))), (st) => (known(args[0], st) ? usual(st) : null))(s);
      };
      return go;
    }
    // value at run backwards for the key (L345): each entry of the map in
    // turn, its key where its value is the answer (so the keys that hold a
    // value, in the map's order). Run as its own code it listed nothing:
    // the comparisons with the key waited for it.
    if (f.k === "closure" && f.lambda === valueAtDef && valueAtDef !== undefined && args.length === 2) {
      const usual = called(f);
      return whenHeld(args[0], "value at", (s) => {
        const m = walk(args[0], s);
        if (!(walk(args[1], s) instanceof LVar) || !isData(m) || m.tag !== MAP_V) return usual(s);
        const entries = pairsOf(m.fields[0], s);
        if (!entries) return usual(s);
        const from = (i: number): Stream => (i >= entries.length ? null : split(() => conj(eq(args[1], entries[i].fields[0]), eq(out, entries[i].fields[1]))(s), () => from(i + 1)));
        return from(0);
      });
    }
    // has item run backwards for the item (L346): where the answer is
    // true, the set's items, each in turn in the set's order, as contains
    // lists a list's. Run as its own code it listed nothing: the
    // comparisons with the item waited for it. (Which items a set doesn't
    // have is everything else, and stays unlisted.)
    if (f.k === "closure" && f.lambda === hasItemDef && hasItemDef !== undefined && args.length === 2) {
      const usual = called(f);
      return whenHeld(args[0], "has item", (s) => {
        const set = walk(args[0], s), o = walk(out, s);
        if (!(walk(args[1], s) instanceof LVar) || !isData(set) || set.tag !== SET_V || !isData(o) || o.tag !== TRUE) return usual(s);
        const items = spine(set.fields[0], s);
        if (!items) return usual(s);
        const from = (i: number): Stream => (i >= items.length ? null : split(() => eq(args[1], items[i])(s), () => from(i + 1)));
        return from(0);
      });
    }
    // starts with and ends with run backwards for the part (L347): where
    // the answer is true, the text's starts (its ends), the shortest
    // first, from "" to all of it, a character at a time. Run as their own
    // code they listed nothing: the part's length waited for the part.
    // (What a text doesn't start with is everything else, and stays
    // unlisted.)
    if (f.k === "closure" && (f.lambda === startsWithDef || f.lambda === endsWithDef) && f.lambda !== undefined && args.length === 2) {
      const usual = called(f), starts = f.lambda === startsWithDef;
      return (s) => {
        const t = walk(args[0], s), o = walk(out, s), part = walk(args[1], s);
        // The text not known and the part known: the text is the part and
        // a rest, the shortest at the end (tailsTried) where nothing else
        // pins it, so starts with(x, "ab") = true lists "ab".
        if (t instanceof LVar && typeof part === "string" && isData(o) && o.tag === TRUE) {
          const [[r], s1] = freshVars(s, 1);
          return wait({ k: "concat", a: starts ? part : r, b: starts ? r : part, c: t })(s1);
        }
        if (typeof t !== "string" || !(part instanceof LVar) || !isData(o) || o.tag !== TRUE) return usual(s);
        const cs = Array.from(t);
        const from = (n: number): Stream => (n > cs.length ? null
          : split(() => eq(args[1], (starts ? cs.slice(0, n) : cs.slice(cs.length - n)).join(""))(s), () => from(n + 1)));
        return from(0);
      };
    }
    // time text and time read the same (L372): run as their own code
    // they listed nothing, the hour, minute and second waiting for the
    // time's seconds.
    // csv rows run backwards is the text csv printed prints of the rows
    // (L380): as its own code it never ended.
    // instant text with instant read and duration text with duration
    // read the same (L377): the texts listed nothing run backwards, and
    // the readers broke the search (their stops, below).
    // hex of with bytes of hex, base64 of with bytes of base64 and utf8
    // of with text of utf8 the same (L376): the first two listed nothing
    // run backwards, and utf8 of never ended.
    // seconds of day with time of seconds, and day number with date of
    // day number, the same (L373). Run as its own code seconds of day
    // made a time of any seconds, so 90000 gave a time past the day's
    // end, outside the rule the library keeps for Time of day; the other
    // three listed nothing. (time of seconds takes the seconds of any
    // day, and the one day's are listed.)
    // date text and date read run backwards as each other (L371): the
    // date a text spells is the one date read reads, and the text read
    // as a date is the one date text writes. Run as its own code date
    // text built a date of the text's numbers whatever they were, so
    // "2026-13-40" gave a 40th of a 13th month, outside the rule the
    // library keeps for Date; and date read never ended. A text date
    // read doesn't take is no date's.
    const pair = f.k === "closure" ? written.find((w) => !!w.text && !!w.read && ((w.text === f.lambda && !w.readerOnly) || w.read === f.lambda)) : undefined;
    if (f.k === "closure" && pair && args.length === 1) {
      const usual = called(f), writes = f.lambda === pair.text;
      return wait({
        k: "later", text: pair.names[writes ? 0 : 1], on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        then: (s) => {
          if (known(args[0], s)) return usual(s);
          if (writes && !pair.reads(deep(out, s))) return null;
          // Read, and checked by writing it: capitals read as hex, and
          // no bytes' hex has them.
          // A value its text doesn't hold all of is no text's: an instant
          // of half a second.
          if (!writes && pair.whole && !pair.whole(deep(out, s))) return null;
          const other = apply({ k: "closure", lambda: (writes ? pair.read : pair.text)!, env: new Map() }, [out], args[0]);
          return (writes || pair.readerOnly ? conj(other, usual) : other)(s);
        },
      });
    }
    // padded start and padded end run backwards for the width (L369),
    // the text, the fill and the answer known: a longer answer's length,
    // kept where padding to it gives the answer; and where the answer is
    // the text itself, each width from 0 to its length. Run as their own
    // code they listed nothing: the padding waited for the width. (A
    // width below 0 gives what 0 does, and stays unlisted.) And for the
    // fill (L384).
    if (f.k === "closure" && f.lambda !== undefined && paddedDefs.includes(f.lambda) && args.length === 3) {
      const usual = called(f);
      return (s) => {
        const t = walk(args[0], s), o = walk(out, s), w = walk(args[1], s);
        // For the fill (L384), the text, the width and a longer answer
        // known: each start of the padding that, repeated, is the
        // padding, the shortest first. (A fill longer than the padding
        // gives it too, and stays unlisted, as does every fill where
        // nothing was padded.)
        if (typeof t === "string" && typeof o === "string" && (typeof w === "number" || typeof w === "bigint") && walk(args[2], s) instanceof LVar) {
          const cs = Array.from(o), n = cs.length - Array.from(t).length;
          if (n <= 0 || Number(w) !== cs.length) return null;
          const pad = f.lambda === paddedDefs[0] ? cs.slice(0, n) : cs.slice(cs.length - n);
          return disj(...pad.map((_, i) => conj(eq(args[2], pad.slice(0, i + 1).join("")), usual)))(s);
        }
        if (typeof t !== "string" || typeof o !== "string" || !(w instanceof LVar) || !known(args[2], s)) return usual(s);
        const had = Array.from(t).length, wide = Array.from(o).length;
        if (wide < had) return null;
        return disj(...(wide > had ? [wide] : Array.from({ length: had + 1 }, (_, n) => n)).map((n) => conj(eq(args[1], norm(BigInt(n)) as Term), usual)))(s);
      };
    }
    // contains text run backwards for the part (L366): where the answer
    // is true, the text's parts, each once, the shortest first from "" to
    // all of it, and those as long in the order they start. Run as its own
    // code it listed nothing: find waited for the part. (What a text
    // doesn't contain is everything else, and stays unlisted.)
    if (f.k === "closure" && f.lambda === containsTextDef && containsTextDef !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const t = walk(args[0], s), o = walk(out, s);
        if (typeof t !== "string" || !(walk(args[1], s) instanceof LVar) || !isData(o) || o.tag !== TRUE) return usual(s);
        const cs = Array.from(t), seen = new Set<string>();
        const from = (n: number, i: number): Stream => {
          for (; n <= cs.length; n++, i = 0) for (; i + n <= cs.length; i++) {
            const part = cs.slice(i, i + n).join("");
            if (seen.has(part)) continue;
            seen.add(part);
            const at = n, next = i + 1;
            return split(() => eq(args[1], part)(s), () => from(at, next));
          }
          return null;
        };
        return from(0, 0);
      };
    }
    // is digit and is letter run backwards (L355): where the answer is
    // true, the ten digits (the letters a to z, then A to Z), each in
    // turn. Run as their own code they listed nothing: the comparisons
    // waited for the character. (What isn't one is everything else, and
    // stays unlisted.)
    const kind = f.k === "closure" ? kinds.find(([d]) => !!d && d === f.lambda) : undefined;
    if (f.k === "closure" && kind && args.length === 1) {
      const usual = called(f);
      return (s) => {
        const o = walk(out, s);
        if (!(walk(args[0], s) instanceof LVar) || !isData(o) || o.tag !== TRUE) return usual(s);
        return disj(...[...kind[1]].map((c) => eq(args[0], c)))(s);
      };
    }
    // has key run backwards for the key (L348): where the answer is true,
    // the map's keys, each in turn in the map's order, as has item lists a
    // set's items (L346). Run as its own code it listed nothing: the
    // comparisons with the key waited for it.
    if (f.k === "closure" && f.lambda === hasKeyDef && hasKeyDef !== undefined && args.length === 2) {
      const usual = called(f);
      return whenHeld(args[0], "has key", (s) => {
        const m = walk(args[0], s), o = walk(out, s);
        if (!(walk(args[1], s) instanceof LVar) || !isData(m) || m.tag !== MAP_V || !isData(o) || o.tag !== TRUE) return usual(s);
        const keys = pairsOf(m.fields[0], s)?.map((p) => p.fields[0]);
        if (!keys) return usual(s);
        const from = (i: number): Stream => (i >= keys.length ? null : split(() => eq(args[1], keys[i])(s), () => from(i + 1)));
        return from(0);
      });
    }
    // map size and set size run backwards (L362): the one map with no
    // entries is listed for 0, and any other size waits for the map (a
    // map of any keys has it, and they stay unlisted). Run as their own
    // code the search made longer and longer maps of unknowns, with no
    // end.
    if (f.k === "closure" && (f.lambda === mapSizeDef || f.lambda === setSizeDef) && f.lambda !== undefined && args.length === 1) {
      const usual = called(f), tag = f.lambda === mapSizeDef ? MAP_V : SET_V;
      const go: Goal = (s) => {
        const held = walk(args[0], s);
        if (!(held instanceof LVar)) {
          // How many it holds is known once its keys are, whatever their
          // values (as a list's length is from its shape, L359a).
          if (!isData(held) || held.tag !== tag) return usual(s);
          const n = spine(held.fields[0], s)?.length;
          return n === undefined ? usual(s) : eq(out, norm(BigInt(n)) as Term)(s);
        }
        const o = walk(out, s);
        if (!(o instanceof LVar) && !isData(o) && typeof o !== "string" && BigInt(o as Int) === 0n) return eq(args[0], dataT(tag, [dataT(NIL)]))(s);
        return wait({ k: "later", text: tag === MAP_V ? "map size" : "set size", on: [args[0]], ready: (st) => !(walk(args[0], st) instanceof LVar), then: go })(s);
      };
      return go;
    }
    // as set of a list not all known, its set not known either, waits
    // for one of them (L363), as as map does: the search for both has no
    // end.
    if (f.k === "closure" && f.lambda === asSetDef && asSetDef !== undefined && args.length === 1) {
      const usual = called(f);
      // Its list there in shape, with up to three items not known
      // (L364): the set is made once for each place an unknown item can
      // fall among the others (the same as one of them, or in a gap), each
      // checked by its own code when the item is known. So what reads the
      // set finds the item: has item(as set([1, x]), 5) = true lists 5.
      const cases = (s: State): Stream | undefined => {
        const have: Term[] = [], open: Term[] = [];
        const items = spine(args[0], s);
        if (!items) return undefined;
        for (const item of items) {
          if (known(item, s)) have.push(deep(item, s));
          else if (walk(item, s) instanceof LVar) { if (!open.includes(walk(item, s))) open.push(walk(item, s)); }
          else return undefined;
        }
        if (!open.length || open.length > 3) return undefined;
        const made = forward(f, [list(have)], s);
        const base = made?.length === 1 ? fromValue(made[0]) : undefined;
        if (!base || !isData(base) || base.tag !== SET_V) return undefined;
        const sorted: Term[] = [];
        for (let d = base.fields[0] as Term; isData(d) && d.tag === CONS; d = d.fields[1] as Term) sorted.push(d.fields[0] as Term);
        // Each unknown in turn: one of the items so far, or in a gap.
        const place = (i: number, items: Term[], same: Goal[]): Stream => {
          if (i === open.length) return conj(...same, eq(out, dataT(SET_V, [list(items)])), usual)(s);
          const u = open[i];
          const gap = (j: number): Stream => (j > items.length ? null : split(() => place(i + 1, [...items.slice(0, j), u, ...items.slice(j)], same), () => gap(j + 1)));
          const one = (j: number): Stream => (j >= items.length ? gap(0) : split(() => place(i + 1, items, [...same, eq(u, items[j])]), () => one(j + 1)));
          return one(0);
        };
        return place(0, sorted, []);
      };
      return (s) => {
        if (known(args[0], s) || !(walk(out, s) instanceof LVar)) return usual(s);
        const found = cases(s);
        return found !== undefined ? found
          : wait({ k: "later", text: "as set", on: [args[0], out], ready: (st) => known(args[0], st) || !(walk(out, st) instanceof LVar), then: usual })(s);
      };
    }
    // set difference, set intersection, and the smallest and largest of
    // a set or a map wait for their sets (L363): run backwards they
    // searched for a set that gives the answer, and of those there is no
    // end (any more items the other set hasn't got, any larger items).
    const whole = f.k === "closure" ? wholeReaders.find(([d]) => !!d && d === f.lambda) : undefined;
    if (f.k === "closure" && whole && args.length === whole[1]) {
      const usual = called(f), text = "a set";
      return args.reduceRight<Goal>((go, a) => whenHeld(a, text, go), usual);
    }
    // add item run backwards for the item (L388), the set and the answer
    // known: each of the answer's items in its order, kept where adding
    // it gives the answer. So the set as it was lists every item of it,
    // where as its own code it listed nothing (the comparisons waited for
    // the item), and a set one larger lists the new one, as before.
    if (f.k === "closure" && f.lambda === addItemDef && !!addItemDef && args.length === 2) {
      const usual = called(f);
      const go: Goal = (s) => {
        const o = walk(out, s);
        // The item not known, nor all of the answer: it waits for one. As
        // its own code the search had no end (`set size(add item(s, x))
        // = 2`).
        // The set known, and nothing of the answer (L364): the item is
        // one of the set's (the answer the set as it was) or falls in one
        // of its gaps, each checked by its own code when the item is known.
        const had = walk(args[0], s);
        if (walk(args[1], s) instanceof LVar && walk(out, s) instanceof LVar && known(args[0], s) && isData(had) && had.tag === SET_V) {
          const items: Term[] = [], u = args[1];
          for (let d = deep(had.fields[0], s); isData(d) && d.tag === CONS; d = d.fields[1] as Term) items.push(d.fields[0] as Term);
          const gap = (j: number): Stream => (j > items.length ? null : split(() => conj(eq(out, dataT(SET_V, [list([...items.slice(0, j), u, ...items.slice(j)])])), usual)(s), () => gap(j + 1)));
          const one = (j: number): Stream => (j >= items.length ? gap(0) : split(() => conj(eq(u, items[j]), usual)(s), () => one(j + 1)));
          return one(0);
        }
        if (walk(args[1], s) instanceof LVar && !known(out, s)) return wait({ k: "later", text: "add item", on: [args[1], out], ready: (st) => !(walk(args[1], st) instanceof LVar) || known(out, st), then: go })(s);
        if (!(walk(args[1], s) instanceof LVar) || !known(args[0], s) || !known(out, s) || !isData(o) || o.tag !== SET_V) return usual(s);
        const held = spine(o.fields[0], s);
        if (!held) return usual(s);
        const from = (i: number): Stream => (i >= held.length ? null : split(() => conj(eq(args[1], held[i]), usual)(s), () => from(i + 1)));
        return from(0);
      };
      return go;
    }
    // transposed run backwards (L390): the matrix is the answer
    // transposed, so it is made from a known answer by running it
    // forwards, and until the matrix or the answer is there it waits. As
    // its own code it never ended: the items were taken and dropped from a
    // list of every length.
    if (f.k === "closure" && f.lambda === transposedDef && !!transposedDef && args.length === 1) {
      const usual = called(f);
      return wait({
        k: "later", text: "transposed", on: [args[0], out], ready: (s) => !(walk(args[0], s) instanceof LVar) || known(out, s),
        then: (s) => {
          if (known(args[0], s) || !known(out, s)) return usual(s);
          const made = forward(f, [deep(out, s)], s);
          return made?.length === 1 ? eq(args[0], fromValue(made[0]))(s) : null;
        },
      });
    }
    // merge maps with its second map not known (L387). As its own code
    // it never ended: its fold over the second map's entries was searched
    // for a list of every length. It waits for the second map, or for the
    // first and the answer; from those the second map is the answer's
    // entries the first hasn't got, with or without each entry they share,
    // the fewest first, each checked by merging.
    if (f.k === "closure" && f.lambda === mergeMapsDef && !!mergeMapsDef && args.length === 2) {
      const usual = called(f);
      const go: Goal = (s) => {
        if (!(walk(args[1], s) instanceof LVar)) return usual(s);
        if (!known(args[0], s) || !known(out, s)) return wait({ k: "later", text: "merge maps", on: [args[0], args[1], out], ready: (st) => !(walk(args[1], st) instanceof LVar) || (known(args[0], st) && known(out, st)), then: go })(s);
        const entries = (m: Term): [Term, Term][] | null => {
          if (!isData(m) || m.tag !== MAP_V) return null;
          const es: [Term, Term][] = [];
          for (let d = m.fields[0] as Term; ; d = d.fields[1] as Term) {
            if (!isData(d) || (d.tag !== NIL && d.tag !== CONS)) return null;
            if (d.tag === NIL) return es;
            const e = d.fields[0];
            if (!isData(e) || e.tag !== PAIR_V) return null;
            es.push([e.fields[0] as Term, e.fields[1] as Term]);
          }
        };
        const had = entries(deep(args[0], s)), got = entries(deep(out, s));
        if (!had || !got) return usual(s);
        const same = (x: Term, y: Term) => valueEqual(toValue(x)!, toValue(y)!);
        if (had.some(([key]) => !got.some(([g]) => same(g, key)))) return null;
        const shared = got.map(([key, v]) => had.some(([h, hv]) => same(h, key) && same(hv, v)));
        const from = (i: number, chosen: Term[]): Stream => {
          if (i === got.length) return conj(eq(args[1], dataT(MAP_V, [list(chosen)])), usual)(s);
          const e = dataT(PAIR_V, [got[i][0], got[i][1]]);
          return shared[i] ? split(() => from(i + 1, chosen), () => from(i + 1, [...chosen, e])) : from(i + 1, [...chosen, e]);
        };
        return from(0, []);
      };
      return go;
    }
    // floor at a fraction and at an Algebraic, and round, run backwards
    // (L349, Ersagun's card 2026-12-02): every number from the answer up
    // to the next whole one rounds down to it, and the whole one is
    // listed, the answer itself, checked by running it (so an answer that
    // isn't whole has none). ceiling is made of floor, and follows. Run as
    // their own code they listed nothing. (A Float64's floor stays as it
    // was: see S.floor below.)
    if (f.k === "closure" && wholeDown.includes(f.lambda) && args.length === 1) {
      const usual = called(f);
      // At a fraction, the whole one first, then every other fraction
      // that rounds to it, as an Int inside it can say which (Ersagun's
      // card 2026-12-07: floor(as fraction(x) / 3) = 2 lists 6, 7, 8).
      const isFloor = f.lambda === wholeDown[0], isRound = f.lambda === roundDef;
      return wait({
        k: "later", text: "round down", on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        then: (s) => {
          if (known(args[0], s)) return usual(s);
          const whole = conj(eq(args[0], out), usual), n = ground(out, s);
          if (!(isFloor || isRound) || !isData(n) || n.tag !== ratioTag || BigInt(n.fields[1] as Int) !== 1n) return whole(s);
          const w = BigInt(n.fields[0] as Int), half: QB = [1n, 2n];
          const sp: SpanQ = isFloor ? { lo: [w, 1n], hi: [w + 1n, 1n], loIn: true, hiIn: false }
            : { lo: bAdd([w, 1n], bNeg(half)), hi: bAdd([w, 1n], half), loIn: w > 0n, hiIn: w < 0n };
          const other = wait({ k: "test", args: [args[0], out], f: (a, b) => !valueEqual(a, b), text: "not the whole one", asked: { is: "≠", args: [args[0], out] } });
          return disj(whole, conj(spanned(args[0], sp), other, usual))(s);
        },
      });
    }
    // read number run backwards (L350): many texts spell one number
    // ("0.5", ".5", "5e-1"), and the one show writes is listed, checked by
    // reading it. Run as their own code
    // the readers listed nothing: the text's pieces waited for the text.
    if (f.k === "closure" && readers.includes(f.lambda) && args.length === 1) {
      const usual = called(f);
      return wait({
        k: "later", text: "read number", on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        then: (s) => (known(args[0], s) ? usual(s) : conj(eq(args[0], showValue(toValue(deep(out, s))!, code, opts.names ?? stdNames, true, shownBy())), usual)(s)),
      });
    }
    // ascii lowercase and ascii uppercase, backwards (L354): each letter
    // of the answer was itself or the same letter in the other case, so
    // every such text is listed, the answer itself first, and none when
    // the answer holds a letter the function moves. Run as their own code
    // they listed the answer alone: a character's move run backwards gave
    // the one it started from only.
    const cased = f.k === "closure" ? asciiCase.find(([d]) => !!d && d === f.lambda) : undefined;
    if (f.k === "closure" && cased && args.length === 1) {
      const usual = called(f), [, lo, hi, by] = cased;
      return wait({
        k: "later", text: "ascii case", on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        then: (s) => {
          const text = walk(out, s);
          if (known(args[0], s) || typeof text !== "string") return usual(s);
          const letters = [...text];
          const from = (i: number, made: string): Goal => (st) => {
            if (i === letters.length) return eq(args[0], made)(st);
            const c = letters[i], other = String.fromCodePoint(c.codePointAt(0)! - by);
            if (c >= lo && c <= hi) return null;
            return disj(...(other >= lo && other <= hi ? [c, other] : [c]).map((x) => from(i + 1, made + x)))(st);
          };
          return from(0, "")(s);
        },
      });
    }
    // show decimals run backwards for the number (L350): every number
    // that rounds to the text gives it, and the one the text spells is
    // listed (as floor lists the whole one, L349), read at the number's
    // own type and checked by showing it, so "3.1" at 2 places has none.
    // Run as their own code they listed nothing.
    const reads = f.k === "closure" ? decimalsDefs.find(([d]) => !!d && d === f.lambda) : undefined;
    if (f.k === "closure" && reads && args.length === 2) {
      const usual = called(f), reader = reads[1];
      const read = reader ? apply({ k: "closure", lambda: reader, env: new Map() }, [out], args[0]) : builtin(TEXT_OPS.readNumber, [out], args[0], false);
      return wait({
        k: "later", text: "show decimals", on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        // For the places too (L370): as many as the text has digits
        // after its point, none without one. It listed nothing, the
        // digits waiting for how many.
        then: (s) => {
          const o = walk(out, s);
          const places = walk(args[1], s) instanceof LVar && typeof o === "string" ? eq(args[1], norm(BigInt(o.includes(".") ? o.length - o.indexOf(".") - 1 : 0)) as Term) : succeed;
          return conj(places, known(args[0], s) ? usual : conj(read, usual))(s);
        },
      });
    }
    // whole part at an exact number run backwards (L351): as floor (L349,
    // Ersagun's card), every number from the answer up to the next whole
    // one has it, and the whole one is listed, the answer as a number of
    // the input's type, checked by running it. Run as their own code they
    // listed nothing. A fraction's is the answer over 1, made here: a
    // compiled program's solver isn't given as fraction unless it uses it
    // (I426: whole part(x / 2) = 3 listed nothing in compiled JS).
    if (f.k === "closure" && ((f.lambda === wholeOfFraction && !!wholeOfFraction && ratioTag !== undefined) || (f.lambda === wholeOfAlgebraic && !!wholeOfAlgebraic)) && args.length === 1) {
      const usual = called(f);
      const same: Goal = f.lambda === wholeOfFraction ? (s) => eq(args[0], dataT(ratioTag!, [walk(out, s), 1]))(s)
        : builtin(ALGEBRAIC_OPS.fraction, [out, 1], args[0], true);
      return wait({
        k: "later", text: "whole part", on: [args[0], out], ready: (s) => known(args[0], s) || known(out, s),
        then: (s) => (known(args[0], s) ? usual(s) : conj(same, usual)(s)),
      });
    }
    // instant at run backwards (L386): an instant of whole seconds is
    // one date and one time of day, its seconds split at 86400, checked by
    // running it. Run as its own code it listed nothing: the product
    // with the second waited for the day number and the seconds of day.
    if (f.k === "closure" && f.lambda === instantAtDef && !!instantAtDef && !!dateOfDayNumber && !!timeOfSeconds && args.length === 2) {
      const usual = called(f), dateOf = dateOfDayNumber, timeOf = timeOfSeconds;
      return wait({
        k: "later", text: "instant at", on: [args[0], args[1], out], ready: (s) => (known(args[0], s) && known(args[1], s)) || known(out, s),
        then: (s) => {
          if (known(args[0], s) && known(args[1], s)) return usual(s);
          const o = deep(out, s), n = isData(o) && o.tag === INSTANT_V ? o.fields[0] : undefined;
          if (typeof n !== "number" || !Number.isInteger(n)) return null;
          const day = Math.floor(n / 86400);
          const date = apply({ k: "closure", lambda: dateOf, env: new Map() }, [norm(BigInt(day)) as Term], args[0]);
          const time = apply({ k: "closure", lambda: timeOf, env: new Map() }, [norm(BigInt(n - day * 86400)) as Term], args[1]);
          return conj(date, conj(time, usual))(s);
        },
      });
    }
    // json printed run backwards (L381): the text read by json read,
    // run forwards (it reads by descent), where JSON's own reader takes
    // it, and checked by printing it, so only the text json printed
    // writes is listed ("[1, true]" with its space is not). As its own
    // code it listed nothing, and json read run inside the search
    // searched the grammar without end.
    if (f.k === "closure" && f.lambda === jsonPrintedDef && !!jsonPrintedDef && !!jsonReadDef && args.length === 1) {
      const usual = called(f), reader: Closure = { k: "closure", lambda: jsonReadDef, env: new Map() };
      return wait({
        k: "later", text: "json printed", on: [args[0], out], ready: (s) => !(walk(args[0], s) instanceof LVar) || known(out, s),
        then: (s) => {
          const o = walk(out, s);
          if (!(walk(args[0], s) instanceof LVar) || typeof o !== "string") return usual(s);
          try { JSON.parse(o); } catch { return null; }
          const read = forward(reader, [o], s, false, true);
          return read?.length === 1 ? conj(eq(args[0], fromValue(read[0])), usual)(s) : usual(s);
        },
      });
    }
    // date year run backwards (L382): the year's dates, each in turn from
    // its first day, made from their day numbers and checked by running
    // it. Run as its own code it listed nothing: the date was taken apart
    // into a month and a day nothing gave.
    if (f.k === "closure" && f.lambda === dateYearDef && !!dateYearDef && !!dateOfDayNumber && args.length === 1) {
      const usual = called(f), dateOf = dateOfDayNumber;
      return wait({
        k: "later", text: "date year", on: [args[0], out], ready: (s) => !(walk(args[0], s) instanceof LVar) || known(out, s),
        then: (s) => {
          const o = walk(out, s);
          if (!(walk(args[0], s) instanceof LVar) || (typeof o !== "bigint" && !(typeof o === "number" && Number.isInteger(o)))) return usual(s);
          // The day number of 1 January (days from civil, as day number's).
          const first = (year: bigint) => { const y = year - 1n, era = (y >= 0n ? y : y - 399n) / 400n, yoe = y - era * 400n; return era * 146097n + yoe * 365n + yoe / 4n - yoe / 100n + 306n - 719468n; };
          const y = BigInt(o), from = first(y), to = first(y + 1n);
          const day = (n: bigint): Stream => (n >= to ? null : split(() => conj(apply({ k: "closure", lambda: dateOf, env: new Map() }, [norm(n) as Term], args[0]), usual)(s), () => day(n + 1n)));
          return day(from);
        },
      });
    }
    // divided or run backwards for either number (L383): the one with
    // a / b the answer, or b 0 where the answer is the otherwise, each
    // checked by running it. Its body is a first over the division, which waits
    // for b, so `divided or(6, x, 0) = 2` listed nothing.
    if (f.k === "closure" && f.lambda === dividedOr && dividedOr !== undefined && args.length === 3) {
      const usual = called(f), found = conj(disj(builtin(B.div, [args[0], args[1]], out), eq(args[1], 0)), usual);
      return wait({
        k: "later", text: "divided or", on: [args[1], args[0], out], ready: (s) => (known(args[0], s) ? known(args[1], s) || known(out, s) : known(args[1], s) && known(out, s)),
        then: (s) => (known(args[0], s) && known(args[1], s) ? usual(s) : found(s)),
      });
    }
    if (f.k === "closure" && f.lambda === intMod && intMod !== undefined && args.length === 2) {
      const usual = called(f), nearest = builtin(INT_OPS.remainder, args, out, false);
      return (s) => {
        const int = (t: Term) => { const v = walk(t, s); return typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint"; };
        // The answer unknown too is remainder's (I421): bounded to the
        // divisor's side, so mod(x, 5) + quotient(x, 5) = 5 lists 25, 21, …
        const by = walk(args[1], s);
        return walk(args[0], s) instanceof LVar && int(args[1]) && BigInt(by as Int) !== 0n ? nearest(s) : usual(s);
      };
    }
    if (f.k === "closure" && f.lambda === fractionMod && fractionMod !== undefined && args.length === 2) {
      const usual = called(f);
      return (s) => {
        const value = (t: Term): [bigint, bigint] | undefined => { const g = ground(t, s); return isData(g) && g.tag === ratio ? [BigInt(g.fields[0] as Int), BigInt(g.fields[1] as Int)] : undefined; };
        const by = value(args[1]), o = value(out);
        if (!(walk(args[0], s) instanceof LVar) || !by || !o) return usual(s);
        // Over one bottom: what is left r, a step b.
        const bottom = o[1] * by[1], r = o[0] * by[1], b = by[0] * o[1], size = (v: bigint) => (v < 0n ? -v : v);
        if (b === 0n || (r !== 0n && r < 0n !== b < 0n) || size(r) >= size(b)) return null;
        const gcd = (x: bigint, y: bigint): bigint => (y === 0n ? x : gcd(y, x % y));
        const lowest = (top: bigint) => { const g = gcd(size(top), bottom); return dataT(ratioTag!, [norm(top / g) as Term, norm(bottom / g) as Term]); };
        return family(r, b, s, (top) => eq(args[0], lowest(top)));
      };
    }
    if (f.k === "closure") return called(f);
    const t = nodes[f.id];
    // A path of the search that stops the program gives no answer
    // (L377). abort was built as a value of its message, and where that
    // went into arithmetic the search broke with JavaScript's own error
    // (duration read run backwards: "Cannot convert [object Object] to a
    // BigInt"). A call with its inputs known runs forwards, and stops
    // the program as ever.
    if (f.id === ABORT_OP) return () => null;
    if (t.kind === "variant") return eq(out, dataT(f.id, args));
    if (t.kind === "field") {
      // A projection run backwards builds a record with that field known.
      const td = nodes[(nodes[owner.get(f.id)!] as NodeOf<"def">).body!] as NodeOf<"typedef">;
      const v = td.variants[0];
      const i = (nodes[v] as NodeOf<"variant">).fields.indexOf(f.id);
      return (s0) => {
        const [fs, s] = freshVars(s0, fieldCount(v));
        fs[i] = out as LVar;
        return eq(args[0], dataT(v, fs))(s);
      };
    }
    return builtin(f.id, args, out);
    function called(c: Extract<typeof f, { k: "closure" }>): Goal {
      const searched = (): Goal => {
        // A mode the plan chose with the value known, where the value
        // isn't there yet (L392: what reads it waited for this call to
        // make it), is not the mode it is in.
        // Forwards, that is: its inputs are there in shape, and the steps
        // that need an item not known yet wait for it.
        // Nor, where the plan gave no mode, is an input that is there in
        // shape one to search for (L392b): matrix entry read the matrix
        // [[1, x], [3, 4]] as not known, and listed nothing.
        const g = invoke(c, args, out, mode), now = invoke(c, args, out, mode && { known: args.map((_, i) => String(i)), spec: mode.spec });
        const shapedNow: Goal = (s) => invoke(c, args, out, { known: [...args.map((_, i) => String(i)), ...(known(out, s) ? ["out"] : [])], spec: modeNow(args, out, s).spec })(s);
        // And where an input isn't there either (L393), it is the mode
        // without the value: value at(put(m, 2, x), 2) = 9 ran put as if
        // its map were known, made a map of unknown entries, and value at
        // searched those without end.
        const ins = mode ? mode.known.filter((x) => x !== "out") : [];
        const less = invoke(c, args, out, mode && { known: ins, spec: mode.spec });
        // And where the value is there in shape and an input isn't
        // (L409), a call whose value fixes its list's length runs from the
        // value too: map in range from(2, x), its answer three unknown
        // items from length, ran as if its answer weren't there, and
        // searched for its list without end.
        const fixes = (c.lambda === mapDef || c.lambda === appendDef) && args.length === 2 || (c.lambda === reverseDef || c.lambda === sortDef || c.lambda === numberedDef) && args.length === 1;
        const more = fixes && mode && !mode.known.includes("out") ? invoke(c, args, out, { known: [...mode.known, "out"], spec: mode.spec }) : g;
        // An answer that is the next part of a text to be cut (I2056) is
        // waited for: it comes once all that can run has.
        const pick: Goal = (s) => (mode?.known.includes("out") && walk(out, s) instanceof LVar && cutNext(walk(out, s) as LVar, s) ? wait({ k: "later", text: "a text cut", on: [out], asked: { of: c, args, out }, ready: (t) => !(walk(out, t) instanceof LVar), then: (t) => pick(t) })
          : args.every((a) => !(walk(a, s) instanceof LVar)) ? (mode?.known.includes("out") && walk(out, s) instanceof LVar ? now : !mode && args.some((a) => !known(a, s)) ? shapedNow : g)
          : mode?.known.includes("out") && walk(out, s) instanceof LVar && ins.length > 0 && ins.every((x) => !(walk(args[Number(x)], s) instanceof LVar)) ? less
          : !(walk(out, s) instanceof LVar) ? more : g)(s);
        return isRecursive(c.lambda) ? step((s) => (outOfReach(c, args, out, s) ? null : pick(s))) : pick;
      };
      // attempt of an action that may stop: when it does isn't searched for,
      // so that it did is left over, and run once the action is known (I4017:
      // attempt(...) = done(5) had no answer).
      const stopped: Goal = (s0) => {
        const act = walk(args[0], s0) as unknown as Closure;
        const does = act?.k === "closure" ? ownEffects(code, ready!.info ??= infer(code), (nodes[act.lambda] as NodeOf<"lambda">).body) : null;
        if (does && !does.has(ABORT)) return null;
        const alone = !!does && [...does].every((e) => e === ABORT || e === DIVERGE || e === CHOICE);
        const [[why], s] = freshVars(s0, 1), gave = dataT(OUTCOME_V.refused, [why]);
        return conj(eq(out, gave), wait({ k: "later", text: "attempt", asked: { of: c, args, out: gave }, on: actionReads(args[0], s), ready: (s1) => alone && known(args[0], s1), then: (s1) => {
          const r = forward(c, args, s1, false, true, true);
          return r ? disj(...r.map((v) => eq(gave, fromValue(v))))(s1) : null;
        } }))(s);
      };
      const all = (): Goal => (c.lambda === attemptDef ? disj(searched(), stopped) : searched());
      return (s) => {
        const known = forward(c, args, s);
        // A test run on a piece of the text that passes reads the piece
        // (a name checked for letters).
        const r = s.read;
        if (known && r && known.some((v) => isData(v) && v.tag === TRUE) && known.some((v) => unify(out, fromValue(v), s))) for (const a of args) {
          const t = walk(a, s), p = typeof t === "string" ? placeOf(r, t) : undefined;
          if (p !== undefined) reached(r, p + (t as string).length);
        }
        if (known) return disj(...known.map((v) => eq(out, fromValue(v))))(s);
        // Inside a tabled search, a recursive call on a known text with more
        // than one input not yet known waits until at most one is: its
        // table would otherwise hold answers that leave them open (a
        // grammar's binding strength, worked out from the operator read
        // next to it).
        const opens = (st: State) => args.filter((a) => walk(a, st) instanceof LVar).length;
        if (budget !== null && typeof walk(out, s) === "string" && opens(s) > 1 && isRecursive(c.lambda)) {
          return wait({ k: "later", text: "a call waiting for its inputs", on: args, ready: (st) => opens(st) <= 1, then: (st) => {
            const kept = tabled(c, args, out, st);
            return kept !== undefined ? kept : all()(st);
          } })(s);
        }
        const kept = tabled(c, args, out, s);
        return kept !== undefined ? kept : all()(s);
      };
    }
  }

  // The prelude's fraction arithmetic, run as one relation instead of
  // through its Int steps: as with Int add, any two sides give the third,
  // exactly, so x·(1/3) + 1/2 = 5/6 finds x = 1. Through the steps it
  // couldn't: undoing lowest terms has every multiple as an answer. Prior
  // art: Prolog's CLP(Q) (Holzbaur's clpqr), constraints over the rationals.
  function fractionGoal(op: FractionOp, args: Term[], out: Term): Goal {
    const wait = waits(preludeDef(op)!, args, out);
    const sides = [...args, out];
    const value = (t: Term, s: State): Q | undefined => {
      const g = ground(t, s);
      return isData(g) && g.tag === ratio ? [g.fields[0] as Int, g.fields[1] as Int] : undefined;
    };
    const known = (s: State) => sides.map((t) => value(t, s));
    // The answer unknown but between two fractions, and one input unknown
    // (the others known): the input is between two fractions too, or, an
    // Int over a known bottom, each whole number that fits.
    const spanStep = (s: State): Goal | undefined => {
      const xs = known(s), o = spanOf(out, s);
      if (!o || xs[sides.length - 1] || xs.filter((x) => !x).length !== 2) return undefined;
      const i = xs.findIndex((x) => !x), other = xs.find((x, j) => x && j !== sides.length - 1);
      const b: QB | undefined = other && [BigInt(other[0]), BigInt(other[1])];
      let at: SpanQ | undefined;
      if (op === "negate fraction") at = spanNeg(o);
      else if (!b) return undefined;
      else if (op === "add fractions") at = spanAdd(o, bNeg(b));
      else if (op === "subtract fractions") at = i === 0 ? spanAdd(o, b) : spanAdd(spanNeg(o), b);
      else if (op === "multiply fractions") at = b[0] === 0n ? undefined : spanMul(o, [b[1], b[0]]);
      else if (op === "divide fractions") at = i === 0 && b[0] !== 0n ? spanMul(o, b) : undefined;
      if (!at) return undefined;
      const t = walk(sides[i], s);
      if (t instanceof LVar) return spanOf(t, s) ? undefined : conj(spanned(t, at), fractionGoal(op, args, out));
      if (!isData(t) || t.tag !== ratio) return undefined;
      const top = walk(t.fields[0], s), bottom = walk(t.fields[1], s);
      if (!(top instanceof LVar) || (typeof bottom !== "number" && typeof bottom !== "bigint") || BigInt(bottom) === 0n) return undefined;
      const wholes = spanWholes(spanMul(at, [BigInt(bottom), 1n]));
      if (!wholes) return undefined;
      return conj(disj(...wholes.map((k) => eq(top, norm(k)))), fractionGoal(op, args, out));
    };
    return wait({
      k: "later", text: op, on: sides, ready: (s) => known(s).filter((x) => !x).length <= 1 || !!spanStep(s), then: (s) => {
        if (known(s).filter((x) => !x).length > 1) return spanStep(s)!(s);
        const xs = known(s);
        const i = xs.findIndex((x) => !x);
        const at = i < 0 ? sides.length - 1 : i;
        const r = solveFraction(op, at, xs);
        // Free: every value fits (0 · x = 0), so the side stays unknown.
        return r === "free" ? succeed(s) : r ? eq(sides[at], dataT(ratio!, r))(s) : null;
      },
    });
  }

  // The grammar pieces run backwards (L70a, GRAMMARS-2026-11-02): each
  // prints one way and reads several, as Boomerang's lenses choose one
  // canonical text. `spaced(t)` reads t with any spaces around it, none
  // too. `optional parens(needed, t)` reads t, unless needed, or t in
  // parentheses (matched to each other, any number of pairs), whatever
  // was needed.
  // They wait for the text even when their inputs are known: in
  // `l ++ spaced(op) ++ r` read backwards, printing " + " first would pin
  // the spaces down. A printer called with all its inputs known runs
  // forwards before it gets here (apply's `forward`).
  function grammarGoal(op: GrammarOp, args: Term[], out: Term): Goal {
    const wait = waits(preludeDef(op)!, args, out);
    return wait({
      k: "later", text: op, on: [...args, out], ready: (s) => known(out, s), then: (s) => {
        const text = walk(out, s) as string;
        const r = s.read, p = r && placeOf(r, text);
        if (op === "spaced") {
          const trimmed = text.replace(/^ +| +$/g, "");
          if (p !== undefined) place(r!, trimmed, p + (text.length - text.trimStart().length));
          return eq(args[0], trimmed)(s);
        }
        const [needed, t] = args;
        const inside: string[] = [];
        let x = text;
        for (; wrapped(x); x = x.slice(1, -1)) {
          inside.push(x.slice(1, -1));
          if (p !== undefined) { reached(r!, p + inside.length); place(r!, x.slice(1, -1), p + inside.length); }
        }
        // An open parenthesis that isn't closed: its close was looked for
        // at the end.
        // at the end, or where the reading inside it got to.
        if (p !== undefined && x.startsWith("(") && !wrapped(x)) {
          const start = p + inside.length, end = start + x.length;
          expect(r!, r!.at > start && r!.at < end ? r!.at : end, '")"');
        }
        return disj(conj(eq(needed, fromValue(bool(false))), eq(t, text)), ...inside.map((x) => eq(t, x)))(s);
      },
    });
  }

  // With two or more sides unknown, an Int add, subtract, negate or
  // multiply is also given to the equation solver, its unknowns whole, so
  // x · x + x = 12 finds 3 and −4 as at Float64 (L90). The operation's own
  // wait still checks each answer exactly.
  // An Int operation given a number that isn't whole (a Float64 at a
  // port of Int's) says so, in Ters's words (I227).
  function wholes(id: Id, xs: unknown[]): void {
    const x = xs.find((v) => typeof v === "number" && !Number.isInteger(v));
    if (x !== undefined) throw new NotInvertible(`${stdNames[id] ?? id} is Int's here, and ${x} isn't a whole number: give whole numbers, or make it Float64 (write 1.0 for 1 where the function is defined)`);
  }
  function intEquation(id: Id, args: Term[], out: Term, g: Goal): Goal {
    const op = id === INT_OPS.add ? "add" : id === INT_OPS.sub ? "sub" : id === INT_OPS.mul ? "mul" : "neg";
    return (s) => {
      if ([...args, out].filter((t) => walk(t, s) instanceof LVar).length < 2) return g(s);
      const es = args.map((a) => toExpr(a, s)), o = toExpr(out, s);
      if (!o || es.some((e) => !e)) return g(s);
      return g({ ...s, eqs: [...s.eqs, { lhs: o, rhs: ecall(op, ...es) as Expr, whole: true }] });
    };
  }

  function builtin(id: Id, args: Term[], out: Term, plain = false): Goal {
    const g = reading(id, args, out, plain);
    return (s) => {
      if (!overflows || !args.some((a) => tooBig(walk(a, s)))) return g(s);
      // + − · and ∞ / x carry it on; the rest that read a number use it. In
      // a list or a record it isn't looked at. A way only tried ends where
      // it is reckoned with again, so that Fibonacci numbers past the
      // Float64s end a search; an answer that reckons with one and then
      // drops it is missed.
      const xs = args.map((a) => walk(a, s)), op = NUMERIC[id];
      if (op === "add" || op === "sub" || op === "mul" || op === "neg" || op === "abs" || (op === "div" && !tooBig(xs[1]))) {
        if (s.began !== splits) return null;
        const o = walk(out, s);
        return typeof o === "number" && !tooBig(o) || (op === "div" && xs[1] === 0) ? null : o instanceof LVar ? eq(o, NaN)(s) : unit(s);
      }
      const t = SIGS[id]?.(new Subst());
      if (op || id === S.equal || id === COMPARE || (t?.t === "fn" && xs.some((x, i) => { const p = t.params[i]; return tooBig(x) && p?.t === "con" && p.id === NUMBER; }))) overflowed();
      return g(s);
    };
  }
  function reading(id: Id, args: Term[], out: Term, plain: boolean): Goal {
    const wait = waits(id, args, out);
    // An Int to a known whole power of 1 or more, the Int unknown: the
    // product written out is its equation, whole, as x · x's is, so
    // power(x, 2) = 4 finds 2 and −2 (L299p). The power itself then runs
    // forwards on each answer and checks it exactly.
    if (id === INT_OPS.power && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const x = walk(args[0], s), n = walk(args[1], s);
        const times = typeof n === "number" || typeof n === "bigint" ? Number(n) : 0;
        // The power unknown, the Int and the answer known (L329).
        const whole = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        const ov = walk(out, s);
        // To the power 0 every Int is 1, so any fits 1 (L415), none another.
        if (x instanceof LVar && whole(n) && BigInt(n) === 0n && whole(ov)) return BigInt(ov) === 1n ? succeed(bounding(x, undefined, undefined, s, true)!) : null;
        if (n instanceof LVar && whole(x) && whole(ov)) return disj(...exponents([BigInt(x), 1n], [BigInt(ov), 1n], false).map((e) => eq(args[1], norm(e) as Term)))(s);
        const o = toExpr(out, s);
        if (!(x instanceof LVar) || !o || times < 1 || times > POWER_MOST) return usual(s);
        const xe = evar(`?${x.n}`) as Expr;
        let product = xe;
        for (let i = 1; i < times; i++) product = ecall("mul", product, xe) as Expr;
        const checked = wait({ k: "later", text: "a power checked", on: [args[0]], ready: (st) => !(walk(args[0], st) instanceof LVar), then: usual });
        return checked({ ...s, eqs: [...s.eqs, { lhs: o, rhs: product, whole: true }] });
      };
    }
    // compare run backwards from "same" (L364): the two are one value,
    // so the one not known is the other (has item(as set([1, x]), 5) =
    // true finds 5). It waited for both before.
    if (id === COMPARE && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const o = walk(out, s);
        return isData(o) && o.tag === ORDER_VALUES[1].tag && (!known(args[0], s) || !known(args[1], s)) ? eq(args[0], args[1])(s) : usual(s);
      };
    }
    // An Int's size run backwards (L308): abs(x) = 2 is 2 and −2, the
    // nearer to 0 and the positive first; none for a negative size.
    if (id === INT_OPS.abs && !plain && args.length === 1) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const x = walk(args[0], s), o = walk(out, s);
        // Neither known: its two arms (L420), x and above 0 or below and
        // its negative, each a whole equation for the solver beside the
        // others. abs(x) + x = 4 is 2 from the first, and abs(x) + x = 0
        // is 0 and then every Int below, the second's x + −x = 0 holding
        // for each. One equation of abs, the scan's, missed the second.
        if (x instanceof LVar && o instanceof LVar) {
          const arm = (lo: bigint | undefined, hi: bigint | undefined, g: Goal): Goal => (st) => { const t = bounding(x, lo, hi, st); return t ? conj(g, usual)(t) : null; };
          return disj(arm(0n, undefined, eq(out, args[0])), arm(undefined, -1n, builtin(INT_OPS.neg, [args[0]], out)))(s);
        }
        if (!(x instanceof LVar) || (typeof o !== "number" && typeof o !== "bigint")) return usual(s);
        if (o < 0) return null;
        return o == 0 ? eq(args[0], o)(s) : disj(eq(args[0], o), eq(args[0], -o))(s);
      };
    }
    // An Int's range run backwards (L336): range(x) = [0, 1, 2] is 3, the
    // answer's length, checked by running it (so [0, 2] has none). An
    // empty answer has 0 and every negative: the nearer to 0 first,
    // PERIODS of them, as a periodic family's are. It listed nothing: the
    // Float64 range's rule read only a Float64.
    // An Int comparison with its answer known and one side not (L404):
    // that side is bounded, for the end to try what is left between two
    // bounds, and it waits as ever. keep([1, 2, 3, 4], (y) => x < y)
    // listed nothing, where the tests said 2 <= x < 3.
    if (id === INT_OPS.less && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      const go: Goal = (s) => {
        const [a, b] = args.map((t) => walk(t, s)), o = walk(out, s);
        const int = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        // Its answer not there yet (an if's test, which the arm chosen
        // gives): it waits for it.
        if (o instanceof LVar && (a instanceof LVar) !== (b instanceof LVar)) return wait({ k: "later", text: "less than", on: [out, ...args], ready: (st) => !(walk(out, st) instanceof LVar) || args.every((t) => !(walk(t, st) instanceof LVar)), then: go })(s);
        if (!isData(o) || (o.tag !== TRUE && o.tag !== FALSE) || (a instanceof LVar) === (b instanceof LVar)) return usual(s);
        const yes = o.tag === TRUE;
        if (a instanceof LVar && int(b)) { const st = yes ? bounding(a, undefined, BigInt(b) - 1n, s) : bounding(a, BigInt(b), undefined, s); return st ? usual(st) : null; }
        if (b instanceof LVar && int(a)) { const st = yes ? bounding(b, BigInt(a) + 1n, undefined, s) : bounding(b, undefined, BigInt(a), s); return st ? usual(st) : null; }
        return usual(s);
      };
      return go;
    }
    if (id === INT_OPS.range && !plain && args.length === 1) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        if (!(walk(args[0], s) instanceof LVar)) return usual(s);
        if (walk(out, s) instanceof LVar) return usual(counting(args[0], s));
        const length = spine(out, s)?.length;
        if (length === undefined) return usual(s);
        if (length > 0) return conj(eq(args[0], norm(BigInt(length)) as Term), usual)(s);
        const from = (k: number): Stream => (k > PERIODS ? null : split(() => eq(args[0], norm(BigInt(-k)) as Term)(s), () => from(k + 1)));
        return from(0);
      };
    }
    // An Int's remainder run backwards (L310): remainder(x, 3) = 1 is 1,
    // −2, 4, −5, … Endlessly many, so as a periodic family's are: the
    // nearer to 0 first, the positive first, PERIODS rounds of them. None
    // where the remainder couldn't be one (by 0, the wrong sign, too big).
    if (id === INT_OPS.remainder && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const x = walk(args[0], s), by = walk(args[1], s), o = walk(out, s);
        const int = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        // Neither known: the remainder is between 0 and the divisor, on
        // its side (I413): remainder(x, 4) + x = 14 tries 0 to 3 for it.
        if (x instanceof LVar && int(by) && BigInt(by) !== 0n && o instanceof LVar) {
          const b = BigInt(by), t = b > 0n ? bounding(o, 0n, b - 1n, s) : bounding(o, b + 1n, 0n, s);
          return t ? usual(t) : null;
        }
        // The divisor unknown (I424): remainder(100, x) = 0 is each
        // divisor of 100, either sign. x divides a − r, and r is 0 or on
        // x's side and nearer 0: listed nearest 0 first, the positive
        // first. An a − r of 0 has endlessly many (every x past r) and
        // waits as before.
        if (int(x) && by instanceof LVar && int(o) && BigInt(x) !== BigInt(o)) {
          const r = BigInt(o), d0 = BigInt(x) - r, d = d0 < 0n ? -d0 : d0;
          const fits = (v: bigint) => r === 0n || (r < 0n === v < 0n && (r < 0n ? -r : r) < (v < 0n ? -v : v));
          // Each divisor of d once, the ones up to √d as found, the rest
          // after them, largest pair first so they come out ascending.
          const big: bigint[] = [];
          const sizes = (i: bigint): Stream => {
            if (s.spend && !s.spend()) return null;
            if (i * i > d) return from(big.length - 1);
            if (d % i !== 0n) return sizes(i + 1n);
            if (i * i !== d) big.push(d / i);
            return both(i, () => sizes(i + 1n));
          };
          const from = (k: number): Stream => (k < 0 ? null : both(big[k], () => from(k - 1)));
          const both = (v: bigint, rest: () => Stream): Stream => {
            const tries = [v, -v].filter(fits);
            const go = (j: number): Stream => (j >= tries.length ? rest() : split(() => conj(eq(args[1], norm(tries[j]) as Term), usual)(s), () => go(j + 1)));
            return go(0);
          };
          return sizes(1n);
        }
        // The divisor and the remainder unknown (I429): remainder(100, x)
        // + x = 20 is 16 and 20. Each divisor up to the dividend's size,
        // nearest 0 first, the positive first, with its remainder; past
        // it either way the remainder is the dividend itself on its own
        // side, or the dividend plus the divisor on the other, so those
        // are one bounded try each.
        if (int(x) && by instanceof LVar && o instanceof LVar) {
          const a = BigInt(x), size = a < 0n ? -a : a;
          const fmod = (p: bigint, d: bigint) => { const v = p % d; return v !== 0n && (v < 0n) !== (d < 0n) ? v + d : v; };
          const at = (b: bigint) => conj(eq(args[1], norm(b) as Term), eq(out, norm(fmod(a, b)) as Term));
          const beyond = (up: boolean): Goal => (st) => {
            const t = up ? bounding(by, size + 1n, undefined, st) : bounding(by, undefined, -size - 1n, st);
            if (!t) return null;
            // The divisor found by another equation is held past the end.
            const past = wait({ k: "later", text: "remainder", on: [args[1]], ready: (st2) => known(args[1], st2), then: (st2) => { const b = BigInt(walk(args[1], st2) as Int); return (up ? b > size : b < -size) ? succeed(st2) : null; } });
            if (a === 0n || (a > 0n) === up) return conj(eq(out, norm(a) as Term), past, usual)(t);
            const sum = { lhs: evar(`?${o.n}`) as Expr, rhs: ecall("add", enum_(Number(a)), evar(`?${by.n}`)) as Expr, whole: true };
            return conj(past, usual)({ ...t, eqs: [...t.eqs, sum] });
          };
          const next = (k: bigint): Stream => {
            if (k > size) return split(() => beyond(true)(s), () => beyond(false)(s));
            if (s.spend && !s.spend()) return null;
            return split(() => at(k)(s), () => split(() => at(-k)(s), () => next(k + 1n)));
          };
          return next(1n);
        }
        if (!(x instanceof LVar) || !int(by) || !int(o)) return usual(s);
        const b = BigInt(by), r = BigInt(o), size = (v: bigint) => (v < 0n ? -v : v);
        if (b === 0n || (r !== 0n && r < 0n !== b < 0n) || size(r) >= size(b)) return null;
        return family(r, b, s, (x) => eq(args[0], norm(x) as Term));
      };
    }
    // Lowest terms run backwards (L417), one side and the answer known:
    // lowest terms(x, 4) = (1, 2) is 2, the top scaled to the bottom,
    // lowest terms(3, x) = (1, 2) is 6, and none where it doesn't divide.
    // A 0 that leaves the other side open (a bottom of 0, a top of 0)
    // runs as before. The answer is checked by running it.
    if (id === INT_OPS.lowestTerms && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const [x, y] = args.map((t) => walk(t, s)), o = ground(out, s);
        const int = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        if (!isData(o) || o.fields.length !== 2 || !o.fields.every(int) || (x instanceof LVar) === (y instanceof LVar)) return usual(s);
        const [p, q] = o.fields.map((f) => BigInt(f as Int));
        const [unknown, known, top, bottom] = x instanceof LVar ? [args[0], y, p, q] : [args[1], x, q, p];
        if (!int(known) || BigInt(known) === 0n || bottom === 0n) return usual(s);
        const v = top * BigInt(known);
        return v % bottom === 0n ? conj(eq(unknown, norm(v / bottom) as Term), usual)(s) : null;
      };
    }
    // An Int's bits run backwards (L416, L418), one side and the answer known:
    // xor's other side is the answer xor it (int bits xor(x, 12) = 5 is
    // 9); or's is the answer's bits outside it with any of its own, a
    // few when it is not negative (int bits or(x, 12) = 13 is 1, 5, 9
    // and 13, the nearest 0 first), none when the answer lacks one of
    // them. shifted down(x, n) = o for n of 0 or more is quotient(x, 2ⁿ)
    // = o, 12 to 15 for n 2 and o 3; for a negative n, the one shifted
    // back, if it shifts there.
    if ((id === INT_OPS.bitXor || id === INT_OPS.bitOr || id === INT_OPS.bitAnd || id === INT_OPS.shiftDown) && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      return (s) => {
        const [x, y, o] = [args[0], args[1], out].map((t) => walk(t, s));
        const int = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        if (!int(o)) return usual(s);
        const ov = BigInt(o);
        if (id === INT_OPS.shiftDown) {
          if (!(x instanceof LVar) || !int(y)) return usual(s);
          const n = BigInt(y);
          if (n >= 0n) return builtin(INT_OPS.quotient, [args[0], norm(1n << n) as Term], out)(s);
          return ov % (1n << -n) === 0n ? eq(args[0], norm(ov >> -n) as Term)(s) : null;
        }
        const [unknown, k] = x instanceof LVar && int(y) ? [args[0], BigInt(y)] : y instanceof LVar && int(x) ? [args[1], BigInt(x)] : [undefined, 0n];
        if (unknown === undefined) return usual(s);
        if (id === INT_OPS.bitXor) return eq(unknown, norm(ov ^ k) as Term)(s);
        // and's are endless, any bits outside k (L418): int bits and(x,
        // 12) = 4 is 4, 5, 6, 7, −9 and on, the nearest 0 first, each Int
        // tried a step; none where the answer has a bit k lacks.
        if (id === INT_OPS.bitAnd) {
          if ((ov & ~k) !== 0n) return null;
          const next = (n: bigint): Stream => {
            for (;;) {
              if (s.spend && !s.spend()) return null;
              const later = n > 0n ? -n : 1n - n;
              if ((n & k) === ov) return split(() => eq(unknown, norm(n) as Term)(s), () => next(later));
              n = later;
            }
          };
          return next(0n);
        }
        if ((ov | k) !== ov || k < 0n) return (ov | k) !== ov ? null : usual(s);
        // The answer's bits outside k, with each choice of k's: the
        // nearest 0 first, so up from the least where that is 0 or more,
        // down from the most where it is negative.
        const base = ov & ~k, up = base >= 0n;
        const next = (sub: bigint): Stream => {
          if (s.spend && !s.spend()) return null;
          const later = up ? ((sub | ~k) + 1n) & k : (sub - 1n) & k;
          return split(() => eq(unknown, norm(base | sub) as Term)(s), () => (sub === (up ? k : 0n) ? null : next(later)));
        };
        return next(up ? 0n : k);
      };
    }
    // An Int as a Float64 run backwards (I419): as float64(n) = 3.0 is 3.
    // A Float64 past 2⁵³ is the nearest of a run of Ints, each of which
    // rounds to it (ties to the even one), the one written first and then
    // outwards; one with a fraction part is none.
    if (id === INT_OPS.toNumber && !plain && args.length === 1) {
      const usual = builtin(id, args, out, true);
      const self: Goal = (s) => {
        const x = walk(args[0], s), o = walk(out, s);
        // Worked out by undoing operations, it is beside the whole number
        // that gives the answer asked for, as each step rounds (I2054).
        if (x instanceof LVar && typeof o === "number" && s.guessed && out instanceof LVar) {
          const root = rootOf(out, s)!;
          let g: Marked | undefined = s.guessed;
          while (g && rootOf(g.v, s)!.n !== root.n) g = g.next;
          if (g) {
            const w = ofWhole(s, root), run = ofInt(s, root, w, (v, t) => self({ ...t, guessed: undefined, sub: t.sub.set(root.n, v) }));
                        if (run) return run();
            const near = wholesNear(w, o);
            if (near) return split(() => disj(...near.fits.map((v): Goal => (t) => { const a = again(w, v, t); return self({ ...a, guessed: undefined, sub: a.sub.set(root.n, v) }); }))(s), () => (near.unsure ? wait({ k: "later", text: "a whole number", on: [args[0]], ready: (st) => !(walk(args[0], st) instanceof LVar), then: usual })(s) : null));
          }
        }
        if (!(x instanceof LVar) || typeof o !== "number" || !Number.isInteger(o)) {
          // Whichever is known first, the other follows.
          if (x instanceof LVar && o instanceof LVar) return wait({ k: "later", text: id, on: [args[0], out], ready: (st) => !(walk(args[0], st) instanceof LVar && walk(out, st) instanceof LVar), then: self })({ ...s, floats: { v: o, next: s.floats } });
          return x instanceof LVar && typeof o === "number" ? null : usual(s);
        }
        const c = BigInt(o), fits = (v: bigint) => Number(v) === o;
        const next = (k: bigint): Stream => {
          if (s.spend && !s.spend()) return null;
          const up = fits(c + k), down = k > 0n && fits(c - k);
          if (!up && !down) return null;
          const here = [...(up ? [c + k] : []), ...(down ? [c - k] : [])];
          return split(() => disj(...here.map((v) => eq(args[0], norm(v) as Term)))(s), () => next(k + 1n));
        };
        return next(0n);
      };
      return self;
    }
    // An Int's quotient run backwards (L317): quotient(x, 3) = 2 is 6, 7
    // and 8, as many as the divisor's size (division rounds down), the
    // nearer to 0 first and the positive first. One at a time, each a step:
    // a large divisor's are many.
    if (id === INT_OPS.quotient && !plain && args.length === 2) {
      const usual = builtin(id, args, out, true);
      const self: Goal = (s) => {
        const x = walk(args[0], s), by = walk(args[1], s), o = walk(out, s);
        const int = (v: unknown): v is Int => typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
        // Neither known: x is b·q + r, r between 0 and b on b's side, an
        // equation beside the others (I417: quotient(x, 4) + x = 25 is 20,
        // and remainder(x, 4) + quotient(x, 4) = 6 is 24, 21, 18 and 15).
        // The quotient then runs forwards on the x found, and checks it.
        if (x instanceof LVar && o instanceof LVar && int(by) && BigInt(by) !== 0n) {
          const b = BigInt(by), [[r], s0] = freshVars(s, 1), t = b > 0n ? bounding(r, 0n, b - 1n, s0) : bounding(r, b + 1n, 0n, s0);
          if (!t) return null;
          const step = ecall("add", ecall("mul", enum_(Number(b)), evar(`?${o.n}`)), evar(`?${r.n}`)) as Expr;
          // And once the quotient is known first, it runs backwards.
          const later = wait({ k: "later", text: "quotient", on: [out], ready: (st) => known(out, st) && !known(args[0], st), then: self });
          // r is x's remainder, worked out once x is known.
          const rest = builtin(INT_OPS.remainder, [args[0], args[1]], r, true);
          return conj(usual, later, rest)({ ...t, eqs: [...t.eqs, { lhs: evar(`?${x.n}`) as Expr, rhs: step, whole: true }] });
        }
        // The divisor and the quotient unknown (I428): quotient(100, x) + x
        // = 25 is 5 and 20. Each divisor up to the dividend's size, nearest
        // 0 first, the positive first, with its quotient; past it either
        // way the quotient is one number (0, or −1 on the other side), so
        // those are one bounded try each.
        if (int(x) && by instanceof LVar && o instanceof LVar) {
          const a = BigInt(x), size = a < 0n ? -a : a;
          const fdiv = (p: bigint, d: bigint) => { const v = p / d; return p % d !== 0n && (p < 0n) !== (d < 0n) ? v - 1n : v; };
          const at = (b: bigint) => conj(eq(args[1], norm(b) as Term), eq(out, norm(fdiv(a, b)) as Term));
          const beyond = (up: boolean): Goal => (st) => {
            const t = up ? bounding(args[1], size + 1n, undefined, st) : bounding(args[1], undefined, -size - 1n, st);
            const q = up ? (a >= 0n ? 0n : -1n) : (a > 0n ? -1n : 0n);
            // The divisor found by another equation is held past the end.
            const past = wait({ k: "later", text: "quotient", on: [args[1]], ready: (st2) => known(args[1], st2), then: (st2) => { const b = BigInt(walk(args[1], st2) as Int); return (up ? b > size : b < -size) ? succeed(st2) : null; } });
            return t ? conj(eq(out, norm(q) as Term), past, usual)(t) : null;
          };
          const next = (k: bigint): Stream => {
            if (k > size) return split(() => beyond(true)(s), () => beyond(false)(s));
            if (s.spend && !s.spend()) return null;
            return split(() => at(k)(s), () => split(() => at(-k)(s), () => next(k + 1n)));
          };
          return next(1n);
        }
        // The divisor unknown (I423): quotient(100, x) = 33 is 3. Where
        // floor(a / b) = q, b is in a range: q·b ≤ a < (q + 1)·b for a b
        // above 0, the same for −b and −a below it; listed nearest 0 first,
        // the positive first. A quotient of 0 or −1 has endlessly many
        // (every b past a), and waits as before.
        if (int(x) && by instanceof LVar && int(o) && BigInt(o) !== 0n && BigInt(o) !== -1n) {
          const a = BigInt(x), q = BigInt(o);
          const fdiv = (p: bigint, d: bigint) => { const v = p / d; return p % d !== 0n && (p < 0n) !== (d < 0n) ? v - 1n : v; };
          const cdiv = (p: bigint, d: bigint) => -fdiv(-p, d);
          // The b above 0 with floor(a / b) = q, as [low, high].
          const range = (a: bigint): [bigint, bigint] => {
            const [lo, hi] = q >= 1n ? [fdiv(a, q + 1n) + 1n, fdiv(a, q)] : [cdiv(a, q), cdiv(a, q + 1n) - 1n];
            return [lo < 1n ? 1n : lo, hi];
          };
          const [pl, ph] = range(a), [nl, nh] = range(-a);
          const next = (up: bigint, down: bigint): Stream => {
            const u = up <= ph, d = down <= nh;
            if (!u && !d) return null;
            if (s.spend && !s.spend()) return null;
            const takeUp = u && (!d || up <= down);
            const v = takeUp ? up : -down;
            return split(() => conj(eq(args[1], norm(v) as Term), usual)(s), () => (takeUp ? next(up + 1n, down) : next(up, down + 1n)));
          };
          return next(pl, nl);
        }
        if (!(x instanceof LVar) || !int(by) || !int(o)) return usual(s);
        const b = BigInt(by), q = BigInt(o);
        if (b === 0n) return null;
        const lo = b > 0n ? b * q : b * q + b + 1n, hi = b > 0n ? b * q + b - 1n : b * q;
        // From the one nearest 0 outwards: up from a low end above 0, down
        // from a high end below it, and either way by turns across 0.
        const next = (up: bigint, down: bigint, turn: boolean): Stream => {
          if (up > hi && down < lo) return null;
          if (s.spend && !s.spend()) return null;
          const takeUp = down < lo || (up <= hi && (up < -down || (up === -down && turn)));
          const v = takeUp ? up : down;
          return split(() => eq(args[0], norm(v) as Term)(s), () => (takeUp ? next(up + 1n, down, false) : next(up, down - 1n, true)));
        };
        return lo > 0n ? next(lo, lo - 1n, true) : hi < 0n ? next(hi + 1n, hi, true) : next(0n, -1n, true);
      };
      return self;
    }
    if (NUMERIC[id]) {
      const op = NUMERIC[id];
      return (s) => {
        const xs = args.map((a) => walk(a, s));
        if (xs.every((x) => typeof x === "number")) {
          const f = op === "abs" ? Math.abs : (impl as Record<string, (...x: number[]) => number>)[op];
          const v = f(...(xs as number[]));
          if (!Number.isFinite(v)) { if (noAnswer(op, xs as number[])) return null; overflows = true; }
          return eq(out, v)(s);
        }
        const es = args.map((a) => toExpr(a, s));
        const o = toExpr(out, s);
        if (!o || es.some((e) => !e)) return null;
        return settle({ ...s, eqs: [...s.eqs, { lhs: o, rhs: ecall(op, ...es) as Expr }], flops: { op, args, out, next: s.flops } });
      };
    }
    const [a, b] = args;
    const both = <T>(f: (x: T, y: T) => boolean) => (x: Value, y: Value) => f(x as T, y as T);
    switch (id) {
      // A written list (L181d) is its conses: either way round.
      case S.listOf: return eq(out, list(args));
      case S.concat: return wait({ k: "concat", a, b, c: out });
      case S.show: return wait({ k: "show", n: a, s: out, as: showNumber });
      case S.showExact: return wait({ k: "show", n: a, s: out, as: showExactly });
      case S.floor: case S.mod: case S.float32:
        // Many inputs give the same output (a whole interval, every multiple
        // of b, every number rounding to one f32): there's nothing to
        // enumerate, so these only run forward. An exact number's floor
        // lists the whole one of its interval (L349); a Float64's doesn't,
        // as that one is the interval's edge, and a Float64 worked out to
        // be it falls off: conjugate-page's grey, floor(v · 255 + 0.5)
        // shown, found v = −0.5 / 255 for "0", which runs forward to −1.
        return wait({ k: "compute", args, out, f: STD_IMPL[id] as (...x: Value[]) => Value, text: id === S.floor ? "floor" : id === S.mod ? "mod" : "round to Float32" });
      case S.range: return wait({ k: "range", n: a, out });
      case S.less: return compare(args, out, both<number>((x, y) => x < y), both<number>((x, y) => x >= y));
      case S.equal:
        return (s) => {
          const x = ground(a, s), y = ground(b, s);
          if (x !== undefined && y !== undefined) return eq(out, boolT(valueEqual(x as Value, y as Value)))(s);
          const o = walk(out, s);
          const yes = conj(eq(out, boolT(true)), eq(a, b));
          const no = conj(eq(out, boolT(false)), wait({ k: "test", args: [a, b], f: (x, y) => !valueEqual(x, y), text: "≠", asked: { is: "≠", args: [a, b] } }));
          return isData(o) ? (o.tag === TRUE ? yes : no)(s) : disj(yes, no)(s);
        };
      case S.and: case S.hence: return table(args, out, (x, y) => x && y);
      case S.or: return table(args, out, (x, y) => x || y);
      case S.not: return table(args, out, (x) => !x);
      case S.oneOf: return member(a, out);
      case S.exists: return exists(a, out);
      case S.fail: return failG;
      case S.first: case S.all: case S.count: case S.optional: return aggregate(id, args, out);
      case S.mapParts: case S.zipParts: case S.total: return parts(id, args, out);
      // Its answer depends only on its record's shape, so nothing about the
      // record comes back from it: it waits for the record (raymarch's
      // basis, unit parts(1)) and answers forward, as the evaluator does.
      case S.unitParts:
        return wait({
          k: "later", text: "unit parts", on: [a], ready: (s) => { const r = walk(a, s); return typeof r === "number" || isData(r); }, then: (s) => {
            const r = walk(a, s);
            const units = typeof r === "number" ? [1 as Term] : (r as Data).fields.map((_, i) => dataT((r as Data).tag, (r as Data).fields.map((__, j) => (i === j ? 1 : 0))));
            return eq(out, units.reduceRight<Term>((rest, x) => dataT(CONS, [x, rest]), dataT(NIL)))(s);
          },
        });
      // Forward only: once the seed and the action are known, the action runs
      // with random() answered by the evaluator's generator (random.ts).
      // Backwards it would have to search the seeds.
      case S.seeded:
        return wait({
          k: "later", text: "seeded", on: [a, b], ready: (s) => typeof walk(a, s) === "number" && !(walk(b, s) instanceof LVar), then: (s) => {
            const gen = seededGenerator(walk(a, s) as number);
            return interpreter(code, { ...opts, spend, plans, random: () => gen.next() }).apply(walk(b, s), [], out)(s);
          },
        });
      case S.print: throw new NotInvertible("printing can't be run backwards (or searched: it would print once per guess)");
      // Backwards, derivative would be integration: it waits for its function.
      case S.derivative:
        return wait({
          k: "later", text: "derivative", on: [a], ready: (s) => !(walk(a, s) instanceof LVar), then: (s) => {
            const f = walk(a, s) as Closure | Prim;
            const lambda = derivativeLambda(code, f.k === "closure" ? { lambda: f.lambda } : { prim: f.id });
            return eq(out, { k: "closure", lambda, env: f.k === "closure" ? f.env : new Map() })(s);
          },
        });
      // Like derivative, it waits for its function; which record it's
      // over shows when it's applied to a point (apply, below).
      case S.gradient:
        return wait({
          k: "later", text: "gradient", on: [a], ready: (s) => !(walk(a, s) instanceof LVar), then: (s) => {
            const f = walk(a, s) as Closure | Prim;
            if (f.k !== "closure") return eq(out, f.k === "prim" ? { k: "closure", lambda: derivativeLambda(code, { prim: f.id }), env: new Map() } : f)(s);
            return eq(out, { ...f, gradient: true })(s);
          },
        });
      // The action runs with its own budget: every step that might repeat
      // forever spends one, and when they're gone that branch has no answer.
      case S.fuel:
        return wait({
          k: "later", text: "with fuel", on: [a, b], ready: (s) => typeof walk(a, s) === "number" && !(walk(b, s) instanceof LVar), then: (s) => {
            let left = walk(a, s) as number;
            const inner = () => left-- > 0 && spend();
            // Inside, the solver spends the action's budget; its answers go
            // on with the outer one.
            return bind(interpreter(code, { spend: inner, plans }).apply(walk(b, s), [], out)({ ...s, spend: inner }), (t) => unit({ ...t, spend: s.spend }));
          },
        });
    }
    // The rest (Int and text operations, set) run forward: once their inputs
    // are known, each of their answers is a branch.
    if (id === SET) {
      // The path is read off the function's nodes, so only the record and
      // the value need to be known.
      return wait({
        k: "later", text: "set", on: [a, b, args[2]], ready: (s) => !(walk(a, s) instanceof LVar) && known(b, s) && known(args[2], s), then: (s) => {
          const get = walk(a, s) as Closure | Prim;
          const path = get.k === "prim" ? [get.id] : fieldPath(code, get.lambda);
          if (!path) throw new NotInvertible("set needs a field, or a path of fields");
          return eq(out, setPath(deep(b, s) as DataT, path.map((f) => fieldIndex(code, f)), deep(args[2], s)))(s);
        },
      });
    }
    // Whole-number add, subtract and negate: any two of the three sides
    // give the third. Waiting for both inputs instead, length(xs) = 0
    // backwards would guess every list, then add up each guess to see.
    if (id === INT_OPS.add || id === INT_OPS.sub || id === INT_OPS.neg) {
      const sides = [...args, out];
      // The side to find, from the others: out = a + b, a = out − b, b = out − a.
      const solve: ((x: Int[]) => Int)[] = id === INT_OPS.add ? [([, b, o]) => intSub(o, b), ([a, , o]) => intSub(o, a), ([a, b]) => intAdd(a, b)]
        : id === INT_OPS.sub ? [([, b, o]) => intAdd(o, b), ([a, , o]) => intSub(a, o), ([a, b]) => intSub(a, b)]
        : [([, o]) => intNeg(o), ([a]) => intNeg(a)];
      const unknown = (s: State) => sides.filter((t) => walk(t, s) instanceof LVar).length;
      return intEquation(id, args, out, wait({
        k: "later", text: stdNames[id] ?? id, on: sides, ready: (s) => unknown(s) <= 1, then: (s) => {
          const xs = sides.map((t) => walk(t, s));
          wholes(id, xs);
          const i = xs.findIndex((x) => x instanceof LVar);
          const at = i < 0 ? sides.length - 1 : i;
          return eq(sides[at], solve[at](xs as Int[]))(s);
        },
      }));
    }
    // Whole-number multiply: out from both factors; a factor from the other
    // and out when it divides exactly (none when it doesn't, any when both
    // are 0); x · x from out, its whole square roots. Since a whole literal
    // is an Int (L86b), x · 3 + 1 = 13 runs here.
    if (id === INT_OPS.mul) {
      const sides = [a, b, out];
      const same = (s: State) => { const x = walk(a, s); return x instanceof LVar && x === walk(b, s); };
      const unknown = (s: State) => sides.filter((t) => walk(t, s) instanceof LVar).length;
      return intEquation(id, args, out, wait({
        k: "later", text: stdNames[id] ?? id, on: sides, ready: (s) => unknown(s) <= 1 || (same(s) && !(walk(out, s) instanceof LVar)), then: (s) => {
          const [x, y, o] = sides.map((t) => walk(t, s));
          wholes(id, [x, y, o]);
          if (x instanceof LVar && x === y) return disj(...squareRoots(o as Int).map((r) => eq(x, r)))(s);
          if (!(o instanceof LVar) && (x instanceof LVar || y instanceof LVar)) {
            const [unknownSide, k] = x instanceof LVar ? [x, y as Int] : [y as LVar, x as Int];
            const q = divides(o as Int, k);
            // Any fits where both are 0: tried at the end (L415).
            return q === null ? succeed(bounding(unknownSide, undefined, undefined, s, true)!) : disj(...q.map((v) => eq(unknownSide, v)))(s);
          }
          return eq(out, intMul(x as Int, y as Int))(s);
        },
      }));
    }
    // split, backwards: the pieces joined by the separator, if splitting
    // that gives the same pieces (no piece holds the separator). Waiting
    // for the text alone, a search for words in a line would build ever
    // longer lists of pieces that never meet a text.
    if (id === TEXT_OPS.split) {
      const [t, by] = args;
      return wait({
        k: "later", text: "split", on: [t, by, out], ready: (s) => (known(by, s) ? known(t, s) || known(out, s) : known(t, s) && known(out, s)), then: (s) => {
          const split = STD_IMPL[id] as (t: string, by: string) => Value;
          // Backwards for the separator (L368), the text and its pieces
          // known: what stands between the first two pieces, where
          // splitting at it gives them all. It listed nothing, waiting
          // for the separator. (One piece is the text split at anything
          // it doesn't hold, which stays unlisted.)
          if (!known(by, s)) {
            const text = walk(t, s) as string, items = toValue(deep(out, s))!, between = separator(text, fromList(items) as string[]);
            return between !== undefined && between !== "" && valueEqual(split(text, between), items) ? eq(by, between)(s) : null;
          }
          const sep = walk(by, s) as string;
          if (known(t, s)) return eq(out, fromValue(split(walk(t, s) as string, sep)))(s);
          const pieces = fromList(toValue(deep(out, s))!) as string[];
          const text = pieces.join(sep);
          return sep !== "" && valueEqual(split(text, sep), toValue(deep(out, s))!) ? eq(t, text)(s) : null;
        },
      });
    }
    // join all, backwards (L172): the text split at the separator, the one
    // list of parts that hold none of it (modes.ts). So a printer that
    // joins its fields runs backwards as their reader.
    if (id === TEXT_OPS.joinAll) {
      const [parts, by] = args;
      return wait({
        k: "later", text: "join all", on: [parts, by, out], ready: (s) => (known(by, s) ? known(parts, s) || known(out, s) : known(parts, s) && known(out, s)), then: (s) => {
          // Backwards for the separator (L368), the parts and the text
          // known: what stands between the first two parts, where
          // joining with it gives the text. (Fewer than two parts join
          // the same with anything, which stays unlisted.)
          if (!known(by, s)) {
            const text = walk(out, s) as string, items = fromList(toValue(deep(parts, s))!) as string[], between = separator(text, items);
            return between !== undefined && items.join(between) === text ? eq(by, between)(s) : null;
          }
          const sep = walk(by, s) as string;
          if (known(parts, s)) return eq(out, fromValue(STD_IMPL[id](toValue(deep(parts, s))!, sep)))(s);
          // With nothing between, every text holds the separator, and each
          // way to cut it is a list (I2056): left to the end (cutsTried),
          // and checked once the parts are known.
          // So is a list whose length is known, where the separator stands
          // in the text more often than between that many parts: some of
          // them hold it (I2056).
          const text = walk(out, s) as string, long = spine(parts, s)?.length;
          const stands = () => { let n = 0; for (let i = text.indexOf(sep); i >= 0; i = text.indexOf(sep, i + 1)) n++; return n; };
          if (sep === "" || (long && stands() >= long)) return wait({ k: "later", text: "join all", on: [parts], cut: { parts, text, by: sep }, ready: (t) => known(parts, t), then: (t) => ((fromList(toValue(deep(parts, t))!) as string[]).join(sep) === text ? settle(t) : null) })(s);
          return eq(parts, fromValue((STD_IMPL[TEXT_OPS.split] as (t: string, by: string) => Value)(walk(out, s) as string, sep)))(s);
        },
      });
    }
    // characters, backwards (L338): the items joined, when each is one
    // character (so taking the text's characters gives the same list). It
    // listed nothing, as nothing made a text of the list.
    // graphemes the same (L353): the items joined, when each is one
    // character as a reader sees them.
    if (id === TEXT_OPS.characters || id === TEXT_OPS.graphemes) {
      const [t] = args, forward = STD_IMPL[id] as (t: string) => Value;
      return wait({
        k: "later", text: id === TEXT_OPS.characters ? "characters" : "graphemes", on: [t, out], ready: (s) => known(t, s) || known(out, s), then: (s) => {
          if (known(t, s)) return eq(out, fromValue(forward(walk(t, s) as string)))(s);
          const items = toValue(deep(out, s))!, text = (fromList(items) as string[]).join("");
          return valueEqual(forward(text), items) ? eq(t, text)(s) : null;
        },
      });
    }
    // uppercase and lowercase at a locale, backwards (I445): each piece
    // of the answer was itself, where the function leaves it, or a
    // character the function makes it (ß for SS, I for ı in Turkish),
    // read off the locale's own run over the characters; every such text
    // is listed, the answer itself first, and checked by running it, so a
    // rule that looks at the letters around (final sigma) keeps only the
    // texts it gives. It listed nothing: the host's builtins only ran
    // forward. normalized (I445) the same: text is NFC where it enters
    // (L214a), so the answer itself, when it is NFC.
    if ((id === TEXT_OPS.uppercase || id === TEXT_OPS.lowercase) && args.length === 2) {
      const [t, loc] = args, forward = STD_IMPL[id] as (t: string, l: Value) => string;
      return wait({
        k: "later", text: id === TEXT_OPS.uppercase ? "uppercase" : "lowercase", on: [t, loc, out], ready: (s) => known(loc, s) && (known(t, s) || known(out, s)), then: (s) => {
          const l = toValue(deep(loc, s))!;
          if (known(t, s)) return eq(out, forward(walk(t, s) as string, l))(s);
          const want = walk(out, s);
          if (typeof want !== "string") return null;
          const from = casedFrom(id, l, forward), cps = [...want];
          const pieces = (i: number): string[][] => Array.from({ length: Math.min(3, cps.length - i) }, (_, n) => {
            const piece = cps.slice(i, i + n + 1).join("");
            return [...(n === 0 && forward(piece, l) === piece ? [piece] : []), ...(from.get(piece) ?? [])];
          });
          const seen = new Set<string>();
          const at = (i: number, made: string): Stream => {
            if (i === cps.length) {
              if (seen.has(made) || forward(made, l) !== want) return null;
              seen.add(made);
              return eq(t, made)(s);
            }
            const options = pieces(i).flatMap((xs, n) => xs.map((x) => [x, n + 1] as const));
            const next = (k: number): Stream => (k >= options.length ? null : split(() => at(i + options[k][1], made + options[k][0]), () => next(k + 1)));
            return next(0);
          };
          return at(0, "");
        },
      });
    }
    if (id === TEXT_OPS.normalized && args.length === 1) {
      const [t] = args, forward = STD_IMPL[id] as (t: string) => string;
      return wait({
        k: "later", text: "normalized", on: [t, out], ready: (s) => known(t, s) || known(out, s), then: (s) => {
          if (known(t, s)) return eq(out, forward(walk(t, s) as string))(s);
          const want = walk(out, s);
          return typeof want === "string" && forward(want) === want ? eq(t, want)(s) : null;
        },
      });
    }
    // slice run backwards for where it starts or where it ends (L365),
    // the text and the other end known: each place from 0 to the text's
    // length in turn, kept where the slice is the answer. It listed
    // nothing, waiting for both ends. With both ends open, each start
    // with each end from it on. (An end past the text's length gives
    // what the length does, and stays unlisted.)
    if (id === TEXT_OPS.slice && args.length === 3) {
      const forward = STD_IMPL[id] as (t: string, from: Int, to: Int) => Value;
      const open = (s: State) => [1, 2].filter((i) => !known(args[i], s));
      return wait({
        k: "later", text: "slice", on: [...args, out], ready: (s) => known(args[0], s) && (open(s).length === 0 || known(out, s)), then: (s) => {
          const t = walk(args[0], s) as string, at = open(s)[0];
          const run = (from: Term, to: Term) => forward(t, walk(from, s) as Int, walk(to, s) as Int);
          if (at === undefined) return eq(out, fromValue(run(args[1], args[2])))(s);
          const want = walk(out, s), length = [...t].length;
          // Both ends open: each start with each end from it on.
          if (open(s).length === 2) {
            const both = (i: number, j: number): Stream => {
              if (i > length) return null;
              if (j > length) return both(i + 1, i + 1);
              const a = norm(BigInt(i)) as Term, b = norm(BigInt(j)) as Term;
              return run(a, b) === want ? split(() => conj(eq(args[1], a), eq(args[2], b))(s), () => both(i, j + 1)) : both(i, j + 1);
            };
            return both(0, 0);
          }
          const from = (n: number): Stream => {
            if (n > length) return null;
            const place = norm(BigInt(n)) as Term, got = at === 1 ? run(place, args[2]) : run(args[1], place);
            return got === want ? split(() => eq(args[at], place)(s), () => from(n + 1)) : from(n + 1);
          };
          return from(0);
        },
      });
    }
    // find run backwards for the part (L367), the text known: the text's
    // parts, each once, the shortest first, with where each first is (so
    // a known place keeps the parts first found there). It listed
    // nothing, waiting for the part.
    if (id === TEXT_OPS.find && args.length === 2) {
      const forward = STD_MANY[id] as (t: string, part: string) => Value[];
      return wait({
        k: "later", text: "find", on: [...args], ready: (s) => known(args[0], s), then: (s) => {
          const t = walk(args[0], s) as string;
          if (known(args[1], s)) return disj(...forward(t, walk(args[1], s) as string).map((v) => eq(out, fromValue(v))))(s);
          const cs = Array.from(t), seen = new Set<string>();
          const from = (n: number, i: number): Stream => {
            for (; n <= cs.length; n++, i = 0) for (; i + n <= cs.length; i++) {
              const part = cs.slice(i, i + n).join("");
              if (seen.has(part)) continue;
              seen.add(part);
              const at = n, next = i + 1;
              return split(() => conj(eq(args[1], part), disj(...forward(t, part).map((v) => eq(out, fromValue(v)))))(s), () => from(at, next));
            }
            return null;
          };
          return from(0, 0);
        },
      });
    }
    // character code and character, backwards (L339): each is the other,
    // so the text of a known code is its character and the code of a known
    // one-character text its number; none where the other has none. They
    // listed nothing, each waiting for its own input.
    if ((id === TEXT_OPS.code || id === TEXT_OPS.fromCode) && args.length === 1) {
      const [x] = args, other = id === TEXT_OPS.code ? TEXT_OPS.fromCode : TEXT_OPS.code;
      return wait({
        k: "later", text: id === TEXT_OPS.code ? "character code" : "character", on: [x, out], ready: (s) => known(x, s) || known(out, s), then: (s) => {
          const [from, to, f] = known(x, s) ? [x, out, STD_MANY[id]] : [out, x, STD_MANY[other]];
          return disj(...(f(toValue(deep(from, s))!) as Value[]).map((v) => eq(to, fromValue(v))))(s);
        },
      });
    }
    // A Float64's read number, backwards (L350): the text show writes, or
    // where its nine decimals aren't the number, the digits that are (I2087),
    // as the other number types' readers list theirs.
    if (id === TEXT_OPS.readNumber) {
      const [t] = args, read = STD_MANY[id] as (t: string) => Value[], show = (x: number) => { const t = showNumber(x); return read(t)[0] === x ? t : showExactly(x); };
      return wait({
        k: "later", text: "read number", on: [t, out], ready: (s) => known(t, s) || known(out, s), then: (s) => {
          if (known(t, s)) return disj(...read(walk(t, s) as string).map((v) => eq(out, fromValue(v))))(s);
          const o = walk(out, s);
          return typeof o === "number" ? eq(t, show(o))(s) : null;
        },
      });
    }
    // read whole number, backwards (L378): the text show writes, as read
    // number's is (L350). It listed nothing, waiting for the text. (The
    // other texts that read as the number, "+42" and "042", stay
    // unlisted.)
    if (id === INT_OPS.read) {
      const [t] = args, read = STD_MANY[id] as (t: string) => Value[];
      return wait({
        k: "later", text: "read whole number", on: [t, out], ready: (s) => known(t, s) || known(out, s), then: (s) => {
          if (known(t, s)) return disj(...read(walk(t, s) as string).map((v) => eq(out, fromValue(v))))(s);
          const o = walk(out, s);
          return whole(o) ? eq(t, intShow(o as Int))(s) : null;
        },
      });
    }
    // An Int's show, backwards: the digits read back, only in the one
    // spelling show writes (no leading zeros or plus sign, no "-0"), as
    // Float64's show is (L70b: a printer's numbers read back).
    if (id === INT_OPS.show) {
      const [n] = args;
      return wait({
        k: "later", text: "show", on: [n, out], ready: (s) => known(n, s) || known(out, s), then: (s) => {
          if (known(n, s)) return eq(out, intShow(walk(n, s) as Int))(s);
          const t = walk(out, s) as string;
          const ok = /^-?(0|[1-9][0-9]*)$/.test(t) && t !== "-0";
          const p = s.read && placeOf(s.read, t);
          if (p !== undefined) { if (ok) reached(s.read!, p + t.length); else expect(s.read!, p, "a whole number"); }
          return ok ? eq(n, intLit(t))(s) : null;
        },
      });
    }
    // An array of a list, and an array's items (L385): either way round
    // once one side is known, the other the same items. So `tensor of`
    // runs backwards for its items, which go through an array.
    // A held array's length (L410) is its list's: array length(array
    // of([x, 2])) + x = 5 listed nothing, the length waiting for x.
    // An item of a held array (L411): its list's item at that place, none
    // past its ends, once the place is known. tensor entry of a tensor
    // around an unknown item listed nothing.
    if ((id === ARRAY_OPS.at && args.length === 2 || id === ARRAY_OPS.first && args.length === 1) && !plain) {
      const usual = builtin(id, args, out, true);
      const place = (s: State) => (id === ARRAY_OPS.first ? 0n : (() => { const p = walk(args[1], s); return typeof p === "number" || typeof p === "bigint" ? BigInt(p) : undefined; })());
      const go: Goal = (s) => {
        if (walk(a, s) instanceof LVar) return wait({ k: "later", text: "item of array", on: [a], ready: (st) => !(walk(a, st) instanceof LVar), then: go })(s);
        if (!isHeld(walk(a, s))) return usual(s);
        const at = place(s);
        if (at === undefined) return wait({ k: "later", text: "item of array", on: [args[1]], ready: (st) => place(st) !== undefined, then: go })(s);
        let d = walk((walk(a, s) as DataT).fields[0], s);
        for (let k = 0n; k < at && isData(d) && d.tag === CONS; k++) d = walk(d.fields[1], s);
        return at >= 0n && isData(d) && d.tag === CONS ? eq(out, d.fields[0])(s) : null;
      };
      return go;
    }
    if (id === ARRAY_OPS.length && !plain && args.length === 1) {
      const usual = builtin(id, args, out, true);
      const held = (s: State) => isHeld(walk(a, s));
      const go: Goal = (s) => {
        if (!held(s)) return walk(a, s) instanceof LVar ? wait({ k: "later", text: "array length", on: [a], ready: (st) => !(walk(a, st) instanceof LVar), then: go })(s) : usual(s);
        let n = 0;
        for (let d = walk((walk(a, s) as DataT).fields[0], s); isData(d) && d.tag === CONS; d = walk(d.fields[1], s)) n++;
        return eq(out, norm(BigInt(n)) as Term)(s);
      };
      return go;
    }
    if (id === ARRAY_OPS.of || id === ARRAY_OPS.items) {
      const there = STD_IMPL[id], back = STD_IMPL[id === ARRAY_OPS.of ? ARRAY_OPS.items : ARRAY_OPS.of];
      const whole = wait({
        k: "later", text: id === ARRAY_OPS.of ? "array of" : "items of array", on: [a, out], ready: (s) => ground(a, s) !== undefined || ground(out, s) !== undefined || (id === ARRAY_OPS.items && isHeld(walk(a, s))),
        then: (s) => (id === ARRAY_OPS.items && isHeld(walk(a, s)) ? eq(out, (walk(a, s) as DataT).fields[0])(s) : ground(a, s) !== undefined ? eq(out, fromValue(there(toValue(deep(a, s)))))(s) : eq(a, fromValue(back(toValue(deep(out, s)))))(s)),
      });
      // With the list there in shape and an item not known (L392), the
      // array is held as its list, and its items are that list.
      return (s) => {
        if (id === ARRAY_OPS.items && isHeld(walk(a, s))) return eq(out, (walk(a, s) as DataT).fields[0])(s);
        if (id === ARRAY_OPS.of && walk(out, s) instanceof LVar && ground(a, s) === undefined && spine(a, s)) return eq(out, dataT(ARRAY_HELD, [a]))(s);
        return whole(s);
      };
    }
    // An array's front (C137 s3e): forward once the array is known;
    // backwards, once the Option is known, the array made from its first
    // item and rest, or the empty array. So `array of List`'s match runs
    // backwards as a cons cell's does.
    if (id === ARRAY_OPS.front) {
      const push = STD_IMPL[ARRAY_OPS.pushFront], empty = STD_IMPL[ARRAY_OPS.empty], front = STD_IMPL[id];
      return wait({
        k: "later", text: "front of array", on: [a, out], ready: (s) => ground(a, s) !== undefined || ground(out, s) !== undefined, then: (s) => {
          if (ground(a, s) !== undefined) return eq(out, fromValue(front(toValue(deep(a, s)))))(s);
          const o = toValue(deep(out, s)) as { tag: string; fields: { tag: string; fields: unknown[] }[] };
          if (o.tag !== SOME) return eq(a, fromValue(empty()))(s);
          const p = o.fields[0];
          return p.tag === PAIR_V ? eq(a, fromValue(push(p.fields[1], p.fields[0])))(s) : null;
        },
      });
    }
    // Push front run backwards: the array known, its first item and the
    // rest (none of an empty array).
    if (id === ARRAY_OPS.pushFront) {
      const push = STD_IMPL[id], front = STD_IMPL[ARRAY_OPS.front];
      return wait({
        k: "later", text: "push front", on: [a, b, out], ready: (s) => (ground(a, s) !== undefined && ground(b, s) !== undefined) || ground(out, s) !== undefined, then: (s) => {
          if (ground(a, s) !== undefined && ground(b, s) !== undefined) return eq(out, fromValue(push(toValue(deep(a, s)), toValue(deep(b, s)))))(s);
          const f = front(toValue(deep(out, s))) as { tag: string; fields: { fields: unknown[] }[] };
          return f.tag === SOME ? conj(eq(b, fromValue(f.fields[0].fields[0])), eq(a, fromValue(f.fields[0].fields[1])))(s) : null;
        },
      });
    }
    // A draw only keeps its four inputs, so it relates them as a constructor
    // does, functions among them: a function made in this search is a term
    // here, and never has to be a value of the evaluator's (I2002).
    if (id === FRAME_OPS.draw) return eq(out, dataT(id, args));
    // compare runs forwards once both are known: which pairs are in order
    // isn't a search worth making.
    const many = STD_MANY[id] ?? (STD_IMPL[id] ? (...xs: Value[]) => [STD_IMPL[id](...xs)] : id === SHOW_ANY ? (x: Value) => [showValue(x, code, opts.names ?? stdNames, true, shownBy())]
      : id === CASE_NAME ? (x: Value) => [caseName(x, opts.names ?? stdNames)]
      : id === COMPARE ? (a: Value, b: Value) => [ORDER_VALUES[compareValues(a, b, variantOrder(code), opts.ordered) + 1]]
      : id === ARRAY_OPS.sorted ? (a: Value) => [sortedBy(a as ArrayValue, (x, y) => compareValues(x as Value, y as Value, variantOrder(code), opts.ordered)) as unknown as Value] : null);
    const algOp = id === ALGEBRAIC_OPS.add ? "add" : id === ALGEBRAIC_OPS.sub ? "sub" : id === ALGEBRAIC_OPS.mul ? "mul" : id === ALGEBRAIC_OPS.neg ? "neg" : null;
    if (many && algOp) {
      // As an Int operation (intEquation), with an input unknown an
      // Algebraic + − · −x is also an equation, solved exactly: so
      // x · x = 2 at Algebraic gives −√2 and √2 (EXACT-REALS.md step 3).
      const g = wait({
        k: "later", text: id, on: args, less: id === INT_OPS.less ? out : undefined, ready: (s) => args.every((a) => known(a, s)), then: (s) => {
          const xs = args.map((a) => toValue(deep(a, s))!);
          return disj(...many(...xs).map((v: Value) => eq(out, fromValue(v))))(s);
        },
      });
      return (s) => {
        if (args.every((t) => !(walk(t, s) instanceof LVar))) return g(s);
        // With one input unknown and the rest known the input is worked out
        // from the answer, exactly (L328): the equation's solver reads
        // fractions, and 0 − x = √2 has none in its answer.
        const at = args.findIndex((t) => !known(t, s));
        if (known(out, s) && args.every((t, i) => i === at || known(t, s))) {
          const v = (t: Term) => toValue(deep(t, s))!, ov = v(out), other = args.length === 2 ? v(args[1 - at]) : undefined;
          const run = (op: Id, ...xs: Value[]) => STD_IMPL[op](...xs) as Value;
          const xs: Value[] = algOp === "neg" ? [run(ALGEBRAIC_OPS.neg, ov)]
            : algOp === "add" ? [run(ALGEBRAIC_OPS.sub, ov, other!)]
            : algOp === "sub" ? [at === 0 ? run(ALGEBRAIC_OPS.add, ov, other!) : run(ALGEBRAIC_OPS.sub, other!, ov)]
            : STD_MANY[ALGEBRAIC_OPS.divide](ov, other!) as Value[];
          return disj(...xs.map((x) => eq(args[at], fromValue(x))))(s);
        }
        const es = args.map((a) => toExpr(a, s)), o = toExpr(out, s);
        if (!o || es.some((e) => !e)) return g(s);
        return g({ ...s, eqs: [...s.eqs, { lhs: o, rhs: ecall(algOp, ...es) as Expr, exact: true }] });
      };
    }
    // An Algebraic ÷, root and square root backwards, exactly (L325): with
    // the answer known and one input not, the input is worked out from it.
    // x ÷ b = o is o · b and a ÷ x = o is a ÷ o (none when o is 0, where x
    // is any number or none); the k-th root of x is o for x = oᵏ, and for
    // an even k only an o that isn't negative, since a root never is.
    if (many && (id === ALGEBRAIC_OPS.divide || id === ALGEBRAIC_OPS.root || id === ALGEBRAIC_OPS.sqrt)) {
      const [a, b] = args, mul = STD_IMPL[ALGEBRAIC_OPS.mul], zero = STD_IMPL[ALGEBRAIC_OPS.fraction](0, 1);
      const isTrue = (v: Value) => (v as { tag: string }).tag === TRUE;
      const less = (x: Value, y: Value) => isTrue(STD_IMPL[ALGEBRAIC_OPS.less](x, y));
      const worked = wait({
        k: "later", text: id, on: [...args, out], ready: (s) => args.filter((t) => known(t, s)).length + (known(out, s) ? 1 : 0) >= args.length, then: (s) => {
          const value = (t: Term) => (known(t, s) ? toValue(deep(t, s))! : undefined);
          const x = value(a), y = b && value(b), o = value(out);
          if (x !== undefined && (!b || y !== undefined)) return disj(...many(...(b ? [x, y!] : [x])).map((v: Value) => eq(out, fromValue(v))))(s);
          if (o === undefined) return null;
          if (id === ALGEBRAIC_OPS.divide) {
            if (x === undefined) return less(y!, zero) || less(zero, y!) ? eq(a, fromValue(mul(o, y!)))(s) : null;
            return disj(...(less(o, zero) || less(zero, o) ? many(x, o) : []).filter((v: Value) => less(v, zero) || less(zero, v)).map((v: Value) => eq(b, fromValue(v))))(s);
          }
          const k = b ? Number(y) : 2;
          if (x !== undefined || !Number.isInteger(k) || k < 1 || k > 64 || (k % 2 === 0 && less(o, zero))) return null;
          let power = o;
          for (let i = 1; i < k; i++) power = mul(power, o);
          return eq(a, fromValue(power))(s);
        },
      });
      // With more than one of them unknown a ÷ is also an equation, as a
      // fraction's is (L331): 1 ÷ x + x = 3 has its two roots.
      if (id !== ALGEBRAIC_OPS.divide) return worked;
      return (s) => {
        if (args.every((t) => known(t, s)) || (known(out, s) && args.some((t) => known(t, s)))) return worked(s);
        const es = args.map((t) => toExpr(t, s)), o = toExpr(out, s);
        if (!o || es.some((e) => !e)) return worked(s);
        return worked({ ...s, eqs: [...s.eqs, { lhs: o, rhs: ecall("div", ...es) as Expr, exact: true }] });
      };
    }
    if (many) {
      return wait({
        k: "later", text: id, on: args, less: id === INT_OPS.less ? out : undefined, ready: (s) => args.every((a) => known(a, s)), then: (s) => {
          const xs = args.map((a) => toValue(deep(a, s))!);
          return disj(...many(...xs).map((v: Value) => eq(out, fromValue(v))))(s);
        },
      });
    }
    // Each builtin either has a reading above or says here why it has none
    // (compiler/test/builtins.test.ts checks every one).
    if (id === S.stop) return (s) => { const why = walk(args[0], s); if (typeof why === "string") throw new Aborted(why); return null; };
    if (WORLD_OPS.has(id)) throw new NotInvertible(`${stdNames[id] ?? id} touches the world (the console, files): that can't be undone, and a search would do it once per guess`);
    if (id === S.supports) throw new NotInvertible(`${stdNames[id] ?? id} asks about the platform the program runs on, answered before it runs: it relates no values`);
    if (CELL_IDS.has(id)) throw new NotInvertible(`${stdNames[id] ?? id} works on cells, the runtime's state, which only runs forward`);
    if (id === S.valueAndGradient) throw new NotInvertible(`${stdNames[id] ?? id} is f(p) with gradient(f)(p): write those two, which a search runs`);
    if (id === S.leftOpen || id === S.nearest) throw new NotInvertible(`${stdNames[id] ?? id} asks what a whole search leaves, so it runs forward only, outside of one`);
    throw new NotInvertible(`${id} has no backwards reading`);
  }


  // less, as a relation: when its answer is known, a check that waits until
  // both sides are known. When the answer isn't known, it's a choice.
  function compare(args: Term[], out: Term, yes: (...x: Value[]) => boolean, no: (...x: Value[]) => boolean): Goal {
    return (s) => {
      const xs = args.map((a) => walk(a, s));
      if (xs.every((x) => typeof x === "number")) return eq(out, boolT(yes(...(xs as number[]))))(s);
      const t = conj(eq(out, boolT(true)), wait({ k: "test", args, f: yes, text: "<", asked: { is: "<", args } }));
      const f = conj(eq(out, boolT(false)), wait({ k: "test", args, f: no, text: "≥", asked: { is: "≥", args } }));
      const o = walk(out, s);
      return isData(o) ? (o.tag === TRUE ? t : f)(s) : disj(t, f)(s);
    };
  }

  // and, or, not: every row of the truth table that fits.
  function table(args: Term[], out: Term, f: (...xs: boolean[]) => boolean): Goal {
    const rows = args.length === 1 ? [[true], [false]] : [[true, true], [true, false], [false, true], [false, false]];
    return disj(...rows.map((row) => conj(...row.map((x, i) => eq(args[i], boolT(x))), eq(out, boolT(f(...row))))));
  }

  // for some(f): yes when some value makes f true. Asked for a yes it is one
  // more unknown, and f's body runs backwards from true. No and unknown are
  // about every value there is, so they're settled only when the search
  // can't depend on anything else unknown; an answer not asked for is then
  // the one `decided` gives.
  function exists(f: Term, out: Term): Goal {
    const wait = waits(S.exists, [f], out);
    return (s0) => {
      const [[x], s] = freshVars(s0, 1);
      const is = (d: Decided) => eq(out, dataT(VERDICT_V[d]));
      const yes = conj(is("yes"), (st: State) => apply(walk(f, st), [x], boolT(true))(st));
      const eqs = new Set(everyEq(s)), waits = new Set(everyWait(s));
      const outside = (t: State): boolean => {
        for (const n of t.sub.keys()) if (n < s0.next && !s.sub.has(n)) return true;
        const open = (n: number) => n < s0.next;
        return everyEq(t).some((e) => !eqs.has(e) && [...varsOf(e.lhs), ...varsOf(e.rhs)].some((v) => open(Number(v.slice(1)))))
          || everyWait(t).some((w) => !waits.has(w) && unknownsIn(waitReads(w) ?? [], t).some(open));
      };
      const settled = (st: State): Decided | null => {
        let left = 0;
        const budget = opts.deciding ?? { asks: TRIED_ASKS };
        for (const t of pull(apply(walk(f, st), [x], boolT(true))(st))) {
          if (outside(t)) return null;
          const d = decidedWay(t, x, holdsAt(apply, walk(f, st), st), budget);
          if (d === "yes") return d;
          if (d === "unknown" && ++left >= OPEN_WAYS) break;
        }
        return left ? "unknown" : "no";
      };
      // `= yes` is false where that isn't known, but whether some value makes
      // it true is then not known either: any answer, with a wait that stays.
      const open = (...ds: Decided[]): Goal => conj(disj(...ds.map(is)), wait({ k: "later", text: "for some", ready: () => false, then: () => null, on: [] }));
      const depends: Goal = opts.deciding ? open("no", "unknown") : () => { throw new NotInvertible("for some can't be no or unknown while what it depends on is unknown"); };
      const o = walk(out, s);
      if (isData(o) && o.tag === VERDICT_V.yes) return yes(s);
      const d = settled(s);
      if (d !== null) return (d === "unknown" && opts.deciding ? open("yes", "no", "unknown") : is(d))(s);
      return isData(o) ? depends(s) : disj(yes, depends)(s);
    };
  }

  // one of(list) = x: x is somewhere in the list. Each cell of the list is
  // waited for until it's known. Making up lists that contain x instead (a
  // list one longer each time) never ends when the list is really built by
  // a later goal: `one of([3])` asked for 5 went on proposing [5], [_, 5],
  // … before the literal's cons was ever unified (miniKanren's classic
  // goal-order divergence, REVIEW-2026-10-22b.md §3). A list that never
  // becomes known leaves the wait as a residual.
  function member(xs: Term, out: Term): Goal {
    const wait = waits(S.oneOf, [xs], out);
    return (s) => {
      const l = walk(xs, s);
      if (l instanceof LVar) return wait({ k: "later", text: "one of", ready: (st) => !(walk(xs, st) instanceof LVar), then: member(xs, out), on: [xs] })(s);
      if (isData(l)) return l.tag === CONS ? disj(eq(out, l.fields[0]), step(member(l.fields[1], out)))(s) : null;
      return null;
    };
  }

  // first, all and count look at every answer of their action at once. Run
  // forward that's fine. Run backwards it would mean "find inputs for which
  // the set of answers is this", which is not a choice per answer; so they
  // wait until everything their action uses is known, then run it forward.
  // An answer of the action that still has unknowns in it isn't pinned
  // down, so it doesn't count (as in the evaluator's solve).
  // The parts builtins are their function, part by part: once any side's
  // shape is known (Float64, or which record), every side gets that shape
  // and each part is one call, which runs backwards like any other.
  // `total` is the parts added up.
  function parts(id: Id, args: Term[], out: Term): Goal {
    const wait = waits(id, args, out);
    const sides = id === S.total ? [args[0]] : [...args.slice(1), ...(id === S.mapParts || id === S.zipParts ? [out] : [])];
    const shapeOf = (s: State) => sides.map((t) => walk(t, s)).find((t) => typeof t === "number" || isData(t));
    return wait({
      k: "later", text: id === S.total ? "total" : id === S.mapParts ? "map parts" : "zip parts", ready: (s) => shapeOf(s) !== undefined, then: (s0) => {
        const shape = shapeOf(s0)!;
        const add: Term = { k: "prim", id: B.add };
        if (!isData(shape)) return (id === S.total ? eq(out, args[0]) : apply(walk(args[0], s0), args.slice(1), out))(s0);
        const n = fieldCount(shape.tag);
        let s = s0;
        const each: Term[][] = [];
        const goals: Goal[] = [];
        for (const side of sides) {
          const [fs, s2] = freshVars(s, n);
          s = s2;
          each.push(fs);
          goals.push(eq(side, dataT(shape.tag, fs)));
        }
        if (id === S.total) {
          // ((p0 + p1) + p2) + …, the order the evaluator adds in.
          let acc: Term = each[0][0];
          for (let i = 1; i < n; i++) {
            const [[t], s2] = i === n - 1 ? [[out as LVar], s] : freshVars(s, 1);
            s = s2;
            goals.push(apply(add, [acc, each[0][i]], t));
            acc = t;
          }
          if (n === 1) goals.push(eq(out, acc));
        } else {
          const f = walk(args[0], s);
          const ins = each.slice(0, -1), outs = each[each.length - 1];
          for (let i = 0; i < n; i++) goals.push(apply(f, ins.map((fs) => fs[i]), outs[i]));
        }
        return conj(...goals)(s);
      },
    });
  }

  // What stands between the first two of a text's pieces, were the
  // same between each two (L368): none for fewer than two pieces, or
  // where the lengths don't fit.
  function separator(text: string, pieces: string[]): string | undefined {
    if (pieces.length < 2) return undefined;
    const size = (text.length - pieces.reduce((n, p) => n + p.length, 0)) / (pieces.length - 1);
    return Number.isInteger(size) && size >= 0 ? text.slice(pieces[0].length, pieces[0].length + size) : undefined;
  }

  function aggregate(id: Id, args: Term[], out: Term, forwardOnly = false): Goal {
    const wait = waits(id, args, out);
    // first run backwards (I441): its answer known and the search's inputs
    // not, so the search can't be run to see its first answer. Either the
    // search gives the answer, checked to be its first once its inputs are
    // known, or it gives none and the else gives it. It waited for the
    // inputs, so weekday(d) = 1 (a remainder's first) listed nothing.
    // optional the same (I442): some(v) is the search's first answer v,
    // and none a search with no answers, checked once its inputs are known.
    const backwards = (s: State): Stream => {
      const body = walk(args[0], s);
      const check = aggregate(id, args, out, true);
      if (id === S.optional) {
        const o = walk(out, s);
        return isData(o) && o.tag === SOME ? conj(apply(body, [], o.fields[0]), check)(s) : check(s);
      }
      return disj(conj(apply(body, [], out), check), conj(apply(walk(args[1], s), [], out), check))(s);
    };
    const answerFirst = (id === S.first || id === S.optional) && !forwardOnly;
    return (s0) => wait({
      k: "later", text: id === S.first ? "first" : id === S.all ? "all" : id === S.optional ? "optional" : "count", on: answerFirst ? [...actionReads(args[0], s0), out] : actionReads(args[0], s0),
      ready: (s) => known(args[0], s) || (answerFirst && known(out, s) && !(walk(args[0], s) instanceof LVar)), then: (s) => {
        if (!known(args[0], s)) return backwards(s);
        const body = walk(args[0], s);
        // The search runs on its own: what else waits in s isn't its, and
        // an answer that still waits is no answer, so with those kept every
        // answer was skipped and first gave its else (flock-page's corner(3)
        // run backwards took remainder(3, 2)'s first to be 0).
        const [[r], outer] = freshVars(s, 1);
        const inner: State = { sub: outer.sub, eqs: [], waits: [], next: outer.next, spend: outer.spend, work: outer.work, made: outer.made };
        const answers: Term[] = [];
        for (const t of pull(apply(body, [], r)(inner))) {
          if (t.waits.length || t.asleep?.waits) continue;
          const v = ground(r, t);
          if (v === undefined) continue;
          answers.push(v);
          if (id === S.first || id === S.optional) break;
        }
        if (id === S.first) return answers.length ? eq(out, answers[0])(s) : apply(walk(args[1], s), [], out)(s);
        if (id === S.optional) return eq(out, answers.length ? dataT(SOME, [answers[0]]) : dataT(NONE, []))(s);
        return eq(out, id === S.all ? list(answers) : answers.length)(s);
      },
    })(s0);
  }

  // What a search given as a function reads: a closure's unknowns are in its environment,
  // which a wait on the closure alone never wakes for (I441: the check
  // of a search run backwards slept through its inputs being found).
  function actionReads(t: Term, s: State): Term[] {
    const u = walk(t, s);
    if (typeof u !== "object" || u === null || (u as { k?: string }).k !== "closure") return [t];
    const c = u as { lambda: Id; env: Map<Id, Value> };
    if (!freeIn.has(c.lambda)) freeIn.set(c.lambda, subtree(code, c.lambda).flatMap((x) => (nodes[x].kind === "ref" ? [(nodes[x] as NodeOf<"ref">).target] : [])));
    return [t, ...freeIn.get(c.lambda)!.flatMap((b) => (c.env.has(b) ? [fromValue(c.env.get(b)!)] : []))];
  }

  // Is t fully known: no unknowns in it, and for a function, none in the
  // variables its body uses?
  const freeIn = new Map<Id, Id[]>();
  // With a stack of its own, not a JS call a field: a long list (mnist-page's
  // 74 KB of bytes, a cons a byte) overflowed it.
  function known(t: Term, s: State): boolean {
    const todo: Term[] = [t];
    while (todo.length) {
      const u = walk(todo.pop()!, s);
      if (u instanceof LVar) return false;
      if (isData(u)) { for (let i = u.fields.length - 1; i >= 0; i--) todo.push(u.fields[i]); continue; }
      if (typeof u === "object" && u.k === "closure") {
        if (!freeIn.has(u.lambda)) freeIn.set(u.lambda, subtree(code, u.lambda).flatMap((x) => (nodes[x].kind === "ref" ? [(nodes[x] as NodeOf<"ref">).target] : [])));
        const env = u.env;
        for (const b of freeIn.get(u.lambda)!) if (env.has(b)) todo.push(fromValue(env.get(b)));
      }
    }
    return true;
  }

  // fn as a relation over named ports. A function's ports are its params
  // (by binder id, or position for a builtin) and "out". A numeric builtin
  // contributes its equation.
  function relationGoal(fn: Id, at: Record<string, Term>, mode?: Mode): Goal {
    const t = nodes[fn];
    return (s0) => {
      let s = s0;
      const port = (k: string) => {
        if (at[k] === undefined) { const [[x], s2] = freshVars(s, 1); s = s2; at[k] = x; }
        return at[k];
      };
      const body = t.kind === "def" && t.body ? nodes[t.body] : null;
      if (body?.kind === "lambda") {
        const args = body.params.map(port);
        return apply({ k: "closure", lambda: body.id, env: new Map() }, args, port("out"), mode)(s);
      }
      if (isFunctionBuiltin(code, fn)) {
        return builtin(fn, Array.from({ length: arity(fn) }, (_, i) => port(String(i))), port("out"))(s);
      }
      if (t.kind === "field") throw new Error(`${opts.names?.[fn] ?? fn} only runs forward here: nothing given says which type's it is`);
      const rel = relationFor(code, fn).rel as unknown as { ports: string[]; vars: string[]; eqs: Eq[] };
      const names = new Map<string, Expr>();
      for (const x of rel.vars) {
        if (rel.ports.includes(x)) { const e = toExpr(port(x), s); if (!e) return null; names.set(x, e); }
        else { const [[y], s2] = freshVars(s, 1); s = s2; names.set(x, evar(`?${y.n}`) as Expr); }
      }
      const rename = (e: Expr): Expr => e.k === "var" ? names.get(e.name!) ?? e : e.k === "call" ? { ...e, args: e.args!.map(rename) } : e;
      return settle({ ...s, eqs: [...s.eqs, ...rel.eqs.map((e) => ({ lhs: rename(e.lhs), rhs: rename(e.rhs) }))] });
    };
  }

  return { apply, relationGoal };
}

const arity = (fn: Id) => { const t = SIGS[fn]?.(new Subst()); return t?.t === "fn" ? t.params.length : 0; };

// Builtins that are functions with no equations to give the solver: text,
// comparisons, choice. Numeric builtins go to the solver.
function isFunctionBuiltin(code: Code, fn: Id): boolean {
  return code.nodes[fn].kind === "builtin" && !NUMERIC[fn];
}

function* pull(st: Stream): Generator<State> {
  while (st) {
    if (typeof st === "function") { st = st(); continue; }
    yield st[0];
    st = st[1]();
  }
}

// ---------------------------------------------------------------- entry point

export interface Answer {
  // Each port's value. A port whose value isn't pinned down holds a term
  // with unknowns in it, and `free` says so.
  values: Record<string, Term>;
  free: string[];
  // Those of `free` that what is left over is about: not every value of
  // one fits, or may not (I4005). Any value of the others does.
  held: string[];
  // What is left over: equations the solver couldn't finish and calls
  // waiting for a value, as the program would write them (left-over.ts).
  residual: string[];
  // An unknown inside a value, as residual names it.
  letter: (n: number) => string;
}

// Settling (checking the equations, solving some, waking waits) spends
// no step, so a search's step counts stay those of its unfoldings. But
// settles can wake one another for good with no step between
// (mandelbrot's line backwards, 1,200 equations asleep, I200): past FREE
// settles in a row, each is a step too.
const FREE = 64;
function budgeted(opts: Options): Options {
  const spend = opts.spend;
  if (!spend || opts.work) return opts;
  let since = 0;
  return { ...opts, spend: () => { since = 0; return spend(); }, work: () => ++since <= FREE || spend() };
}

// Whether every set and map in these terms is one a program can make, its
// items or keys in order and each there once: only the library may write
// `set of` and `map of` (std.ts SMART). Undefined where an unknown decides.
function keysInOrder(terms: Term[], compare: (a: Value, b: Value) => number): boolean | undefined {
  let sure = true;
  const todo = [...terms];
  while (todo.length) {
    const t = todo.pop()!;
    if (!isData(t)) continue;
    for (const f of t.fields) if (isData(f)) todo.push(f);
    if (t.tag !== SET_V && t.tag !== MAP_V) continue;
    let last: Value | undefined, d = t.fields[0], n = 0;
    for (; isData(d) && d.tag === CONS; d = d.fields[1], n++) {
      const item = d.fields[0], key = t.tag === SET_V ? item : isData(item) && item.tag === PAIR_V ? item.fields[0] : undefined;
      let now: Value | undefined;
      try { now = key === undefined ? undefined : toValue(key); } catch (e) { if (!(e instanceof NotInvertible)) throw e; }
      if (n > 0 && (last === undefined || now === undefined)) sure = false;
      else if (n > 0 && compare(last!, now!) >= 0) return false;
      last = now;
    }
    if (d instanceof LVar) sure = false;
  }
  return sure || undefined;
}

// The keys of a set or a map with an unknown on either side, two and two.
function keysBeside(t: Term): [Term, Term][] {
  if (!isData(t)) return [];
  const out = t.fields.flatMap((f) => (t.tag === CONS ? [] : keysBeside(f as Term)));
  for (let d: Term = t; isData(d) && d.tag === CONS; d = d.fields[1]) out.push(...keysBeside(d.fields[0]));
  if (t.tag !== SET_V && t.tag !== MAP_V) return out;
  let last: Term | undefined;
  for (let d: Term = t.fields[0]; isData(d) && d.tag === CONS; d = d.fields[1]) {
    const item = d.fields[0], key = t.tag === SET_V ? item : isData(item) && item.tag === PAIR_V ? item.fields[0] : undefined;
    if (last !== undefined && key !== undefined && (hasVars(last) || hasVars(key))) out.push([last, key]);
    last = key;
  }
  return out;
}

// Run `fn` with the ports in `known` given and every other port solved for.
// The ports of a function are its params (binder ids) and "out". Lazy: take
// as many answers as you need. May not end if there is no answer and the
// search space is infinite; pass `spend` to bound it.
// A function generic over a number type runs at its default type (Int
// when a whole literal gave it, arith.ts): `total price(net, rate) = net ·
// (1 + rate)` is Int's. Given a number that isn't whole (rate 0.2) at a
// port of that type, it runs as a caller at Float64 would have it: its
// copy at Float64, whose ports are the function's own in order (I227). So
// given a body whose place is a vector, at vectors (I2060).
// Null when it runs as it is.
function atGivenNumbers(code: Code, fn: Id, known: Record<string, unknown>, opts: Options): { code: Code; info: ReturnType<typeof infer>; fn: Id; ports: Map<string, string> } | null {
  const own = lambdaOf(code, fn);
  const fraction = (v: unknown) => typeof v === "number" && !Number.isInteger(v);
  const kind = (v: unknown) => fraction(v) || (typeof v === "object" && v !== null && "tag" in v);
  if (!own || !Object.values(known).some(kind)) return null;
  const info = opts.info ?? infer(code);
  const sc = info.schemes.get(fn), t = sc && info.subst.resolve(sc.type);
  // Compared too (tiles' apart, how far from 0): its own list (I4020).
  const numbers = [...(sc?.arith ?? []), ...(sc?.ordered ?? []), ...(sc?.less ?? [])];
  if (!numbers.length || t?.t !== "fn") return null;
  const at = new Map<number, Type>(), float64: Type = { t: "con", id: NUMBER, args: [] };
  const isNumber = (x: unknown) => typeof x === "number" || typeof x === "bigint";
  const stands = (v: number, x: Value) => {
    // Not one a decimal gave: left open that is an exact fraction (L299),
    // which holds the number given as it is (L299b).
    if (!numbers.includes(v) || sc!.decimal?.includes(v)) return;
    if (fraction(x)) { if (!at.has(v)) at.set(v, float64); return; }
    // A number with parts (I2060): a type with an arithmetic of its own (a
    // Complex), or a record of Float64s, which has Float64's part by part
    // (a vector, a pair). A function over an interface runs as its uses'
    // copies (atGivenTypes).
    if (typeof x !== "object" || x === null || !("tag" in x) || sc!.needs?.length || !sc!.arith?.includes(v)) return;
    const { tag, fields } = x as Data, id = ownerOfTypeParts(code).get(tag), def = id && code.nodes[id], td = def && def.kind === "def" && def.body ? code.nodes[def.body] : null;
    if (!id || td?.kind !== "typedef") return;
    const type: Type = { t: "con", id, args: td.params.map(() => float64) };
    const own = !td.params.length && implementationOf(info, ARITH_FIELD[ARITH.add].iface, type);
    if (own || (fields.every(isNumber) && recordVariant(code, id))) at.set(v, type);
  };
  const look = (v: unknown, ty: Type | undefined) => { if (v !== undefined && ty) fitsType(v as Value, ty, code, (x) => info.subst.resolve(x), stands); };
  own.params.forEach((p, i) => look(known[p], t.params[i]));
  look(known.out, t.ret);
  if (!at.size) return null;
  const r = resolveArithmetic(code, info, opts.names ?? {}, undefined, { def: fn, at });
  if (!r.wanted || r.wanted === fn) return null;
  const copy = r.code.nodes[r.code.nodes[r.wanted]?.kind === "def" ? (r.code.nodes[r.wanted] as NodeOf<"def">).body ?? "" : ""];
  if (copy?.kind !== "lambda") return null;
  resolvedAlready(r.code, r.info);
  return { code: r.code, info: r.info, fn: r.wanted, ports: new Map(own.params.map((p, i) => [p, copy.params[i]])) };
}

// A function over an interface (break's touch time, of what a ball runs
// into) has the interface's operations only in the copies its uses make: it
// runs as each copy whose types the values given are of (I4014), as its
// values forwards are its caller's copy's (trace.ts).
type Copy = NonNullable<ReturnType<typeof atGivenNumbers>>;
function atGivenTypes(code: Code, fn: Id, known: Record<string, unknown>, opts: Options): Copy[] {
  const own = lambdaOf(code, fn), out: Copy[] = [];
  if (!own) return out;
  if (!prepared.has(code)) interpreter(code, opts);
  const { code: made, info } = prepared.get(code)!;
  if (made === code || !info?.copyOf || !info.schemes.get(fn)?.needs?.length) return out;
  for (const d of made.defs) {
    const copy = lambdaOf(made, d), sc = info.schemes.get(d), t = sc && info.subst.resolve(sc.type);
    if (!copy || copy.id === own.id || info.copyOf.get(copy.id) !== own.id || t?.t !== "fn" || sc!.needs?.length) continue;
    const at = (v: unknown, ty: Type) => v === undefined || fitsType(v as Value, ty, made, (x) => info.subst.resolve(x));
    if (own.params.every((p, i) => at(known[p], t.params[i])) && at(known.out, t.ret)) out.push({ code: made, info, fn: d, ports: new Map(own.params.map((p, i) => [p, copy.params[i]])) });
  }
  return out;
}
const lambdaOf = (code: Code, f: Id) => { const d = code.nodes[f]; const b = d?.kind === "def" && d.body ? code.nodes[d.body] : null; return b?.kind === "lambda" ? b : null; };

export function* relate(code: Code, fn: Id, known: Record<string, unknown>, opts: Options = {}): Generator<Answer> {
  const numbers = atGivenNumbers(code, fn, known, opts), copies = numbers ? [numbers] : atGivenTypes(code, fn, known, opts);
  for (const copy of copies) {
    const back = new Map([...copy.ports].map(([a, b]) => [b, a]));
    const names = opts.names ? { ...opts.names, ...Object.fromEntries([...copy.ports].map(([a, b]) => [b, opts.names![a] ?? a])) } : undefined;
    const given = Object.fromEntries(Object.entries(known).map(([k, v]) => [copy.ports.get(k) ?? k, v]));
    for (const a of relate(copy.code, copy.fn, given, { ...opts, info: copy.info, ...(names ? { names } : {}) })) {
      const own = (ks: string[]) => ks.map((k) => back.get(k) ?? k);
      yield {
        values: Object.fromEntries(Object.entries(a.values).map(([k, v]) => [back.get(k) ?? k, v])), free: own(a.free), held: own(a.held), letter: a.letter,
        get residual() { return a.residual; },
      };
    }
  }
  if (copies.length) return;
  opts = budgeted(opts);
  const it = interpreter(code, opts);
  // A definition given by its name (values.ts) is its function.
  const given = (v: unknown): Term => {
    const d = isData(v) && (v as Data).tag === DEF_VALUE ? code.nodes[(v as Data).fields[0] as Id] : null;
    const body = d?.kind === "def" && d.body ? code.nodes[d.body] : null;
    return body?.kind === "lambda" ? { k: "closure", lambda: body.id, env: new Map() } : fromValue(v);
  };
  // A number given at a port that is an exact fraction's (a decimal
  // nothing settled, L299) is that fraction, its digits exactly: fib3(0.5,
  // 0.5, n) = 4 asks for 4/1 (L299b).
  const ready = prepared.get(code), fraction = ready && fractionCase(ready.code);
  let portTypes: Map<string, Type> | undefined;
  const typeAt = (port: string): Type | undefined => {
    if (!portTypes) {
      portTypes = new Map();
      const info = ready!.info ?? infer(ready!.code);
      const sc = info.schemes.get(fn), t = sc && info.subst.resolve(sc.type);
      const d = ready!.code.nodes[fn], lam = d?.kind === "def" && d.body ? ready!.code.nodes[d.body] : null;
      if (t?.t === "fn" && lam?.kind === "lambda") {
        lam.params.forEach((p, i) => { if (t.params[i]) portTypes!.set(p, info.subst.resolve(t.params[i])); });
        portTypes.set("out", info.subst.resolve(t.ret));
      }
    }
    return portTypes.get(port);
  };
  // The ports' types where the function given (a lambda the caller wrote,
  // typed where it is written) says what the scheme's variables are:
  // inverse((x) => g(x), "7") at an Int x has x an Int (I438).
  const callerTypes = (values: Record<string, Term>): Record<string, Type> | undefined => {
    if (!ports.some((p) => typeAt(p))) return undefined;
    const info = ready!.info ?? infer(ready!.code), env = new Map<number, Type>();
    const bind = (pat: Type, t: Type) => {
      pat = info.subst.resolve(pat); t = info.subst.resolve(t);
      if (pat.t === "var") { if (!env.has(pat.v) && t.t !== "var") env.set(pat.v, t); return; }
      if (pat.t === "con" && t.t === "con") pat.args.forEach((a, i) => t.args[i] && bind(a, t.args[i]));
      if (pat.t === "fn" && t.t === "fn") { pat.params.forEach((x, i) => t.params[i] && bind(x, t.params[i])); bind(pat.ret, t.ret); }
    };
    for (const p of ports) {
      const v = values[p], t = typeAt(p), lt = typeof v === "object" && v !== null && "k" in v && v.k === "closure" ? info.typeOf.get((v as Closure).lambda) : undefined;
      if (t && lt) bind(t, lt);
    }
    if (!env.size) return undefined;
    const put = (t: Type): Type => { const r = info.subst.resolve(t); return r.t === "var" ? env.get(r.v) ?? r : r.t === "con" ? { ...r, args: r.args.map(put) } : r; };
    return Object.fromEntries(ports.flatMap((p) => { const t = typeAt(p); return t ? [[p, put(t)]] : []; }));
  };
  const exact = (port: string, v: unknown): unknown => {
    if (!fraction || (typeof v !== "number" && typeof v !== "bigint") || (typeof v === "number" && !Number.isFinite(v))) return v;
    const t = typeAt(port);
    if (t?.t !== "con" || t.id !== fraction.type) return v;
    const parts = ratioParts(typeof v === "bigint" ? String(v) : decimal(v));
    return parts ? { tag: fraction.variant, fields: [norm(parts[0]), norm(parts[1])] } : v;
  };
  const at: Record<string, Term> = Object.fromEntries(Object.entries(known).map(([k, v]) => [k, given(exact(k, v))]));
  const read: Reading | undefined = opts.stuck && typeof known.out === "string" ? { text: known.out, at: 0, expected: new Set(), found: new Map() } : undefined;
  const start: State = { began: splits, sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work, read };
  const ports = portsOf(code, fn, Object.keys(known));
  let answers = 0;
  const [vs, s] = freshVars(start, ports.length);
  ports.forEach((p, i) => { if (!(p in at)) at[p] = vs[i]; });
  for (const st of (function* () { for (const t0 of pull(it.relationGoal(fn, at)(s))) for (const t of cutsTried(t0)) for (const u of boundsTried(t, (u, v) => ports.some((p) => hasVars(deep(at[p], u), v)))) for (const w of countsTried(u, (u) => ports.some((p) => hasVars(deep(at[p], u))))) if (opts.shortest) yield* tailsTried(w, () => ports.map((p) => at[p])); else yield w; })()) {
    const values = Object.fromEntries(ports.map((p) => [p, deep(at[p], st)]));
    // A number a generic show read back meets the caller's type here (I438).
    const types = callerTypes(values);
    if (types && ports.some((p) => { const v = fit(values[p], types[p], fraction?.type); if (v === undefined) return true; values[p] = v; return false; })) continue;
    // The search makes sets and maps of any items (I4003).
    const ordered = keysInOrder(ports.filter((p) => !(p in known)).map((p) => values[p]), (x, y) => compareValues(x, y, variantOrder(code), opts.ordered));
    if (ordered === false) continue;
    // An unknown that is a port is written as the port's name.
    const portOf = new Map<number, string>();
    for (const p of ports) { const v = values[p]; if (v instanceof LVar && !portOf.has(v.n)) portOf.set(v.n, p === "out" ? "result" : opts.names?.[p] ?? p); }
    const letter = letters(portOf, ports.map((p) => opts.names?.[p] ?? p)), left = everyEq(st), open = everyWait(st);
    const free = ports.filter((p) => hasVars(values[p]));
    // The unknowns what is left speaks of, or null where it may be of any.
    const spoken = (): Set<number> | null => {
      const eqs = left.length > TIDY_AT ? left : tidied(left, values).eqs, reads = open.map(waitReads);
      if (ordered === undefined || reads.includes(null)) return null;
      return new Set(unknownsIn([...eqs.flatMap((e) => [...varsOf(e.lhs), ...varsOf(e.rhs)]).filter((x) => x.startsWith("?")).map((x) => new LVar(+x.slice(1))), ...(reads as Term[][]).flat()], st));
    };
    const of = free.length && (left.length || open.length || ordered === undefined) ? spoken() : new Set<number>();
    answers++;
    let residual: string[] | undefined;
    yield {
      values, free, held: free.filter((p) => !of || unknownsIn([values[p]], st).some((n) => of.has(n))), letter,
      // Written only where it is read, as most answers have nothing left.
      get residual() { return (residual ??= left.length || open.length || ordered === undefined ? remains() : []); },
    };
    function remains(): string[] {
      const at = (t: Term) => deep(t, st);
      const asked = open.flatMap((w): Asked[] => (!w.asked ? [] : "is" in w.asked ? [{ ...w.asked, args: w.asked.args.map(at) }] : "made" in w.asked ? [{ made: at(w.asked.made) }] : [{ of: typeof w.asked.of === "string" ? w.asked.of : at(w.asked.of), args: w.asked.args.map(at), out: at(w.asked.out) }]));
      // Keys an unknown is among go up from each to the next.
      if (ordered === undefined) for (const p of ports) if (!(p in known)) for (const [a, b] of keysBeside(values[p])) asked.push({ is: "<", args: [a, b] });
      // Past a few dozen, what is left isn't something to read, and tidying
      // it substitutes each into all the others, which a 16-part product run
      // backwards (thousands of equations, BACKLOG I95) can't afford: say how
      // many are left instead.
      const many = left.length > TIDY_AT;
      const eqs = many ? [] : tidied(left, { ...values, "": dataT("", asked.flatMap((a) => ("made" in a ? [a.made] : "is" in a ? a.args : [...a.args, a.out]))) }).eqs;
      // The calls left are the code's that was searched, its interfaces and
      // arithmetic filled in.
      const said = leftOver(ready?.code ?? code, opts.names, { asked, eqs, values: ports.map((p) => values[p]), letter });
      return [...(many ? [`${left.length} equations are left`] : []), ...said, ...(ordered === undefined && !said.length ? ["keys in order"] : [])];
    }
  }
  if (read && !answers) opts.stuck!(read);
}

// Whether some value makes f true (`for some` run forward): "yes" where one
// is there, "no" where none can be, and "unknown" where what the solver left
// waiting isn't settled here. Each way f can be true leaves equations and
// comparisons, and linear ones are decided exactly: the comparisons by
// leaving out one unknown at a time (Fourier and Motzkin's elimination, as
// CLP(Q) decides them), and between Ints as Pugh's Omega test does, where
// that is exact. Of products, values are tried until what is left is linear.
export type Decided = "yes" | "no" | "unknown";
export function decided(code: Code, f: unknown, opts: Options = {}): Decided {
  opts = { ...budgeted(opts), deciding: { asks: TRIED_ASKS } };
  const it = interpreter(code, opts);
  const [[x], s] = freshVars({ sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work }, 1);
  let open = 0;
  for (const st of pull(it.apply(fromValue(f), [x], boolT(true))(s))) {
    const d = decidedWay(st, x, holdsAt(it.apply, fromValue(f), s), opts.deciding!);
    if (d === "yes") return d;
    // A search without end that never settles one is unknown too.
    if (d === "unknown" && ++open >= OPEN_WAYS) break;
  }
  return open ? "unknown" : "no";
}
// A row that is at least 0, or more than 0 where `strict`.
interface Limit { row: Row; strict: boolean }
// Waits that an equation beside them says too.
const SAID_BY_EQUATION = new Set(["add", "subtract", "multiply", "negate", "add fractions", "subtract fractions", "multiply fractions", "divide fractions", "negate fraction"]);
function decidedWay(st: State, x: Term, holds: (value: Term) => boolean, budget: { asks: number }): Decided {
  const eqs = everyEq(st), sides: { a: Expr; b: Expr; k: "<" | "≤" | "≠" }[] = [];
  const said = (t: Term): Expr | null => {
    const v = walk(t, st);
    return v instanceof LVar ? evar(`?${v.n}`) as Expr : typeof v === "number" ? enum_(v) as Expr
      : typeof v === "bigint" ? { ...(enum_(Number(v)) as Expr), at: Alg.fraction(v, 1n) } : isRatio(v) ? ratioExpr(v, st) : null;
  };
  const reads = eqs.map((e) => new Set([...varsOf(e.lhs), ...varsOf(e.rhs)]));
  // Everything that waits said below, so that nothing is left to forbid a
  // value.
  let all = !st.counts?.length && !st.spans?.length, whole = eqs.some((e) => e.whole), part = eqs.some((e) => !e.whole), float = eqs.some((e) => !e.whole && !e.exact), exact = eqs.some((e) => e.exact && !e.whole);
  for (const w of everyWait(st)) {
    const test = w.k === "test" && (w.text === "<" || w.text === "≥" || w.text === "≠");
    if (test || (w.k === "later" && w.less)) {
      const [a, b] = (w.k === "test" ? w.args : w.on!).map(said), o = w.k === "later" ? walk(w.less!, st) : null;
      const k = w.k === "test" ? w.text : isData(o) ? (o.tag === TRUE ? "<" : "≥") : null;
      if (!a || !b || !k) { all = false; continue; }
      sides.push(k === "≥" ? { a: b, b: a, k: "≤" } : { a, b, k: k as "<" | "≠" });
      if (k === "≠") continue;
      if (w.k === "test") part = float = true; else if (w.text === INT_OPS.less) whole = true; else part = exact = true;
    } else if (w.k === "later" && w.on && (SAID_BY_EQUATION.has(w.text) || w.text === INT_OPS.add || w.text === INT_OPS.sub || w.text === INT_OPS.mul)) {
      const on = unknownsIn(w.on, st).map((n) => `?${n}`);
      if (!reads.some((r) => on.every((n) => r.has(n)))) all = false;
    } else all = false;
  }
  if (!eqs.length && !sides.length) return all ? "yes" : "unknown";
  // Two unknowns that differ and nothing else says what kind they are: of
  // Bools, three can't.
  if (!whole && !part && sides.some(({ a, b }) => a.k === "var" && b.k === "var")) all = false;
  const { eqs: left, limits } = tidied(eqs, { value: deep(x, st) }, sides.map(({ a, b }) => ({ lhs: b, rhs: a })));
  // What isn't linear is an unknown of its own, a square at least 0: where
  // even that has no value, neither has the whole.
  const linear = (left: Eq[], limits: Eq[]): { said: Decided; bent: Expr[]; pinned: Limit[]; bounds: Limit[] } => {
    const squares = new Set<string>(), bent: Expr[] = [];
    let every = all;
    const nothing = (said: Decided) => ({ said, bent, pinned: [], bounds: [] });
    const flat = (e: Expr): Expr => {
      if (e.k !== "call") return e;
      const args = e.args!.map(flat), at = { ...e, args }, open = args.map((a) => varsOf(a).size > 0);
      if (["add", "sub", "neg"].includes(e.f!) || !open.includes(true) || (e.f === "mul" && !(open[0] && open[1])) || (e.f === "div" && !open[1])) return at;
      const name = `#${eshow(e)}`, n = args[1];
      if ((e.f === "mul" && eshow(args[0]) === eshow(args[1])) || (e.f === "pow" && n?.k === "num" && n.v! % 2 === 0)) squares.add(name);
      every = false;
      bent.push(e);
      return evar(name) as Expr;
    };
    const flatEq = (e: Eq): Eq => ({ lhs: flat(e.lhs), rhs: flat(e.rhs) }), flats = left.map(flatEq);
    const rowOf = (e: Eq): Row | null => {
      const row = straightened([{ lhs: ecall("sub", e.lhs, e.rhs) as Expr, rhs: evar(LIMIT) as Expr }], true).rows[0]?.row, c = row?.get(LIMIT);
      if (!row || !c) return null;
      const out = scaledRow(row, lowest(-c[1], c[0]));
      out.delete(LIMIT);
      return out;
    };
    const loose = flats.map(rowOf), over = limits.map(flatEq).map(rowOf);
    if (loose.includes(null) || over.includes(null)) return nothing("unknown");
    const floor: Limit[] = [...squares].map((n) => ({ row: new Map([[n, [1n, 1n]]]), strict: false }));
    const kept: Limit[] = [], apart: Row[] = [];
    over.forEach((row, i) => { if (sides[i].k === "≠") apart.push(row!); else kept.push({ row: row!, strict: sides[i].k === "<" }); });
    // Float64s round: only what stays impossible a little to each side is.
    if (float) {
      const near = (row: Row): Row => { const c = row.get("") ?? [0n, 1n]; return plusRow(row, new Map([["", [1n, 1n]]]), lowest((c[0] < 0n ? -c[0] : c[0]) + c[1], c[1] * 1000000000n)); };
      const slack = [...loose.flatMap((r) => [r!, scaledRow(r!, [-1n, 1n])]), ...kept.map((l) => l.row)].map((r) => ({ row: near(r), strict: false }));
      if (feasible([...floor, ...slack], false) === "no") return nothing("no");
    }
    const { rows, never } = straightened(flats, true);
    if (never !== undefined) return nothing(float ? "unknown" : "no");
    const mixed = whole && part, ints = whole && !part;
    // 2 · x + 2 · y = 1 has no whole answer: what divides every factor must
    // divide the rest.
    if (ints) for (const l of loose) {
      const row = integral(l!), factors = common(row);
      if (factors !== 0n && (row.get("") ?? [0n])[0] % factors !== 0n) return nothing("no");
    }
    // Pinned by whole factors, an unknown is whole when the others are. A
    // single equation has its answers by the divisor above.
    if (ints && !rows.every(({ row }) => [...row.values()].every(([, d]) => d === 1n)) && (loose.length > 1 || sides.length)) every = false;
    const put = (row: Row): Row => { for (const p of rows) { const k = row.get(p.x); if (k) row = plusRow(row, p.row, [-k[0], k[1]]); } return row; };
    const base = [...floor, ...kept].map((l) => ({ ...l, row: put(l.row) })), differ = apart.map(put);
    const ask = (more: Limit[]) => feasible([...base, ...more], ints || !part);
    const either = (row: Row): Limit[] => [{ row, strict: true }, { row: scaledRow(row, [-1n, 1n]), strict: true }];
    // Between fractions what is left is convex, so it is inside none of what
    // it must differ from or it is inside one. Of Ints each side is tried.
    const whether = (i: number, more: Limit[]): Decided => i === differ.length ? ask(more) : anyOf(either(differ[i]).map((l) => () => whether(i + 1, [...more, l])));
    const found: Decided = part ? differ.reduce<Decided>((d, row) => d === "yes" ? anyOf(either(row).map((l) => () => ask([l]))) : d, ask([]))
      : differ.length > 6 ? (ask([]) === "no" ? "no" : "unknown") : whether(0, []);
    return { said: found === "no" ? (float ? "unknown" : "no") : found === "yes" && every && !mixed ? "yes" : "unknown", bent, pinned: rows.map(({ row }) => ({ row, strict: false })), bounds: [...kept, ...base] };
  };
  const first = linear(left, limits);
  if (first.said !== "unknown" || !all || (whole && part) || (float && exact)) return first.said;
  // Not settled: one unknown is given values until the rest is linear
  // (L444), as Borralleras, Lucas, Navarro-Marset, Rodríguez-Carbonell and
  // Rubio do for products of Ints ("Solving Non-linear Polynomial Arithmetic
  // via SAT Modulo Linear Arithmetic", 2009). Any that leaves an answer is a
  // yes; where an Int's whole range was tried and none does, it's a no. A
  // Float64's answer is worked out as Float64s before it counts.
  const at = deep(x, st), given = new Map<string, Frac>();
  const put = (e: Expr, n: string, by: Expr): Expr => (e.k === "var" ? (e.name === n ? by : e) : e.k === "call" ? unpowered({ ...e, args: e.args!.map((a) => put(a, n, by)) }) : e);
  const search = (left: Eq[], limits: Eq[], got: ReturnType<typeof linear>): Decided => {
    if (got.said === "no" || (got.said === "yes" && !float)) return got.said;
    const names = new Set([...left, ...limits].flatMap((e) => [...varsOf(e.lhs), ...varsOf(e.rhs)]));
    if (!names.size) return float && got.said === "yes" && holds(pointAt(at, given)) ? "yes" : "unknown";
    // One in most of the products, else (what Ints leave) any.
    const count = new Map<string, number>();
    for (const e of got.bent) for (const n of varsOf(e)) count.set(n, (count.get(n) ?? 0) + 1);
    if (!count.size && !whole && !float) return "unknown";
    const alone = (l: Limit) => l.row.size - (l.row.has("") ? 1 : 0) === 1;
    const only = (l: Limit) => [...l.row.keys()].find((k) => k !== "")!;
    const known = got.pinned.find((l) => alone(l) && names.has(only(l)));
    const n = known ? only(known) : [...(count.size ? count.keys() : names)].reduce((a, b) => ((count.get(b) ?? 0) > (count.get(a) ?? 0) ? b : a));
    const edge = (l: Limit): Frac => { const c = l.row.get("") ?? [0n, 1n], k = l.row.get(n)!; return lowest(-c[0] * k[1], c[1] * k[0]); };
    if (known && whole && edge(known)[1] !== 1n) return "no";
    const mine = got.bounds.filter((l) => alone(l) && only(l) === n);
    const lo = mine.filter((l) => l.row.get(n)![0] > 0n).map(edge).reduce<Frac | null>((a, b) => (a && !lessFrac(a, b) ? a : b), null);
    const hi = mine.filter((l) => l.row.get(n)![0] < 0n).map(edge).reduce<Frac | null>((a, b) => (a && !lessFrac(b, a) ? a : b), null);
    const { values, whole: allOf } = known ? { values: [edge(known)], whole: true } : valuesIn(lo, hi, whole);
    let open = !allOf;
    for (const v of values) {
      if (budget.asks-- <= 0) return "unknown";
      const by: Expr = { k: "num", v: Number(v[0]) / Number(v[1]), at: Alg.fraction(v[0], v[1]) }, into = (e: Eq): Eq => ({ ...e, lhs: put(e.lhs, n, by), rhs: put(e.rhs, n, by) });
      given.set(n, v);
      const l = left.map(into), m = limits.map(into), d = search(l, m, linear(l, m));
      if (d === "yes") return d;
      open ||= d === "unknown";
    }
    given.delete(n);
    return open ? "unknown" : "no";
  };
  return search(left, limits, first);
}
// Whether f is true at a value, worked out forwards.
const holdsAt = (apply: (f: Term, args: Term[], out: Term) => Goal, f: Term, s: State) => (value: Term): boolean => {
  for (const t of pull(apply(f, [value], boolT(true))(s))) return everyEq(t).length === everyEq(s).length && everyWait(t).length === everyWait(s).length;
  return false;
};
// A term with its unknowns given, as Float64s.
const pointAt = (t: Term, given: Map<string, Frac>): Term => {
  if (t instanceof LVar) { const v = given.get(`?${t.n}`); return v ? Number(v[0]) / Number(v[1]) : t; }
  return isData(t) ? { ...t, fields: t.fields.map((y) => pointAt(y, given)) } as Term : t;
};
// A number to a small whole power, as the products it is.
const unpowered = (e: Expr): Expr => {
  const [a, n] = e.args!;
  return e.f === "pow" && !varsOf(a).size && n.k === "num" && Number.isInteger(n.v) && n.v! > 0 && n.v! <= 16 ? Array(n.v! - 1).fill(a).reduce<Expr>((p, q) => ecall("mul", p, q) as Expr, a) : e;
};
const lessFrac = (a: Frac, b: Frac) => a[0] * b[1] < b[0] * a[1];
// What to try between two limits, nearest to 0 first: every Int there when
// they are few, else some of them, and of fractions the halves, both limits
// and the middle. `whole`: that is all there is.
function valuesIn(lo: Frac | null, hi: Frac | null, ints: boolean): { values: Frac[]; whole: boolean } {
  const floor = ([a, b]: Frac) => (a - (((a % b) + b) % b)) / b, step = ints ? 1n : 2n;
  const from = lo && -floor([-lo[0] * step, lo[1]]), to = hi && floor([hi[0] * step, hi[1]]);
  const start = from !== null && from > 0n ? from : to !== null && to < 0n ? to : 0n;
  const all = ints && from !== null && to !== null && to - from < TRIED_VALUES, out: Frac[] = [];
  for (let k = 0n; k < (all ? TRIED_VALUES : TRIED_VALUES / 4n); k++) for (const n of k ? [start + k, start - k] : [start]) if ((from === null || n >= from) && (to === null || n <= to)) out.push(lowest(n, step));
  if (!ints) { if (lo) out.push(lo); if (hi) out.push(hi); if (lo && hi) out.push(lowest(lo[0] * hi[1] + hi[0] * lo[1], 2n * lo[1] * hi[1])); }
  return { values: out, whole: all };
}
const LIMIT = "?limit", OPEN_WAYS = 200, TRIED_VALUES = 64n, TRIED_ASKS = 600;
const anyOf = (asks: (() => Decided)[]): Decided => {
  let open = false;
  for (const ask of asks) { const d = ask(); if (d === "yes") return d; open ||= d === "unknown"; }
  return open ? "unknown" : "no";
};
// A row times what makes every number in it whole, and what divides all its
// unknowns' factors.
const integral = (row: Row): Row => scaledRow(row, [[...row.values()].reduce((m, [, d]) => (m * d) / gcdBig(m, d), 1n), 1n]);
const common = (row: Row): bigint => [...row].reduce((g, [x, [c]]) => (x === "" ? g : gcdBig(g, c)), 0n);
// Whether numbers, Ints where `ints`, keep every limit.
function feasible(limits: Limit[], ints: boolean): Decided {
  // Whole numbers: n · x + c > 0 is n · x + c ≥ 1, and then divided by what
  // divides every factor, rounding down.
  const tight = ({ row, strict }: Limit): Limit => {
    if (!ints) return { row, strict };
    const at = integral(row), g = common(at), c = (at.get("") ?? [0n])[0] - (strict ? 1n : 0n);
    if (g === 0n) return { row, strict };
    const down = (c - (((c % g) + g) % g)) / g, out: Row = new Map([...at].filter(([x]) => x !== "").map(([x, [k]]) => [x, [k / g, 1n] as Frac]));
    if (down !== 0n) out.set("", [down, 1n]);
    return { row: out, strict: false };
  };
  let exact = true;
  limits = limits.map(tight);
  for (;;) {
    const names = [...new Set(limits.flatMap(({ row }) => [...row.keys()]))].filter((k) => k !== "");
    if (!names.length) return limits.some(({ row, strict }) => { const c = (row.get("") ?? [0n])[0]; return strict ? c <= 0n : c < 0n; }) ? "no" : exact ? "yes" : "unknown";
    const sign = (l: Limit, x: string) => l.row.get(x)?.[0] ?? 0n;
    const split = names.map((x) => ({ x, more: limits.filter((l) => sign(l, x) > 0n), less: limits.filter((l) => sign(l, x) < 0n) }));
    // Leaving out a whole unknown is exact where its factor is 1 on one side.
    const plain = ({ x, more, less }: typeof split[number]) => !ints || more.every((l) => sign(l, x) === 1n) || less.every((l) => sign(l, x) === -1n);
    const { x, more, less } = split.reduce((a, b) => (plain(a) !== plain(b) ? (plain(a) ? a : b) : a.more.length * a.less.length <= b.more.length * b.less.length ? a : b));
    exact &&= plain({ x, more, less });
    const next = limits.filter(({ row }) => !row.has(x));
    if (next.length + more.length * less.length > 400) return "unknown";
    for (const a of more) for (const b of less) {
      const p = a.row.get(x)!, q = b.row.get(x)!;
      next.push(tight({ row: plusRow(scaledRow(a.row, lowest(p[1], p[0])), b.row, lowest(-q[1], q[0])), strict: a.strict || b.strict }));
    }
    limits = next;
  }
}

// Each way f can be true, as text, and how many of its unknowns can still be
// chosen freely (L424d, std.ts leftOpen). What a straight line pins down is
// the rank of the equations left, so the count is exact when they are all
// linear and nothing else is waiting; otherwise it isn't given.
export function* leftOpen(code: Code, f: unknown, opts: Options = {}): Generator<{ text: string; free: number | null }> {
  opts = budgeted(opts);
  const it = interpreter(code, opts);
  const [[x], s] = freshVars({ sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work }, 1);
  for (const st of pull(it.apply(fromValue(f), [x], boolT(true))(s))) {
    const value = deep(x, st), left = everyEq(st), inEqs = new Set<string>();
    for (const e of left) { varsOf(e.lhs, inEqs); varsOf(e.rhs, inEqs); }
    // An operation waiting for its unknowns is one of the equations already.
    const waiting = everyWait(st).filter((w) => !(w.k === "later" && EQUATIONS.has(w.text) && (w.on ?? []).every((t) => { const v = deep(t, st); return !(v instanceof LVar) || inEqs.has(`?${v.n}`); })));
    const letters = new Map<number, string>(), shownVars = new Set<string>();
    const letter = (n: number) => { const i = letters.size, l = letters.get(n) ?? `${String.fromCharCode(97 + (i % 26))}${i < 26 ? "" : Math.floor(i / 26)}`; letters.set(n, l); return l; };
    const lettered = (t: Term) => showTerm(t, WRITTEN).replace(/"(?:[^"\\]|\\.)*"|_(\d+)/g, (all, n) => { if (n === undefined) return all; shownVars.add(`?${n}`); return letter(Number(n)); });
    const what = lettered(value);
    const eqs = left.length > TIDY_AT ? null : tidy(left, { value });
    const rn = (e: Expr): Expr => (e.k === "var" ? evar(`_${letter(Number(e.name!.slice(1)))}`) as Expr : e.k === "call" ? { ...e, args: e.args!.map(rn) } : e);
    const side = (e: Expr) => powers(eshow(rn(e)).replace(/(\d)(_[a-z])/g, "$1 · $2").replace(/_([a-z]\d*)/g, "$1"));
    const said = eqs ? eqs.map((e) => (e.lhs.k === "num" ? `${side(e.rhs)} = ${side(e.lhs)}` : `${side(e.lhs)} = ${side(e.rhs)}`)) : [`${left.length} equations hold`];
    if (waiting.length) said.push(said.length ? "more that isn't an equation" : "something that isn't an equation holds");
    const rank = waiting.length ? null : rankOf(left);
    yield { text: what + (said.length ? ` where ${said.join(" and ")}` : ""), free: rank === null ? null : new Set([...shownVars, ...inEqs]).size - rank };
  }
}
// One of them as the pair the builtin gives.
export const leftOpenValue = (w: { text: string; free: number | null }): Value => ({ tag: PAIR_V, fields: [w.text, w.free === null ? { tag: NONE, fields: [] } : { tag: SOME, fields: [w.free] }] });
// The ways f can be true, each with the equations and limits it leaves. Kept
// with f, as they don't depend on what is asked to be near: a drag asks the
// same condition again every frame.
// `strict`: which of the limits are < and not ≤. `only`: the equations and
// limits are all there is to it.
interface Way { st: State; left: Eq[]; limits: Eq[]; strict: boolean[]; only: boolean; solvers: Record<string, ReturnType<typeof nearestPoint>> }
const keptWays = new WeakMap<object, { code: Code; x: Term; ways: Way[] }>();
function waysOf(code: Code, f: unknown, given: Options): { x: Term; ways: Way[] } {
  const kept = keptWays.get(f as object);
  if (kept?.code === code) return kept;
  const opts = budgeted(given), it = interpreter(code, opts);
  const [[x], s] = freshVars({ sub: new Sub(), eqs: [], waits: [], next: 0, spend: opts.spend, work: opts.work }, 1);
  const ways: Way[] = [];
  for (const st of pull(it.apply(fromValue(f), [x], boolT(true))(s))) ways.push(wayOf(st, x));
  // Not where steps are counted: the second time would count fewer.
  if (!opts.spend) keptWays.set(f as object, { code, x, ways });
  return { x, ways };
}
function wayOf(st: State, x: Term): Way {
  const said = (t: Term): Expr | null => { const v = walk(t, st); return v instanceof LVar ? evar(`?${v.n}`) as Expr : typeof v === "number" ? enum_(v) as Expr : null; };
  const strict: boolean[] = [], bounds: Eq[] = [], waits = everyWait(st);
  for (const w of waits) {
    if (w.k !== "test" || (w.text !== "<" && w.text !== "≥")) continue;
    const [a, b] = w.args.map(said);
    if (!a || !b) continue;
    strict.push(w.text === "<");
    bounds.push(w.text === "<" ? { lhs: b, rhs: a } : { lhs: a, rhs: b });
  }
  const { eqs: left, limits } = tidied(everyEq(st), { value: deep(x, st) }, bounds);
  return { st, left, limits, strict, only: bounds.length === waits.length && !st.bounds?.length && !st.spans?.length, solvers: {} };
}
// The value nearest to `to` that makes f true (L424e, std.ts nearest), all
// its parts Float64s. Each way f can be true leaves equations between its
// unknowns, and limits (y ≤ 3); nearest.ts finds the point that keeps them,
// and the condition is asked once more of it, so anything else it says holds
// too or this way gives nothing. The nearest of every way's.
export function nearest(code: Code, f: unknown, to: Value, opts: Options = {}): Value | null {
  const target = fromValue(to), { x, ways } = waysOf(code, f, opts);
  let best: { value: Value; off: number } | null = null;
  for (const { st, left, limits, strict, only, solvers } of ways) {
    // What each unknown should be near: a pair (a, a) wants its a near both.
    const wants: Record<string, number[]> = {}, whole: [LVar, Term][] = [];
    const meet = (v: Term, t: Term): boolean => {
      v = walk(v, st);
      if (typeof t === "number") { if (v instanceof LVar) (wants[`?${v.n}`] ??= []).push(t); return v instanceof LVar || typeof v === "number"; }
      if (v instanceof LVar) { whole.push([v, t]); return true; }
      return isData(v) && isData(t) && v.tag === t.tag && v.fields.every((y, i) => meet(y, (t as DataT).fields[i]));
    };
    if (!meet(x, target)) continue;
    const open = Object.fromEntries(Object.entries(wants).map(([k, ts]) => [k, { at: ts.reduce((a, b) => a + b, 0) / ts.length, weight: ts.length }]));
    const names = [...new Set([...Object.keys(open), ...[...left, ...limits].flatMap((e) => [...varsOf(e.lhs), ...varsOf(e.rhs)])])];
    const near = left.length || limits.length
      ? (solvers[names.join(" ")] ??= nearestPoint(left.map((e) => [e.lhs, e.rhs]), names, limits.map((e, i) => [e.lhs, e.rhs, strict[i]])))(open)
      : { at: Object.fromEntries(Object.entries(open).map(([k, w]) => [k, w.at])), off: 0 };
    if (!near) continue;
    const point = near.at;
    const filled = (v: Term, u: State): Term => {
      const w = walk(v, st);
      if (w instanceof LVar) return point[`?${w.n}`] ?? deep(w, u);
      return isData(w) ? { ...w, fields: w.fields.map((y) => filled(y, u)) } as Term : w;
    };
    const take = (value: Value | undefined): boolean => {
      if (value === undefined) return false;
      const apart = (a: Value, b: Value): number => (typeof a === "number" ? (a - (b as number)) ** 2 : (a as Data).fields.reduce<number>((n, y, i) => n + apart(y, (b as Data).fields[i]), 0));
      const off = apart(value, to);
      if (!best || off < best.off) best = { value, off };
      return true;
    };
    // Equations and limits were all, and the point keeps them.
    if (only && near.off <= 1e-12 && take(toValue(filled(x, st)))) continue;
    // Otherwise the solver says whether every condition holds there; the
    // value is made of the point itself. All of it at once: given one unknown
    // first, the solver works out the rest, to fewer digits, and may take
    // another of its answers.
    const ks = Object.keys(open), all = (fields: Term[]): Term => ({ tag: "point", fields });
    const put = eq(all([...whole.map(([v]) => v), ...ks.map((k) => new LVar(+k.slice(1)))]), all([...whole.map(([, t]) => t), ...ks.map((k) => point[k])]));
    for (const u of pull(put(st))) if (!everyEq(u).length && !everyWait(u).length && take(toValue(filled(x, u)))) break;
  }
  return best && (best as { value: Value }).value;
}
// A tuple as it is written: (a, b).
const WRITTEN: Names = { ...stdNames, ...Object.fromEntries(TUPLES.map((_, i) => [tupleVariant(i + 2), ""])) };
const EQUATIONS = new Set(["add", "subtract", "negate", "multiply", "add fractions", "subtract fractions", "negate fraction", "multiply fractions", "divide fractions"]);

const TIDY_AT = 64;
// Leftover equations as a person would write them: unknowns that no port
// shows are substituted away (t = y + 0 and x + t = 10 is x + y = 10).
const tidy = (eqs: Eq[], values: Record<string, Term>): Eq[] => tidied(eqs, values).eqs;
// `limits` say of the same unknowns that one side is at least the other.
function tidied(eqs: Eq[], values: Record<string, Term>, limits: Eq[] = []): { eqs: Eq[]; limits: Eq[] } {
  const seen = new Set<string>();
  const todo = Object.values(values);
  while (todo.length) { const t = todo.pop()!; if (t instanceof LVar) seen.add(`?${t.n}`); else if (isData(t)) todo.push(...t.fields); }
  const sub = (e: Expr, x: string, by: Expr): Expr => e.k === "var" && e.name === x ? by : e.k === "call" ? { ...e, args: e.args!.map((a) => sub(a, x, by)) } : e;
  let out = eqs.slice();
  for (let changed = true; changed;) {
    changed = false;
    for (const eq of out) {
      const [x, by] = eq.lhs.k === "var" && !seen.has(eq.lhs.name!) ? [eq.lhs.name!, eq.rhs] : eq.rhs.k === "var" && !seen.has(eq.rhs.name!) ? [eq.rhs.name!, eq.lhs] : [null, null];
      if (!x || varsOf(by!).has(x)) continue;
      const put = (e: Eq) => ({ lhs: sub(e.lhs, x, by!), rhs: sub(e.rhs, x, by!) });
      out = out.filter((e) => e !== eq).map(put);
      limits = limits.map(put);
      changed = true;
      break;
    }
  }
  const plain = (e: Eq) => ({ lhs: simplify(e.lhs) as Expr, rhs: simplify(e.rhs) as Expr });
  return { eqs: out.map(plain), limits: limits.map(plain) };
}

function portsOf(code: Code, fn: Id, known: string[]): string[] {
  const t = code.nodes[fn];
  const body = t.kind === "def" && t.body ? code.nodes[t.body] : null;
  if (body?.kind === "lambda") return [...body.params, "out"];
  if (isFunctionBuiltin(code, fn)) return [...Array.from({ length: arity(fn) }, (_, i) => String(i)), "out"];
  return relationFor(code, fn).rel.ports;
}

// The solver writes x^2; the editor writes x², like units do.
export const powers = (t: string) => t.replace(/\^(\d+)(?![.\d])/g, (_, d: string) => d.split("").map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[+c]).join(""));

// With the program's names, a constructor reads by its name (rgb(…), not
// its hash), the way showValue prints it.
// Rational's case, once a program with fractions has been read (its id is
// its hash, the same in every program): showTerm writes one as the
// language's own `show` does.
let ratioTag: Id | undefined;
// Digits as a fraction, kept only where show writes them so ("2.5",
// "1/3"); null for any other text.
function fractionRead(text: string): DataT | null {
  const m = /^(-?)(\d+)(?:\.(\d+)|\/([1-9]\d*))?$/.exec(text);
  if (!m || ratioTag === undefined) return null;
  const [top, bottom] = m[4] ? [BigInt(m[1] + m[2]), BigInt(m[4])] : [BigInt(m[1] + m[2] + (m[3] ?? "")), 10n ** BigInt((m[3] ?? "").length)];
  const [a, b] = lowestTerms(norm(top), norm(bottom));
  return BigInt(b) > 0n && showFraction(BigInt(a), BigInt(b)) === text ? dataT(ratioTag, [a, b]) : null;
}

// Text read as a written number is (I438): whole digits as show writes an
// Int are that Int, else an exact fraction; null for any other text.
function literalRead(text: string): Term | null {
  if (/^-?\d+$/.test(text)) { const n = norm(BigInt(text)); return intShow(n) === text ? n : null; }
  // A program with no fraction type (compiled code keeps only the types it
  // uses) can't have a fraction caller: the number show writes so.
  if (ratioTag === undefined) { const x = Number(text); return text.trim() === text && text !== "" && Number.isFinite(x) && showNumber(x) === text ? x : null; }
  const f = fractionRead(text);
  return f && BigInt(f.fields[1] as bigint | number) !== 1n ? f : null;
}

// A value a literal reading gave, at the type the caller has for it
// (I438): an Int as a fraction or a Float64 where the caller's type is
// one, a fraction as a Float64 that is exactly it; undefined where the
// value isn't one of that type.
function fit(v: Term, t: Type | undefined, fraction: Id | undefined): Term | undefined {
  if (!t || t.t !== "con") return v;
  const whole = typeof v === "number" ? Number.isInteger(v) : typeof v === "bigint";
  const ratio = isRatio(v);
  if (t.id === INT) return ratio || (typeof v === "number" && !Number.isInteger(v)) ? undefined : v;
  if (t.id === NUMBER) {
    if (typeof v === "bigint") { const x = Number(v); return BigInt(x) === v ? x : undefined; }
    if (!ratio) return v;
    const [a, b] = (v as DataT).fields as Int[], x = Number(a) / Number(b), parts = Number.isFinite(x) ? ratioParts(decimal(x)) : null;
    return parts && BigInt(norm(parts[0])) === BigInt(a) && BigInt(norm(parts[1])) === BigInt(b) ? x : undefined;
  }
  if (fraction !== undefined && t.id === fraction) return whole ? dataT(ratioTag!, [v as Int, 1]) : v;
  if (t.id === LIST && t.args[0] && isData(v) && v.tag === CONS) {
    const head = fit(v.fields[0], t.args[0], fraction), tail = head === undefined ? undefined : fit(v.fields[1], t, fraction);
    return tail === undefined ? undefined : head === v.fields[0] && tail === v.fields[1] ? v : dataT(CONS, [head!, tail]);
  }
  return v;
}

// A fraction in lowest terms as `show` writes it (numbers-source.ts show
// fraction): its digits when they end (3/2 is 1.5), else top/bottom.
function showFraction(top: bigint, bottom: bigint): string {
  if (bottom === 1n) return String(top);
  let rest = bottom, places = 0;
  for (const p of [2n, 5n]) for (let n = 0; rest % p === 0n; rest /= p) places = Math.max(places, ++n);
  if (rest !== 1n) return `${top}/${bottom}`;
  const digits = String((top < 0n ? -top : top) * 10n ** BigInt(places) / bottom).padStart(places + 1, "0");
  return `${top < 0n ? "-" : ""}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export function showTerm(t: Term, names?: Record<string, string>): string {
  const show = (x: Term) => showTerm(x, names);
  if (t instanceof LVar) return `_${t.n}`;
  if (typeof t === "number") return String(+t.toPrecision(10));
  // An Int is a bigint (#446): it was falling through to <function>.
  if (typeof t === "bigint") return String(t);
  if (typeof t === "string") return JSON.stringify(t);
  if (isData(t)) {
    if (t.tag === CONS || t.tag === NIL) {
      const xs: string[] = [];
      let d: Term = t;
      while (isData(d) && d.tag === CONS) { xs.push(show(d.fields[0])); d = d.fields[1]; }
      return isData(d) ? `[${xs.join(", ")}]` : `[${[...xs, `…${show(d)}`].join(", ")}]`;
    }
    const whole = (x: Term): x is number | bigint => typeof x === "bigint" || (typeof x === "number" && Number.isInteger(x));
    if (t.tag === ratioTag && t.fields.length === 2 && whole(t.fields[0]) && whole(t.fields[1]) && BigInt(t.fields[1]) > 0n) return showFraction(BigInt(t.fields[0]), BigInt(t.fields[1]));
    const name = names?.[t.tag] ?? t.tag;
    return t.fields.length ? `${name}(${t.fields.map(show).join(", ")})` : name;
  }
  return "<function>";
}

// For the forward evaluator: a term back as a value, or undefined if it
// still has unknowns in it.
export function toValue(t: Term): Value | undefined {
  if (t instanceof LVar || hasVars(t)) return undefined;
  return groundValue(t);
}
// A term with no unknowns as a value, with a stack of its own, so a list
// read back from 5000 numbers is as long as it likes (it was one JS call
// per item, and a check for unknowns at each, which was quadratic).
function groundValue(t: Term): Value {
  const leaf = (x: Term): Value => {
    if (typeof x === "object" && x !== null && !isData(x)) {
      if ((x as { orig?: unknown }).orig) return (x as { orig: Value }).orig;
      throw new NotInvertible("a function made while running backwards can't be handed back");
    }
    return x as Value;
  };
  if (!isData(t)) return leaf(t);
  type Frame = { d: Extract<Term, { tag: string; fields: Term[] }>; out: Value[] };
  const root: Value[] = [];
  const stack: { frame: Frame; into: Value[] }[] = [{ frame: { d: t as Frame["d"], out: [] }, into: root }];
  while (stack.length) {
    const top = stack[stack.length - 1], { d, out } = top.frame;
    if (out.length === d.fields.length) {
      stack.pop();
      top.into.push(d.tag === ARRAY_HELD ? STD_IMPL[ARRAY_OPS.of](out[0]) : { tag: d.tag, fields: out } as Value);
      continue;
    }
    const f = d.fields[out.length];
    if (isData(f)) stack.push({ frame: { d: f as Frame["d"], out: [] }, into: out });
    else out.push(leaf(f));
  }
  return root[0];
}

const isHighSurrogate = (u: number) => u >= 0xd800 && u <= 0xdbff;
const isLowSurrogate = (u: number) => u >= 0xdc00 && u <= 0xdfff;
