// What sign a Float64 can have where it is used (FLOAT-VALUES-2026-11-01.md,
// BACKLOG L125b). `x / y` (and Int's quotient and remainder) has no answer when y is 0, `sqrt x` when x is
// negative, `log x` when x isn't positive: those are `Choice` in their
// types, and this drops the Choice at a call whose input is known to be
// fine. Nothing is written for it (no annotations, no hints): the facts
// come from the code itself, the way a reader sees them.
//
//   - a literal's own sign;
//   - a let's value, through the name;
//   - arithmetic: a sum of positives is positive, x · x and |x| are never
//     negative, eˣ and √ of a positive are positive, and so on;
//   - a branch: in the `else` of `if x = 0`, x isn't 0; in the `then` of
//     `if 0 < x`, x is positive (and `and`, `or`, `not` of such tests, and
//     a test written as a definition, `x > 0`, read through its body); what
//     is tested may be a field read too, `l.took` (L258); `and`'s second
//     side where the first holds, `or`'s where it doesn't (L259);
//   - a type's rule: a Rational's bottom is positive;
//   - a list's length is never negative, and one of a list written out
//     (`[the, a, …]`, a cons) is as long as it reads (L262); a test can
//     name the length (`if length(xs) > 0`) or the list (`xs = []`, a
//     match's [] and cons arms) (I936).
//
// A product of two nonzero floats can still underflow to 0; a divisor
// proved nonzero that underflows has no answer at run time all the same.
// Compiled code keeps a search around such a divide for that (`rounded`, I2038).
// Two numbers written are multiplied here, so a product of them that is 0
// is seen (I918).
//
// Prior art: sign analysis is abstract interpretation's first example
// (Cousot and Cousot, POPL 1977); taking facts from branch tests is
// occurrence typing (Tobin-Hochstadt and Felleisen, ICFP 2010) and Liquid
// Haskell's path-sensitive refinements, which a divisor `{v /= 0}` asks
// for by annotation; here it's inferred. CREDITS.md.

import { children, parentLookup, type Code, type Id, type NodeOf, isUse, isCall } from "../model.ts";
import { B } from "../prelude.ts";
import { ALGEBRAIC_OPS, ARITH, ARRAY_OPS, CONS, DIVIDE, WHOLE_POWER, ROUNDING_OPS, FALSE, INT_OPS, NIL, S, TRIG_OPS, TRUE } from "./std.ts";
import { fractionCase, originalOf, PRELUDE_DEFS } from "./prelude-ids.ts";

// A list's length, as written and as a stored list's rows do it; and the
// rows' ways to store a list as written.
const LENGTHS = new Set([PRELUDE_DEFS.length, PRELUDE_DEFS["list tree size"], PRELUDE_DEFS["array length of"]]);
const STORES = new Set([PRELUDE_DEFS["list tree of list"], ARRAY_OPS.of]);

// A set of signs: which of −, 0, + the value can be.
export type Signs = number;
export const NEG = 1, ZERO = 2, POS = 4, ANY = 7;
const NONZERO = NEG | POS, NONNEG = ZERO | POS;
const NO_NAMES: ReadonlyMap<Id, Id> = new Map();
// The prelude's functions that give a function each item of a list, as it
// is: what a filter before them kept, the function is given.
const ITEMWISE = new Set<Id>([PRELUDE_DEFS.map, PRELUDE_DEFS["array map"], PRELUDE_DEFS["array map in order"], PRELUDE_DEFS["any pass"], PRELUDE_DEFS["all pass"], PRELUDE_DEFS["first where"], PRELUDE_DEFS.keep]);

// The builtins with no answer at some inputs, and when an input is fine.
export const PARTIAL: Record<Id, (s: (i: number) => Signs, lit: (i: number) => number | null) => boolean> = {
  [B.div]: (s) => !(s(1) & ZERO),
  // The one ÷ (Division's divide), whatever the type: every number's
  // divide has an answer but by 0, so a divisor known not to be 0 needs no
  // first, as Float64's / needs none (L299k: divide(x, 2) at a Float64
  // said "unhandled effect: Choice" where x / 2 ran).
  [DIVIDE]: (s) => !(s(1) & ZERO),
  [S.mod]: (s) => !(s(1) & ZERO),
  // The one mod (Rounding's), whatever the type (L299q).
  [ROUNDING_OPS.mod]: (s) => !(s(1) & ZERO),
  // Int's quotient and remainder by a divisor known not to be 0, and its
  // power to an exponent known not negative: remainder(n, 3) has no Choice,
  // so FizzBuzz needs no first (I234).
  [INT_OPS.quotient]: (s) => !(s(1) & ZERO),
  [INT_OPS.remainder]: (s) => !(s(1) & ZERO),
  [INT_OPS.power]: (s) => !(s(1) & NEG),
  // The one power (Power's), whatever the type: to an exponent known not
  // negative every number has it (L299l).
  [WHOLE_POWER]: (s) => !(s(1) & NEG),
  [B.sqrt]: (s) => !(s(0) & NEG),
  // An Algebraic's square root, the same (L319): square root(2) needs no first.
  [ALGEBRAIC_OPS.sqrt]: (s) => !(s(0) & NEG),
  // Its k-th root, k written (L322): a whole k of 1 or more, and for an
  // even one a number known not negative. root(8, 3) needs no first.
  [ALGEBRAIC_OPS.root]: (s, lit) => { const k = lit(1); return k !== null && Number.isInteger(k) && k >= 1 && (k % 2 === 1 || !(s(0) & NEG)); },
  [B.log]: (s) => s(0) === POS || !(s(0) & ~POS),
  // 0 to a negative power, or a negative one to a fractional power.
  [B.pow]: (s, lit) => {
    const b = lit(1), whole = b !== null && Number.isInteger(b);
    return !(s(0) & ~POS) || (whole && b! >= 0) || (whole && !(s(0) & ZERO));
  },
};

const flip = (x: Signs) => (x & NEG ? POS : 0) | (x & ZERO) | (x & POS ? NEG : 0);
function plus(a: Signs, b: Signs): Signs {
  let out = 0;
  for (const x of [NEG, ZERO, POS]) for (const y of [NEG, ZERO, POS]) {
    if (!(a & x) || !(b & y)) continue;
    out |= x === ZERO ? y : y === ZERO ? x : x === y ? x : ANY;
  }
  return out;
}
function times(a: Signs, b: Signs): Signs {
  let out = 0;
  for (const x of [NEG, ZERO, POS]) for (const y of [NEG, ZERO, POS]) {
    if (!(a & x) || !(b & y)) continue;
    out |= x === ZERO || y === ZERO ? ZERO : x === y ? POS : NEG;
  }
  return out;
}

const ADD = new Set<Id>([B.add, ARITH.add]), SUB = new Set<Id>([B.sub, ARITH.sub]), MUL = new Set<Id>([B.mul, ARITH.mul]), NEGATE = new Set<Id>([B.neg, ARITH.neg]);
const LESS = new Set<Id>([S.less, ARITH.less]);

// What is known of a name inside a definition's body, from a call to it.
// An input given the same value as an earlier one (dot(a, a)) names that
// one's input as `same`, so a.x · b.x inside is a square (I933).
type Env = Map<Id, { signs: Signs; lit: number | null; same?: Id }>;
const NONE: Env = new Map();

// `rounded`: read as Float64s make them, where a product, a quotient, a
// power or an exp of numbers that aren't 0 can be too small and round to 0.
// The checker doesn't ask for that (a divide by x · x would need a first
// everywhere); the compiler does, to know which divides the checker calls
// answered may still have no answer (scalar.ts, I2038).
export function signAnalysis(code: Code, rounded = false) {
  const tiny = (s: Signs): Signs => (rounded && s & NONZERO ? s | ZERO : s);
  // Each node's parent, built once (a program made from another, as the
  // palette's fillings are, reuses its base's).
  let parents: ((id: Id) => Id | undefined) | null = null;
  const parentOf = (id: Id) => (parents ??= parentLookup(code))(id);
  const target = (id: Id): Id | undefined => { const n = code.nodes[id]; return n?.kind === "ref" ? n.target : undefined; };
  // The definitions whose bodies the answer being worked out has read: a
  // check of a caller, kept by its callees' types, holds only while these
  // bodies are the same (check-cache.ts, I3003).
  let read: Set<Id> | undefined;
  const bodyOf = (d: Id | undefined): Id | undefined => {
    const n = d ? code.nodes[d] : undefined;
    if (n?.kind !== "def" || !n.body) return undefined;
    (read ??= new Set()).add(d!);
    return n.body;
  };
  // Two expressions that are the same value: the same name, or the same
  // field or arithmetic of the same values (rad(x) · rad(x) is a square).
  // Only calls that always give the same answer for the same inputs count.
  // `as`: a name inside a test read through a definition's body, and the
  // name it stands for here (its input's, or the item a filter kept).
  const alike = (x: Id, y: Id, depth = 0, as: ReadonlyMap<Id, Id> = NO_NAMES): boolean => {
    if (x === y) return true;
    const a = code.nodes[x], b = code.nodes[y];
    if (!a || !b || depth > 4) return false;
    if (a.kind === "ref" && b.kind === "ref") return (as.get(a.target) ?? a.target) === (as.get(b.target) ?? b.target);
    if (a.kind === "lit" && b.kind === "lit") return a.value === b.value;
    if (!isCall(a) || !isCall(b) || a.args.length !== b.args.length) return false;
    const f = target(a.fn);
    if (!f || f !== target(b.fn)) return false;
    const pure = code.nodes[f]?.kind === "field" || ADD.has(f) || SUB.has(f) || MUL.has(f) || NEGATE.has(f) || LENGTHS.has(originalOf(f));
    return pure && a.args.every((arg, i) => alike(arg, b.args[i], depth + 1, as));
  };
  // A number known where it's written: a literal, a let or a definition
  // whose value is one, or an input given one.
  const numLit = (id: Id, env: Env = NONE, depth = 0): number | null => {
    const n = code.nodes[id];
    if (!n || depth > 8) return null;
    if (n.kind === "lit") {
      const v = typeof n.value === "number" ? n.value : /^-?\d+$/.test(n.value) ? Number(n.value) : null;
      return v === null || Number.isNaN(v) ? null : v;
    }
    if (n.kind !== "ref") return null;
    const t = code.nodes[n.target];
    if (t?.kind === "def") { const b = bodyOf(n.target); return b ? numLit(b, NONE, depth + 1) : null; }
    if (t?.kind !== "binder") return null;
    if (env.has(n.target)) return env.get(n.target)!.lit;
    const v = letValue(n.target);
    return v ? numLit(v, env, depth + 1) : null;
  };
  // The value a let gives this name: `(b ↦ body)(value)`.
  const letValue = (b: Id): Id | undefined => {
    const p = parentOf(b), pn = p ? code.nodes[p] : undefined;
    if (pn?.kind !== "lambda") return undefined;
    const call = parentOf(p!), cn = call ? code.nodes[call] : undefined;
    return isCall(cn) && cn.fn === p ? cn.args[pn.params.indexOf(b)] : undefined;
  };

  // What a test being `holds` says about the subject: a name, or a value
  // read the same way (`l.took`, alike above). A test written as a call to
  // a definition (`d > 0`, `at least`) is read through its body, its
  // inputs the call's (`given`).
  const said = (cond: Id, holds: boolean, subject: Id, env: Env, depth: number, given: Map<Id, Id> = new Map(), as: ReadonlyMap<Id, Id> = NO_NAMES): Signs => {
    const n = code.nodes[cond];
    if (depth > 8) return ANY;
    const go = (c: Id, h: boolean) => said(c, h, subject, env, depth + 1, given, as);
    // `if t then a else false` holds where t and a do (moving: `if l.took
    // > 0 s then l.length / l.took ≥ slowest moving else false`): what
    // each arm that can give `holds` says, with its test, one or the other.
    if (n?.kind === "match" && !n.otherwise && n.arms.length === 2) {
      let out = 0;
      for (const a of n.arms) {
        const arm = code.nodes[a] as NodeOf<"arm">;
        if (arm.variant !== TRUE && arm.variant !== FALSE) return ANY;
        const k = boolOf(arm.body);
        if (k === !holds) continue;
        out |= go(n.scrutinee, arm.variant === TRUE) & (k === holds ? ANY : go(arm.body, holds));
      }
      return out;
    }
    if (!isCall(n)) return ANY;
    const f = target(n.fn);
    const sub = (a: Id): Id => { const t = target(a); return t !== undefined && given.has(t) ? given.get(t)! : a; };
    const [x, y] = n.args.map(sub);
    const is = (a: Id | undefined) => a !== undefined && alike(a, subject, 0, as);
    if (f === S.not) return go(n.args[0], !holds);
    if (f === S.and) return holds ? go(n.args[0], true) & go(n.args[1], true) : go(n.args[0], false) | go(n.args[1], false);
    if (f === S.or) return holds ? go(n.args[0], true) | go(n.args[1], true) : go(n.args[0], false) & go(n.args[1], false);
    if (f === S.equal) {
      // a = b says a − b (and b − a) is 0, and a ≠ b that it isn't: two
      // numbers apart have a difference apart from 0, Float64's too, as it
      // keeps the numbers under its least normal one (I932).
      const sn = code.nodes[subject], sf = isCall(sn) && sn.args.length === 2 ? target(sn.fn) : undefined;
      if (sf && (SUB.has(sf) || sf === INT_OPS.sub) && x !== undefined && y !== undefined && isCall(sn)) {
        const [l, r] = sn.args;
        if ((alike(l, x, 0, as) && alike(r, y, 0, as)) || (alike(l, y, 0, as) && alike(r, x, 0, as))) return holds ? ZERO : NONZERO;
      }
      // xs = [] says length(xs) is 0, and xs ≠ [] that it is above 0 (I936).
      const of_ = listOfLength(subject);
      if (of_ !== undefined && x !== undefined && y !== undefined && ((alike(x, of_, 0, as) && empty(y)) || (alike(y, of_, 0, as) && empty(x)))) return holds ? ZERO : POS;
      const c = is(x) ? numLit(y, env) : is(y) ? numLit(x, env) : null;
      if (c === null) return ANY;
      const at = c > 0 ? POS : c < 0 ? NEG : ZERO;
      return holds ? at : c === 0 ? NONZERO : ANY;
    }
    if (f && (LESS.has(f) || f === INT_OPS.less)) {
      // x < y says y − x is above 0 and x − y below it, and x ≥ y the
      // other way, 0 included: Float64's too, as it keeps the numbers under
      // its least normal one (I934).
      const sn = code.nodes[subject], sf = isCall(sn) && sn.args.length === 2 ? target(sn.fn) : undefined;
      if (sf && (SUB.has(sf) || sf === INT_OPS.sub) && x !== undefined && y !== undefined && isCall(sn)) {
        const [l, r] = sn.args;
        if (alike(l, y, 0, as) && alike(r, x, 0, as)) return holds ? POS : NEG | ZERO;
        if (alike(l, x, 0, as) && alike(r, y, 0, as)) return holds ? NEG : POS | ZERO;
      }
      // x < c: the subject is left; c < x: it is right.
      if (is(x) && numLit(y, env) !== null) { const c = numLit(y, env)!; return holds ? (c <= 0 ? NEG : ANY) : (c > 0 ? POS : c === 0 ? NONNEG : ANY); }
      if (is(y) && numLit(x, env) !== null) { const c = numLit(x, env)!; return holds ? (c >= 0 ? POS : ANY) : (c < 0 ? NEG : c === 0 ? NEG | ZERO : ANY); }
      // A quotient of the subject by a value of known sign: `l.length /
      // l.took ≥ 0.3 m/s` where l.took is positive says l.length is.
      const over = (q: Id, side: (c: number) => Signs): Signs => {
        const d = code.nodes[q];
        if (!isCall(d) || (target(d.fn) !== B.div && target(d.fn) !== DIVIDE) || d.args.length !== 2 || !is(d.args[0])) return ANY;
        const by = of(d.args[1], env), at = side(numLit(q === x ? y : x, env)!);
        return by === POS ? at : by === NEG ? flip(at) : ANY;
      };
      if (numLit(y, env) !== null) return over(x, (c) => (holds ? (c <= 0 ? NEG : ANY) : (c > 0 ? POS : c === 0 ? NONNEG : ANY)));
      if (numLit(x, env) !== null) return over(y, (c) => (holds ? (c >= 0 ? POS : ANY) : (c < 0 ? NEG : c === 0 ? NEG | ZERO : ANY)));
      return ANY;
    }
    const body = code.nodes[bodyOf(f) ?? ""];
    if (body?.kind === "lambda" && body.params.length === n.args.length) {
      const inner = new Map(body.params.map((p, i) => [p, sub(n.args[i])]));
      // Its inputs given by name stand for those names inside it too
      // (`l.took` inside moving is the l given's).
      const names = new Map(as);
      body.params.forEach((p, i) => { const t = target(sub(n.args[i])); if (t !== undefined) names.set(p, as.get(t) ?? t); });
      return said(body.body, holds, subject, env, depth + 1, inner, names);
    }
    return ANY;
  };
  // A test that is `true` or `false` as written.
  const boolOf = (id: Id): boolean | null => {
    const n = code.nodes[id];
    const t = n?.kind === "ref" ? n.target : isCall(n) && !n.args.length ? target(n.fn) : undefined;
    return t === TRUE ? true : t === FALSE ? false : null;
  };
  // The test each item a filter kept passed: `(l) ↦ …` given the items
  // of `keep(ls, moving)` by map, say, is given only legs that are moving.
  const kept = (lambda: Id): { test: Id; as: Map<Id, Id> } | null => {
    const fn = code.nodes[lambda];
    const at = parentOf(lambda), call = at ? code.nodes[at] : undefined;
    if (fn?.kind !== "lambda" || fn.params.length !== 1 || !isCall(call) || call.args.length !== 2 || call.args[1] !== lambda) return null;
    const job = target(call.fn);
    if (job === undefined || !ITEMWISE.has(originalOf(job))) return null;
    const from = code.nodes[call.args[0]];
    if (!isCall(from) || from.args.length !== 2 || originalOf(target(from.fn) ?? "") !== PRELUDE_DEFS.keep) return null;
    const p = code.nodes[from.args[1]];
    const test = p?.kind === "ref" ? code.nodes[bodyOf(p.target) ?? p.target] : p;
    if (test?.kind !== "lambda" || test.params.length !== 1) return null;
    return { test: test.body, as: new Map([[test.params[0], fn.params[0]]]) };
  };

  // The branches between `at` and the subject's scope (its binder's, when
  // it is a name), and what each says of the subject.
  const guarded = (at: Id, subject: Id, env: Env, b?: Id): Signs => {
    let out = ANY, child = at;
    for (let p = parentOf(at); p; child = p, p = parentOf(p)) {
      const n = code.nodes[p];
      if (b !== undefined && n?.kind === "arm" && n.binds.includes(b)) break;
      if (n?.kind === "lambda") { const k = kept(p); if (k) out &= said(k.test, true, subject, env, 0, new Map(), k.as); }
      if (b !== undefined && n?.kind === "lambda" && n.params.includes(b)) break;
      // `a and b`'s b is worked out only where a holds, `a or b`'s where
      // it doesn't (L259).
      if (isCall(n) && n.args.length === 2 && n.args[1] === child) {
        const f = target(n.fn);
        if (f === S.and || f === S.or) out &= said(n.args[0], f === S.and, subject, env, 0);
        continue;
      }
      // In a match on the list a length reads, its [] arm has length 0 and
      // its cons arm one above 0; its otherwise the other one's (I936).
      const listed = listOfLength(subject);
      if (listed !== undefined && n?.kind === "match" && n.otherwise === child && alike(n.scrutinee, listed)) {
        const vs = n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).variant);
        out &= vs.includes(NIL) && !vs.includes(CONS) ? POS : vs.includes(CONS) && !vs.includes(NIL) ? ZERO : ANY;
        continue;
      }
      if (n?.kind !== "arm" || n.body !== child) continue;
      const m = parentOf(p), match = m ? code.nodes[m] : undefined;
      if (listed !== undefined && match?.kind === "match" && alike(match.scrutinee, listed) && (n.variant === NIL || n.variant === CONS)) { out &= n.variant === NIL ? ZERO : POS; continue; }
      if (match?.kind !== "match" || (n.variant !== TRUE && n.variant !== FALSE)) continue;
      out &= said(match.scrutinee, n.variant === TRUE, subject, env, 0);
    }
    return out;
  };
  // A field read, or arithmetic, of values: a subject a test can name.
  const readOf = (id: Id): boolean => {
    const n = code.nodes[id];
    if (!isCall(n)) return false;
    const f = target(n.fn);
    return !!f && (code.nodes[f]?.kind === "field" || ADD.has(f) || SUB.has(f) || MUL.has(f) || NEGATE.has(f) || (LENGTHS.has(originalOf(f)) && n.args.length === 1));
  };
  // The list a length reads, where the subject is one: length(xs)'s xs.
  const listOfLength = (subject: Id): Id | undefined => {
    const n = code.nodes[subject];
    return isCall(n) && n.args.length === 1 && LENGTHS.has(originalOf(target(n.fn) ?? "")) ? n.args[0] : undefined;
  };
  // An empty list written: [] (nil, or a list of nothing).
  const empty = (id: Id): boolean => {
    const n = code.nodes[id];
    if (n?.kind === "ref") return n.target === NIL;
    return isCall(n) && !n.args.length && (target(n.fn) === NIL || target(n.fn) === S.listOf);
  };

  const entered = new Set<Id>();
  // Each node's signs worked out once for an env and the definitions
  // entered: a let's value read through several names, a few lets deep, is
  // otherwise walked again for every path to it.
  let inside = "";
  // With the definitions it read.
  const memo = new Map<Env, Map<string, { s: Signs; read: Set<Id> | undefined }>>();
  const of = (id: Id, env: Env = NONE, depth = 0): Signs => {
    if (depth > 40) return ANY;
    let m = memo.get(env);
    if (!m) memo.set(env, (m = new Map()));
    const key = `${inside}|${id}`, known = m.get(key);
    if (known !== undefined) { if (known.read) for (const d of known.read) (read ??= new Set()).add(d); return known.s; }
    const outer = read;
    read = undefined;
    let s = ofNode(id, env, depth);
    if (readOf(id)) s &= guarded(id, id, env);
    const mine = read as Set<Id> | undefined;
    m.set(key, { s, read: mine });
    if (!outer) read = mine && new Set(mine);
    else { if (mine) for (const d of mine) outer.add(d); read = outer; }
    return s;
  };
  const ofNode = (id: Id, env: Env, depth: number): Signs => {
    const n = code.nodes[id];
    if (!n) return ANY;
    const lit = numLit(id, env);
    if (lit !== null) return lit > 0 ? POS : lit < 0 ? NEG : ZERO;
    if (n.kind === "ref") {
      const b = n.target, bn = code.nodes[b];
      // A definition's value.
      if (bn?.kind === "def") { const v = bodyOf(b); return v && code.nodes[v]?.kind !== "lambda" && !entered.has(b) ? within(b, () => of(v, NONE, depth + 1)) : ANY; }
      if (bn?.kind !== "binder") return ANY;
      let s = ANY;
      if (env.has(b)) s = env.get(b)!.signs;
      else { const v = letValue(b); if (v) s = of(v, env, depth + 1); }
      // A type's rule: a Rational's bottom is positive.
      const p = parentOf(b), pn = p ? code.nodes[p] : undefined;
      if (pn?.kind === "arm" && pn.variant === fractionCase(code)?.variant && pn.binds.indexOf(b) === 1) s = POS;
      // And its top has the fraction's sign (L321), where the fraction is
      // what the match reads: `as algebraic(2)` is positive, as 2 is.
      if (pn?.kind === "arm" && pn.variant === fractionCase(code)?.variant && pn.binds.indexOf(b) === 0) {
        const m = parentOf(p!), mn = m ? code.nodes[m] : undefined;
        if (mn?.kind === "match") s &= of(mn.scrutinee, env, depth + 1);
      }
      return s & guarded(id, id, env, b);
    }
    if (n.kind === "match") {
      let s = 0;
      for (const a of n.arms) s |= of((code.nodes[a] as NodeOf<"arm">).body, env, depth + 1);
      if (n.otherwise) s |= of(n.otherwise, env, depth + 1);
      return s || ANY;
    }
    if (!isCall(n)) return ANY;
    const fnode = code.nodes[n.fn];
    if (fnode?.kind === "lambda") return of(fnode.body, env, depth + 1);
    const f = target(n.fn);
    if (!f) return ANY;
    // Each input's signs worked out once, however many rules read them.
    const got: Signs[] = [];
    const a = (i: number) => (got[i] ??= n.args[i] ? of(n.args[i], env, depth + 1) : ANY);
    const same = n.args.length === 2 && alike(n.args[0], n.args[1], 0, aliases(env));
    // Two numbers written, or named (far − near with far = 1000.0 and near
    // = 0.1): the sign of their sum or difference as Float64s, which keeps
    // the order of distinct numbers and is 0 only where they meet, so a
    // divide by far − near needs no first (I928).
    if (ADD.has(f) || f === INT_OPS.add || SUB.has(f) || f === INT_OPS.sub) {
      const x = numLit(n.args[0], env), y = numLit(n.args[1], env);
      if (x !== null && y !== null) { const v = ADD.has(f) || f === INT_OPS.add ? x + y : x - y; return v > 0 ? POS : v < 0 ? NEG : ZERO; }
    }
    if (ADD.has(f) || f === INT_OPS.add) return plus(a(0), a(1));
    if (SUB.has(f) || f === INT_OPS.sub) return same ? ZERO : plus(a(0), flip(a(1)));
    if (NEGATE.has(f)) return flip(a(0));
    if (MUL.has(f) || f === INT_OPS.mul) {
      // Two numbers written: their product as a Float64 makes it, which
      // can be 0 though neither is (5e-324 · 0.2 underflows): then a
      // divide by it keeps its Choice, and first(1.0 / (5e-324 · 0.2),
      // else 3.0) gives 3 on every target (I918).
      const x = numLit(n.args[0], env), y = numLit(n.args[1], env);
      if (x !== null && y !== null) { const v = x * y; return v > 0 ? POS : v < 0 ? NEG : ZERO; }
      const s = times(a(0), a(1)); return tiny(same ? s & NONNEG : s);
    }
    // (the one ÷ too, whatever the type: sqrt(0.5 / 2) needs no first)
    if (f === B.div || f === DIVIDE) return tiny(times(a(0), a(1) & NONZERO));
    if (f === B.sqrt || f === ALGEBRAIC_OPS.sqrt) return a(0) & POS ? (a(0) & ZERO ? NONNEG : POS) : ZERO;
    // Trig's exp too, in a definition generic in its number (tobler speed).
    if (f === B.exp || f === TRIG_OPS.exp) return tiny(POS);
    if (f === B.log && numLit(n.args[0], env) !== null && numLit(n.args[0], env)! > 0) { const v = Math.log(numLit(n.args[0], env)!); return v > 0 ? POS : v < 0 ? NEG : ZERO; }
    if (f === B.pow || f === WHOLE_POWER) return a(0) === POS ? tiny(POS) : ANY;
    if (f === S.abs || f === INT_OPS.abs || f === ARITH.abs) { const s = a(0); return (s & NONZERO ? POS : 0) | (s & ZERO); }
    if (f === INT_OPS.toNumber || f === ALGEBRAIC_OPS.toNumber) return a(0);
    // An Int as a fraction is the same number (I416), and as a Float32 too
    // unless it is too small for one: a number written that a binary32
    // holds as other than 0 keeps its sign, as float32(3) is no 0.
    if (originalOf(f) === PRELUDE_DEFS["as fraction"]) return a(0);
    if (originalOf(f) === PRELUDE_DEFS["as float32"]) {
      const v = numLit(n.args[0], env);
      if (v !== null) return Math.fround(v) > 0 ? POS : Math.fround(v) < 0 ? NEG : ZERO;
      return a(0) & NONZERO ? a(0) | ZERO : a(0);
    }
    // An Algebraic from a top and a bottom (`as algebraic`'s).
    if (f === ALGEBRAIC_OPS.fraction) return times(a(0), a(1));
    // A sum of squares, total(zip parts(·, x, x)), is never negative.
    if (f === S.total) {
      const z = code.nodes[n.args[0]];
      if (isCall(z) && target(z.fn) === S.zipParts && MUL.has(target(z.args[0]) ?? "") && target(z.args[1]) !== undefined && target(z.args[1]) === target(z.args[2])) return NONNEG;
    }
    if (LENGTHS.has(originalOf(f)) && n.args.length === 1) return lengthOf(n.args[0], env);
    // A definition's call: its body, its inputs known from here.
    const body = code.nodes[bodyOf(f) ?? ""];
    if (body?.kind === "lambda" && body.params.length === n.args.length && !entered.has(f)) {
      const as = aliases(env), first = (i: number) => n.args.findIndex((x, k) => k < i && alike(x, n.args[i], 0, as));
      const inner: Env = new Map(body.params.map((p, i) => [p, { signs: a(i), lit: numLit(n.args[i], env), ...(first(i) >= 0 ? { same: body.params[first(i)] } : {}) }]));
      return within(f, () => of(body.body, inner, depth + 1));
    }
    return ANY;
  };
  // The signs of a list's length: none or some where the list is written
  // out (`list of`, a cons, nil), through a definition or a let holding
  // it, and never negative otherwise.
  const lengthOf = (id: Id, env: Env, depth = 0): Signs => {
    const n = code.nodes[id];
    if (!n || depth > 8) return NONNEG;
    if (n.kind === "ref") {
      if (n.target === NIL) return ZERO;
      const t = code.nodes[n.target];
      if (t?.kind === "def") { const b = bodyOf(n.target); return b ? lengthOf(b, NONE, depth + 1) : NONNEG; }
      if (t?.kind !== "binder" || env.has(n.target)) return NONNEG;
      const v = letValue(n.target);
      return v ? lengthOf(v, env, depth + 1) : NONNEG;
    }
    if (!isCall(n)) return NONNEG;
    const f = target(n.fn);
    // A list stored as a tree or an array (library-reps.ts): as long as
    // the list it was stored from.
    if (STORES.has(f ?? "") && n.args.length === 1) return lengthOf(n.args[0], env, depth + 1);
    return f === S.listOf ? (n.args.length ? POS : ZERO) : f === CONS ? POS : f === NIL ? ZERO : NONNEG;
  };
  const aliased = new WeakMap<Env, ReadonlyMap<Id, Id>>();
  const aliases = (env: Env): ReadonlyMap<Id, Id> => {
    let m = aliased.get(env);
    if (!m) { m = new Map([...env].flatMap(([p, v]) => (v.same ? [[p, v.same] as [Id, Id]] : []))); aliased.set(env, m); }
    return m;
  };
  const within = <T>(d: Id, f: () => T): T => {
    const was = inside;
    entered.add(d);
    inside = [...entered].sort().join(" ");
    try { return f(); } finally { entered.delete(d); inside = was; }
  };

  // Is this call to a partial builtin always answered?
  const answeredIn = (call: Id, env: Env): boolean => {
    const n = code.nodes[call];
    if (!isCall(n)) return false;
    const f = target(n.fn), ok = f ? PARTIAL[f] : undefined;
    return !!ok && ok((i) => (n.args[i] ? of(n.args[i], env) : ANY), (i) => (n.args[i] ? numLit(n.args[i], env) : null));
  };
  const answered = (call: Id) => answeredIn(call, NONE);

  // Is a call to a definition always answered with these inputs? Its
  // Choice must come only from partial builtins answered here, or from
  // definitions it calls that are, in turn (period(1, 9.81) divides by
  // 9.81). `searches` says which other builtins may give no answer.
  const totalIn = (d: Id, env: Env, searches: (f: Id) => boolean, depth: number): boolean => {
    const body = code.nodes[bodyOf(d) ?? ""];
    if (body?.kind !== "lambda" || depth > 6 || entered.has(d)) return false;
    return within(d, () => {
      const ids = subtreeOf(body.body);
      if (handsSearch(ids, searches)) return false;
      for (const id of ids) {
        const n = code.nodes[id];
        if (isUse(n)) return false;
        if (!isCall(n)) continue;
        const fn = code.nodes[n.fn];
        if (fn?.kind === "lambda") continue;
        const f = target(n.fn);
        if (!f) return false;
        const t = code.nodes[f];
        if (t?.kind === "binder") return false;
        if (PARTIAL[f]) { if (!answeredIn(id, env)) return false; continue; }
        if (t?.kind === "def") {
          const callee = code.nodes[bodyOf(f) ?? ""];
          if (callee?.kind !== "lambda" || !searches(f)) continue;
          const inner: Env = new Map(callee.params.map((p, i) => [p, { signs: n.args[i] ? of(n.args[i], env) : ANY, lit: n.args[i] ? numLit(n.args[i], env) : null }]));
          if (!totalIn(f, inner, searches, depth + 1)) return false;
          continue;
        }
        if (searches(f)) return false;
      }
      return true;
    });
  };
  // I915: a function that may have no answer handed over as a value
  // (map(characters(t), shift), shift a character code) is called where
  // nothing here sees it: a call holding one isn't known to answer.
  const handsSearch = (ids: Id[], searches: (f: Id) => boolean): boolean => {
    const called = new Set(ids.flatMap((id) => { const n = code.nodes[id]; return isCall(n) ? [n.fn] : []; }));
    return ids.some((id) => {
      const f = called.has(id) ? undefined : target(id), t = f ? code.nodes[f] : undefined;
      return !!f && (!!PARTIAL[f] || ((t?.kind === "def" || t?.kind === "builtin") && searches(f)));
    });
  };
  const subtreeOf = (root: Id): Id[] => { const out: Id[] = []; const go = (id: Id) => { out.push(id); const n = code.nodes[id]; if (n) for (const c of children(n)) go(c); }; go(root); return out; };
  const totalCall = (call: Id, searches: (f: Id) => boolean): boolean => {
    const n = code.nodes[call];
    if (!isCall(n)) return false;
    const f = target(n.fn), body = code.nodes[bodyOf(f) ?? ""];
    if (body?.kind !== "lambda" || body.params.length !== n.args.length) return false;
    // What it is given: a function value may be called inside it (a
    // lambda's calls counted as if they were the body's).
    for (const a of n.args) {
      const ids = subtreeOf(a), lam = ids.filter((id) => code.nodes[id]?.kind === "lambda");
      if (handsSearch(ids, searches) || lam.some((l) => subtreeOf(l).some((id) => { const c = code.nodes[id]; if (!isCall(c)) return false; const g = target(c.fn), k = g ? code.nodes[g]?.kind : undefined; return !g ? code.nodes[c.fn]?.kind !== "lambda" : !!PARTIAL[g] || k === "binder" || ((k === "def" || k === "builtin" || k === "field") && searches(g)); }))) return false;
    }
    const env: Env = new Map(body.params.map((p, i) => [p, { signs: of(n.args[i]), lit: numLit(n.args[i]) }]));
    return totalIn(f!, env, searches, 0);
  };
  // What `f` asks, with the definitions whose bodies it read, if any.
  const reading = <T>(f: () => T): { result: T; read: ReadonlySet<Id> | undefined } => { read = undefined; const result = f(); return { result, read }; };
  return { of, answered, totalCall, reading };
}
