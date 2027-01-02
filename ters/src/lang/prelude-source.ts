// The prelude, the first module: list helpers every program can use. It is
// written here with the DSL once, then published (library/build.ts writes
// library/prelude.json). Publishing names each definition by its content,
// so building it again gives the same ids, byte for byte: regenerating a
// published module can't lose anything, unlike regenerating a draft.

import { merge, type Id, type NodeOf } from "../model.ts";
import { B, prelude } from "../prelude.ts";
import { Lang } from "./dsl.ts";
import { stepsOf } from "./steps.ts";
import { makeModule, publish, type Module } from "./modules.ts";
import { library } from "./programs.ts";
import { INT } from "./types.ts";
import { ARRAY_OPS, ROUNDING_V, ROUNDING_OPS, POWERS_V, READING_V, LITERAL_V, FILE_OPS, NEXT_LINE_OP, WRITE_LINE_OP, NEXT_BYTES_OP, ADD_BYTES_OP, ZONE_OPS, ABORT_OP, ARITH, CELL_OPS, COMPARE, CONS, FALSE, INT_OPS, MAP_V, NIL, NONE, ORDER_V, OUTCOME_V, PAIR_V, S, SET_V, SOME, TEXT_OPS, TIMES_V, ALGEBRA_V, TRIG_V, TRIG_POLAR, TRIG_UNPOLAR, TRIG_ASIN, TRIG_ACOS, TRUE, TICKET_V, AWAIT_OP, START_TIMER_OP, NOW_OP, WAIT_OP, BRANCH_V, ARITHMETIC_V, TRIG_OPS, ORDERED_V, DIVISION_V, SHOWN_V, SHOW_ANY, BITS_V, WORD_SIZES, WORD_V, EXTENDED_V, ALGEBRAIC_OPS, REAL_OPS, CHECK_OP, RANDOM_OP, QUEUE_V, PRIORITY_QUEUE_V, POOL_V, POOL_KEY_V, TENSOR_V, BYTES_V, JSON_V, DATE_V, TIME_OF_DAY_V, INSTANT_V, EMBEDDING_V, STATE_OPS, PIPE_OPS, SEND, stdNames, std } from "./std.ts";

export function buildPrelude(): Module {
  const k = new Lang();
  // The four every example used to carry its own copy of.
  const { each, map, keep, showNumbers } = library(k);

  const length = k.def("length");
  k.define(length, k.fn(["list"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.int(0) },
    { variant: CONS, names: ["item", "rest"], results: [null, "length of rest"], body: (_, [, r]) => k.call(INT_OPS.add, r!, k.int(1)) },
  ])));

  const sum = k.def("sum");
  k.define(sum, k.fn(["numbers"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    // + for every number type, as + itself is (BACKLOG L136).
    { variant: CONS, names: ["n", "rest"], results: [null, "sum of rest"], body: ([n], [, r]) => k.call(ARITH.add, n, r!) },
  ])));

  const append = k.def("append");
  k.define(append, k.fn(["front", "back"], (front, back) => k.fold(front, [
    { variant: NIL, names: [], body: () => back },
    { variant: CONS, names: ["item", "rest"], results: [null, "rest and back"], body: ([item], [, r]) => k.call(CONS, item, r!) },
  ])));

  // A helper: one item at the end of a list, published with the module,
  // not offered. A definition consing onto a call of itself becomes a
  // loop adding each item so (cons-onto.ts, C232); an array pushes it
  // into its free room, where append(list, [item]) made an array of one
  // first (C250).
  const addedAtEnd = k.def("added at end");
  k.define(addedAtEnd, k.fn(["list", "item"], (xs, x) => k.call(append, xs, k.call(CONS, x, NIL))));

  // A helper: published with the module, used by reverse, not offered.
  const onto = k.def("reverse onto");
  k.define(onto, k.fn(["list", "onto"], (xs, acc) => k.match(xs, [
    { variant: NIL, names: [], body: () => acc },
    { variant: CONS, names: ["item", "rest"], body: ([item, rest]) => k.call(onto, rest, k.call(CONS, item, acc)) },
  ])));
  const reverse = k.def("reverse");
  k.define(reverse, k.fn(["list"], (xs) => k.call(onto, xs, NIL)));

  // solve names a definition, so running a function value backwards goes
  // through one that calls it: inverse(f, y) is the x with f(x) = y.
  const applied = k.def("applied");
  k.define(applied, k.fn(["f", "x"], (f, x) => k.call(f, x)));
  const [fPort, xPort] = (k.code.nodes[(k.code.nodes[applied] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  const inverse = k.def("inverse");
  k.define(inverse, k.fn(["f", "y"], (f, y) => k.solve(applied, { [fPort]: f, out: y }, { [xPort]: "x" }, ({ [xPort]: x }) => x)));

  // Go to another space, act there, come back: f⁻¹ ∘ g ∘ f, the f⁻¹ from
  // running f backwards (NOTES.md, conjugation; examples/conjugate).
  const conjugate = k.def("conjugate");
  k.define(conjugate, k.fn(["f", "g"], (f, g) => k.fn(["x"], (x) => k.call(inverse, f, k.call(g, k.call(f, x))))));

  // A function takes all its inputs at once (model.ts: a lambda's params
  // are a list), so a function of one input that gives back a function is
  // something you ask for (BACKLOG L87, Ersagun 2026-10-26: "non curried
  // is easier to reason about"). Curry and uncurry are named after Haskell
  // Curry, the standard names (Haskell's Prelude has both).
  const curry = k.def("curry");
  k.define(curry, k.fn(["f"], (f) => k.fn(["a"], (a) => k.fn(["b"], (b) => k.call(f, a, b)))));
  const uncurry = k.def("uncurry");
  k.define(uncurry, k.fn(["f"], (f) => k.fn(["a", "b"], (a, b) => k.call(k.call(f, a), b))));
  const partially = k.def("partially");
  k.define(partially, k.fn(["f", "a"], (f, a) => k.fn(["b"], (b) => k.call(f, a, b))));
  const flip = k.def("flip");
  k.define(flip, k.fn(["f"], (f) => k.fn(["a", "b"], (a, b) => k.call(f, b, a))));

  // The other comparisons, over the one generic `<` (and Text's over
  // `comes before`), so they work on every ordered number type, run
  // backwards and differentiate with no rules of their own; and the
  // smaller and larger of two numbers, which shaders compile to min and
  // max.
  const compare = (name: string, less: Id, f: (less: (a: Id, b: Id) => Id, a: Id, b: Id) => Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["a", "b"], (a, b) => f((x, y) => k.call(less, x, y), a, b)));
    return d;
  };
  const atMost = compare("at most", ARITH.less, (lt, a, b) => k.call(S.not, lt(b, a)));
  const moreThan = compare("more than", ARITH.less, (lt, a, b) => lt(b, a));
  const atLeast = compare("at least", ARITH.less, (lt, a, b) => k.call(S.not, lt(a, b)));
  const smaller = compare("smaller", ARITH.less, (lt, a, b) => k.if(lt(a, b), a, b));
  const larger = compare("larger", ARITH.less, (lt, a, b) => k.if(lt(a, b), b, a));
  // Rounding up and to the nearest (L332), for every number that rounds
  // down, from its floor: ceiling is the floor of −x turned back, and
  // round takes the floor or one more by which is nearer, a half going
  // away from 0 as show decimals does. No number is written but 1, so an
  // Int rounds too (to itself), and an exact number exactly.
  const ceiling = k.def("ceiling");
  k.define(ceiling, k.fn(["x"], (x) => k.call(ARITH.neg, k.call(ROUNDING_OPS.floor, k.call(ARITH.neg, x)))));
  // What is left is taken from the whole number towards 0, which a Float64
  // has exactly: −0.49999999999999994 less its floor is a half already, and
  // rounded to −1 (I2081).
  const round = k.def("round");
  const twiceUnderOne = (x: Id, y: Id) => k.call(ARITH.less, k.let("what is left", k.call(ARITH.sub, x, y), (left) => k.call(ARITH.add, left, left)), k.lit(1));
  k.define(round, k.fn(["x"], (x) => k.let("floor", k.call(ROUNDING_OPS.floor, x), (f) => k.let("up", k.call(ARITH.add, f, k.lit(1)), (up) =>
    k.if(k.call(ARITH.less, x, k.lit(0)), k.if(twiceUnderOne(up, x), up, f), k.if(twiceUnderOne(x, f), f, up))))));
  // as int (L296, Ersagun 2026-11-30): a cast is a function. A literal is
  // any number until its place settles it, and a count the checker reads
  // has to be an Int (counting.ts), so `k ≤ as int(0)` says so in the
  // program, with no type written on the literal or the definition. It
  // gives its input back: the other arm is an Int literal that never runs,
  // there so that the input's type is Int.
  const asInt = k.def("as int");
  k.define(asInt, k.fn(["x"], (x) => k.if(TRUE, x, k.int(0))));
  // The same five over Float64's own <, as they were published before the
  // one generic < reached them: kept, hidden, so a program saved before
  // still opens and runs (its references are by hash). Not offered.
  const numberOnly = ["at most", "more than", "at least", "smaller", "larger"].map((name, i) => compare(name, S.less, [
    (lt: (a: Id, b: Id) => Id, a: Id, b: Id) => k.call(S.not, lt(b, a)), (lt: (a: Id, b: Id) => Id, a: Id, b: Id) => lt(b, a),
    (lt: (a: Id, b: Id) => Id, a: Id, b: Id) => k.call(S.not, lt(a, b)), (lt: (a: Id, b: Id) => Id, a: Id, b: Id) => k.if(lt(a, b), a, b),
    (lt: (a: Id, b: Id) => Id, a: Id, b: Id) => k.if(lt(a, b), b, a),
  ][i]));
  const notAfter = compare("not after", TEXT_OPS.less, (lt, a, b) => k.call(S.not, lt(b, a)));
  const after = compare("comes after", TEXT_OPS.less, (lt, a, b) => lt(b, a));
  const notBefore = compare("not before", TEXT_OPS.less, (lt, a, b) => k.call(S.not, lt(a, b)));
  // Text's copies of ≤ > ≥, from before Text had the one < (L152): kept so
  // programs saved before still open, not offered.
  const textOnly = [notAfter, after, notBefore];
  // Letters and digits, and a text's case (BACKLOG L133, GAPS round 6
  // NG1: notebook wrote lower, wordy and between with character codes, calc
  // its own digit and letter). The English letters A to Z and the digits 0
  // to 9 only, as C's isalpha and isdigit in the "C" locale; other
  // alphabets' letters and cases are left as they are for now.
  const inRange = (c: Id, lo: string, hi: string) => k.and(k.equal(k.call(TEXT_OPS.length, c), k.int(1)),
    k.and(k.call(S.not, k.call(TEXT_OPS.less, c, k.lit(lo))), k.call(S.not, k.call(TEXT_OPS.less, k.lit(hi), c))));
  const isDigit = k.def("is digit");
  k.define(isDigit, k.fn(["character"], (c) => inRange(c, "0", "9")));
  const isLetter = k.def("is letter");
  k.define(isLetter, k.fn(["character"], (c) => k.call(S.or, inRange(c, "a", "z"), inRange(c, "A", "Z"))));
  // One character moved between the cases, by its code: A to Z and a to z
  // are 32 apart.
  const shifted = (name: string, lo: string, hi: string, by: number) => {
    const d = k.def(name);
    k.define(d, k.fn(["character"], (c) => k.if(inRange(c, lo, hi),
      k.call(S.first, k.thunk(() => k.call(TEXT_OPS.fromCode, k.call(INT_OPS.add, k.call(TEXT_OPS.code, c), k.int(by)))), k.thunk(() => c)), c)));
    return d;
  };
  const lowerOne = shifted("lowercase character", "A", "Z", 32), upperOne = shifted("uppercase character", "a", "z", -32);
  // A to Z only, for identifiers, hex and protocols (L214b): people's text
  // goes through `uppercase(text, in: locale)`, whose answer depends on
  // the language (Turkish i goes up to İ).
  const lowercase = k.def("ascii lowercase");
  k.define(lowercase, k.fn(["text"], (t) => k.call(TEXT_OPS.joinAll, k.call(map, k.call(TEXT_OPS.characters, t), lowerOne), k.lit(""))));
  const uppercase = k.def("ascii uppercase");
  k.define(uppercase, k.fn(["text"], (t) => k.call(TEXT_OPS.joinAll, k.call(map, k.call(TEXT_OPS.characters, t), upperOne), k.lit(""))));
  // A text's start and end (BACKLOG L134, GAPS round 6 NG2): notebook
  // wrote ends with from length and slice, and routes its blank-line test.
  const startsWith = k.def("starts with");
  k.define(startsWith, k.fn(["text", "start"], (t, p) => k.let("n", k.call(TEXT_OPS.length, p), (m) =>
    k.and(k.call(S.not, k.call(INT_OPS.less, k.call(TEXT_OPS.length, t), m)), k.equal(k.call(TEXT_OPS.slice, t, k.int(0), m), p)))));
  const endsWith = k.def("ends with");
  k.define(endsWith, k.fn(["text", "end"], (t, p) => k.let("length", k.call(TEXT_OPS.length, t), (l) =>
    k.let("n", k.call(TEXT_OPS.length, p), (m) =>
      k.and(k.call(S.not, k.call(INT_OPS.less, l, m)), k.equal(k.call(TEXT_OPS.slice, t, k.call(INT_OPS.sub, l, m), l), p))))));

  // A text's inside (L169, REVIEW-2026-11-02d §4): board spelled "the
  // title has these words" as not (find(…) < 0) under a first, and machine
  // sliced after starts with five times. contains text is find's Choice
  // asked only whether there is a position (Python's `in`, JavaScript's
  // includes); after prefix is starts with and the slice as one Choice,
  // "if it starts so, the rest" (Python 3.9's removeprefix, which gives
  // the text unchanged instead of no answer).
  const containsText = k.def("contains text");
  k.define(containsText, k.fn(["text", "part"], (t, p) => k.call(S.first, k.thunk(() => k.seq(k.call(TEXT_OPS.find, t, p), k.true)), k.thunk(() => k.false))));
  const afterPrefix = k.def("after prefix");
  k.define(afterPrefix, k.fn(["text", "prefix"], (t, p) => k.if(k.call(startsWith, t, p), k.call(TEXT_OPS.slice, t, k.call(TEXT_OPS.length, p), k.call(TEXT_OPS.length, t)), k.call(S.fail))));

  // A text repeated and padded, a list of lists flattened (BACKLOG L148,
  // GAPS round 7 SL3 and SL4: sheet wrote spaces, padded and flattened
  // itself). JavaScript's repeat, padStart and padEnd, and flat and
  // flatMap (Haskell's concat and concatMap).
  const repeated = k.def("repeated");
  k.define(repeated, k.fn(["text", "times"], (t, n) => k.call(TEXT_OPS.joinAll, k.call(map, k.call(INT_OPS.range, n), k.fn(["i"], () => t)), k.lit(""))));
  const padding = (t: Id, w: Id, fill: Id, put: (pad: Id) => Id) => k.let("short by", k.call(INT_OPS.sub, w, k.call(TEXT_OPS.length, t)), (by) =>
    k.if(k.call(INT_OPS.less, k.int(0), by), put(k.call(TEXT_OPS.slice, k.call(repeated, fill, by), k.int(0), by)), t));
  const padStart = k.def("padded start");
  k.define(padStart, k.fn(["text", "width", "fill"], (t, w, fill) => padding(t, w, fill, (pad) => k.call(S.concat, pad, t))));
  const padEnd = k.def("padded end");
  k.define(padEnd, k.fn(["text", "width", "fill"], (t, w, fill) => padding(t, w, fill, (pad) => k.call(S.concat, t, pad))));

  // Grammar pieces (L70a, GRAMMARS-2026-11-02): a printer written with
  // them reads text when run backwards. Each prints one way and reads
  // several (relate.ts's grammarGoal): `spaced` any spaces around, none
  // too, and `optional parens` the parentheses a printer leaves out where
  // they aren't needed. Rendel and Ostermann's invertible syntax
  // descriptions and Boomerang's canonical lenses (docs/language/CREDITS.md).
  const spaced = k.def("spaced");
  k.define(spaced, k.fn(["text"], (t) => k.call(S.concat, k.lit(" "), k.call(S.concat, t, k.lit(" ")))));
  const optionalParens = k.def("optional parens");
  k.define(optionalParens, k.fn(["needed", "text"], (needed, t) => k.if(needed, k.call(S.concat, k.lit("("), k.call(S.concat, t, k.lit(")"))), t)));
  const flatten = k.def("flatten");
  k.define(flatten, k.fn(["lists"], (ls) => k.fold(ls, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["list", "rest"], results: [null, "rest flattened"], body: ([l], [, r]) => k.call(append, l, r!) },
  ])));
  const flatMap = k.def("flat map");
  k.define(flatMap, k.fn(["list", "f"], (xs, f) => k.call(flatten, k.call(map, xs, f))));

  // Ends of a Choice that can't happen, or has a plain default (L174, GAPS
  // round 10 KL1): clinic wrote `int of`, `share` and three more to end
  // one. A Float64 is finite (L125), so the whole number at or below one
  // always exists; `whole part` stays a Choice for the programs that
  // handle it. `divided or` is a / b, or the default when b is 0.
  const wholeOf = k.def("whole of");
  k.define(wholeOf, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(INT_OPS.wholePart, x)), k.thunk(() => k.int(0)))));
  const dividedOr = k.def("divided or");
  k.define(dividedOr, k.fn(["a", "b", "otherwise"], (a, b, o) => k.call(S.first, k.thunk(() => k.call(B.div, a, b)), k.thunk(() => o))));

  // The Ints from start up to end, end left out (BACKLOG L147, GAPS round
  // 7 SL2: sheet counted `numbers from` itself), as Python's range(a, b).
  const rangeFrom = k.def("range from");
  k.define(rangeFrom, k.fn(["start", "end"], (a, b) => k.call(map, k.call(INT_OPS.range, k.call(INT_OPS.sub, b, a)), k.fn(["i"], (i) => k.call(INT_OPS.add, a, i)))));

  // Extended a (FLOAT-VALUES-2026-11-01.md §3, BACKLOG L125d): a number type
  // with −∞ and +∞ around it, for any ordered number type. The extended
  // reals' rules (∞ + 1 = ∞, −2 · ∞ = −∞), and no answer where they have
  // none (∞ − ∞, 0 · ∞), so there is no NaN here either. Its order is
  // total; minimum of no numbers is +∞, its identity.
  const X = EXTENDED_V;
  const ext = (v: Id, minus: () => Id, finite: (x: Id) => Id, plus: () => Id, name = "value") => k.match(v, [
    { variant: X.minus, names: [], body: minus },
    { variant: X.finite, names: [name], body: ([x]) => finite(x) },
    { variant: X.plus, names: [], body: plus },
  ]);
  const fin = (x: Id) => k.call(X.finite, x);
  const nothing = () => k.call(S.fail);
  const extDef = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const extLess = extDef("extended less", ["a", "b"], (a, b) => ext(a,
    () => ext(b, () => FALSE, () => TRUE, () => TRUE),
    (x) => ext(b, () => FALSE, (y) => k.call(ARITH.less, x, y), () => TRUE, "other"),
    () => FALSE));
  const extAdd = extDef("extended add", ["a", "b"], (a, b) => ext(a,
    () => ext(b, () => X.minus, () => X.minus, nothing),
    (x) => ext(b, () => X.minus, (y) => fin(k.call(ARITH.add, x, y)), () => X.plus, "other"),
    () => ext(b, nothing, () => X.plus, () => X.plus)));
  const extNeg = extDef("extended negate", ["a"], (a) => ext(a, () => X.plus, (x) => fin(k.call(ARITH.neg, x)), () => X.minus));
  const extSub = extDef("extended subtract", ["a", "b"], (a, b) => k.call(extAdd, a, k.call(extNeg, b)));
  // ±∞ times a finite x: no answer when x is 0, else ∞ with the signs' product.
  const infTimes = (x: Id, plus: boolean) => k.if(k.equal(x, k.lit(0)), k.call(S.fail),
    k.if(k.call(ARITH.less, k.lit(0), x), plus ? X.plus : X.minus, plus ? X.minus : X.plus));
  const extMul = extDef("extended multiply", ["a", "b"], (a, b) => ext(a,
    () => ext(b, () => X.plus, (y) => infTimes(y, false), () => X.minus, "other"),
    (x) => ext(b, () => infTimes(x, false), (y) => fin(k.call(ARITH.mul, x, y)), () => infTimes(x, true), "other"),
    () => ext(b, () => X.minus, (y) => infTimes(y, true), () => X.plus, "other")));
  const extreme = (name: string, empty: Id, keepLeft: (a: Id, b: Id) => Id) => extDef(name, ["numbers"], (xs) => k.fold(xs, [
    { variant: NIL, names: [], body: () => empty },
    { variant: CONS, names: ["x", "rest"], results: [null, `the rest's ${name}`], body: ([x], [, r]) =>
      k.let("x, extended", fin(x), (fx) => k.if(keepLeft(fx, r!), fx, r!)) },
  ]));
  const minimum = extreme("minimum", X.plus, (a, b) => k.call(extLess, a, b));
  const maximum = extreme("maximum", X.minus, (a, b) => k.call(extLess, b, a));
  const n = { add: (a: Id, b: Id) => k.call(B.add, a, b), sub: (a: Id, b: Id) => k.call(B.sub, a, b), mul: (a: Id, b: Id) => k.call(B.mul, a, b), div: (a: Id, b: Id) => k.call(B.div, a, b) };
  // An algebra's product from its multiplication table (ALGEBRA-TABLES.md):
  // a and b are records of Float64s, each line says what two basis
  // elements multiply to, and the product is the sum over the lines of
  // (a's part along the left one) · (b's part along the right one) · what
  // they give. The part along a basis element is the parts multiplied
  // pairwise and added, so the basis must be the records with one part 1.
  // This is the algebra's structure constants, the textbook construction.
  const along = (x: Id, e: Id) => k.call(S.total, k.call(S.zipParts, B.mul, x, e));
  const tableProduct = k.def("table product");
  k.define(tableProduct, k.fn(["table", "a", "b"], (table, a, b) => k.fold(table, [
    { variant: NIL, names: [], body: () => k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), a) },
    { variant: CONS, names: ["line", "rest"], results: [null, "the rest's sum"], body: ([line], [, rest]) => k.match(line, [
      { variant: TIMES_V, names: ["left", "right", "gives"], body: ([e, f, g]) => k.let("weight", n.mul(along(a, e), along(b, f)), (w) =>
        k.call(S.zipParts, B.add, k.call(S.mapParts, k.fn(["part"], (x) => n.mul(w, x)), g), rest!)) },
    ]) },
  ])));

  // Trig at Float64 (INTERFACES.md, L40f): its builtins. Found by its type
  // when a use of sin needs Float64's, so not offered.
  // Ways (WAYS.md, BACKLOG L96): sin and cos from each other, so an
  // implementation of Trig may give one and leave the other `by its ways`.
  // The pair is a cycle; the compiler follows it only from a field the
  // implementation gives.
  const way = (name: string, field: Id, body: () => Id) => { const d = k.def(name); k.define(d, body()); (k.code.nodes[d] as NodeOf<"def">).way = field; return d; };
  const cosBySin = way("cos by sin", TRIG_OPS.cos, () => k.fn(["x"], (x) => k.call(TRIG_OPS.sin, k.call(ARITH.add, x, k.lit(Math.PI / 2)))));
  const sinByCos = way("sin by cos", TRIG_OPS.sin, () => k.fn(["x"], (x) => k.call(TRIG_OPS.cos, k.call(ARITH.sub, x, k.lit(Math.PI / 2)))));
  // Polar (POLAR.md, L97c): Trig's field with results, (length, angle) →
  // x, y. A type gives it, or sin and cos and gets it by their way; sin and
  // cos come from it in turn, each reading one of its results.
  const polarBy = way("polar by sincos", TRIG_POLAR, () => k.fn(["length", "angle", "x", "y"], (r, t, x, y) =>
    k.and(k.equal(x, k.call(ARITH.mul, r, k.call(TRIG_OPS.cos, t))), k.equal(y, k.call(ARITH.mul, r, k.call(TRIG_OPS.sin, t))))));
  k.results(polarBy, "x", "y");
  const sinByPolar = way("sin by polar", TRIG_OPS.sin, () => k.fn(["angle"], (t) => k.solve(TRIG_POLAR, { 0: k.lit(1), 1: t, out: k.true }, { 3: "y" }, ({ 3: y }) => y)));
  const cosByPolar = way("cos by polar", TRIG_OPS.cos, () => k.fn(["angle"], (t) => k.solve(TRIG_POLAR, { 0: k.lit(1), 1: t, out: k.true }, { 2: "x" }, ({ 2: x }) => x)));
  const polarF = k.def("float64 polar");
  k.define(polarF, k.fn(["length", "angle", "x", "y"], (r, t, x, y) =>
    k.and(k.equal(x, k.call(B.mul, r, k.call(B.cos, t))), k.equal(y, k.call(B.mul, r, k.call(B.sin, t))))));
  k.results(polarF, "x", "y");
  // Unpolar (L97c2), polar's other direction: atan2 and the length.
  const unpolarF = k.def("float64 unpolar");
  k.define(unpolarF, k.fn(["length", "angle", "x", "y"], (r, t, x, y) =>
    k.and(k.equal(r, k.call(B.sqrt, k.call(B.add, k.call(B.mul, x, x), k.call(B.mul, y, y)))), k.equal(t, k.call(B.atan2, y, x)))));
  k.results(unpolarF, "length", "angle");
  // asin and acos (L97c3) read the angle off unpolar: asin s is the angle
  // of (√(1 − s²), s), acos c of (c, √(1 − c²)). A type with a square root
  // of its own gives them with it; the ways take √x as e^(½ log x), from
  // Trig's own exp and log, for any type that has them.
  const onUnpolar = (x: Id, y: Id) => k.solve(TRIG_UNPOLAR, { 0: x, 1: y, out: k.true }, { 3: "angle" }, ({ 3: t }) => t);
  const rest = (v: Id) => k.call(ARITH.sub, k.lit(1), k.call(ARITH.mul, v, v));
  const root = (v: Id) => k.call(TRIG_OPS.exp, k.call(ARITH.mul, k.lit(0.5), k.call(TRIG_OPS.log, v)));
  const asinBy = way("asin by unpolar", TRIG_ASIN, () => k.fn(["s"], (sv) => onUnpolar(root(rest(sv)), sv)));
  const acosBy = way("acos by unpolar", TRIG_ACOS, () => k.fn(["c"], (cv) => onUnpolar(cv, root(rest(cv)))));
  const asinF = k.def("float64 asin");
  k.define(asinF, k.fn(["s"], (sv) => onUnpolar(k.call(B.sqrt, k.call(B.sub, k.lit(1), k.call(B.mul, sv, sv))), sv)));
  const acosF = k.def("float64 acos");
  k.define(acosF, k.fn(["c"], (cv) => onUnpolar(cv, k.call(B.sqrt, k.call(B.sub, k.lit(1), k.call(B.mul, cv, cv))))));
  const trigF = k.def("trig at float64");
  k.define(trigF, k.call(TRIG_V, ...[B.sin, B.cos, B.tan, B.exp, B.log, polarF, unpolarF, asinF, acosF].map((b) => k.x(b))));

  // Laws, tests in the language (T7): each performs Check, so `ters test`
  // and test/prelude-laws.test.ts run them on small values. Complex's are
  // the numbers module's (L207b).
  const expect = (holds: Id, what: string) => k.call(CHECK_OP, holds, k.lit(what));
  // Two Float64s that agree to the precision floats carry: within 1e-9 of
  // each other, relative to their size. `equal` is exact (L197, Ersagun's
  // choice 2026-11-03); near is how a program says "the same up to
  // rounding", as a law over floats does: √2 · √2 is near 2, not equal to
  // it. The solver checks an answer it found the same way (run.ts close).
  const near = k.def("near");
  k.define(near, k.fn(["a", "b"], (a, b) => k.let("gap", k.call(S.abs, n.sub(a, b)), (gap) =>
    k.call(S.not, k.call(S.less, n.mul(k.lit(1e-9), n.add(n.add(k.lit(1), k.call(S.abs, a)), k.call(S.abs, b))), gap)))));
  // Ways agree (WAYS.md step 4, BACKLOG L96d): each way of a Trig field
  // against Float64's own field on small values, as T7 laws, so `ters test`
  // and test/prelude-laws.test.ts run them, with `near`: the ways are other
  // roundings of one real function. asin and acos are
  // given a sine and a cosine, which are in their domain.
  const agrees = (way: Id, own: (x: Id) => Id, what: string, input = (x: Id) => x) => {
    const d = k.def(`${what} agrees at Float64`);
    // Two small Float64s mixed, so more values are tried than one gives,
    // and kept within [−3, 3]: far out, x + π/2 rounds away more than the
    // tolerance (1e9 + π/2 is off by 6e-8), a disagreement of floats, not
    // of the ways.
    k.define(d, k.fn(["x", "y"], (x, y) => k.let("given", input(k.call(B.mul, k.lit(3), k.call(B.sin, k.call(B.add, x, k.call(B.mul, y, k.lit(0.37)))))), (v) => expect(k.call(near, k.call(way, v), own(v)), `${what}(x) is near its field at Float64`))));
    return d;
  };
  // polar by sincos gives x and y from a length and an angle: near what
  // Float64's own polar gives.
  const polarAgrees = k.def("polar by sincos agrees at Float64");
  const [byLength, byAngle, byX, byY] = (k.code.nodes[(k.code.nodes[polarBy] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  k.define(polarAgrees, k.fn(["length", "angle"], (r, t) => k.let("r", k.call(B.add, r, k.lit(0)), (rr) =>
    k.solve(TRIG_POLAR, { 0: rr, 1: t, out: k.true }, { 2: "x", 3: "y" }, ({ 2: x, 3: y }) =>
      k.solve(polarBy, { [byLength]: rr, [byAngle]: t, out: k.true }, { [byX]: "x2", [byY]: "y2" }, ({ [byX]: x2, [byY]: y2 }) =>
        expect(k.and(k.call(near, x, x2), k.call(near, y, y2)), "polar by sincos is near Float64's polar"))))));
  const wayLaws = [
    agrees(cosBySin, (v) => k.call(B.cos, v), "cos by sin"),
    agrees(sinByCos, (v) => k.call(B.sin, v), "sin by cos"),
    agrees(sinByPolar, (v) => k.call(B.sin, v), "sin by polar"),
    agrees(cosByPolar, (v) => k.call(B.cos, v), "cos by polar"),
    agrees(asinBy, (v) => k.call(asinF, v), "asin by unpolar", (x) => k.call(B.sin, x)),
    agrees(acosBy, (v) => k.call(acosF, v), "acos by unpolar", (x) => k.call(B.cos, x)),
    polarAgrees,
  ];
  const laws = wayLaws;

  // Clifford algebras (ALGEBRA-TABLES.md, BACKLOG L42): the table of the
  // algebra whose basis vectors square to `squares` (1, −1 or 0 each, so
  // Cl(p, q, r) is p ones, q minus ones and r zeros), for a record type
  // whose parts are the blades in the order 1, e₁, e₂, e₁e₂, e₃, e₁e₃, … . A blade is which basis vectors it has, a list of Bools.
  // e_A · e_B is ± the blade with the vectors in one and not both, its sign
  // a −1 for each swap putting them in order and the square of each vector
  // they share. The standard construction (as in ganja.js; Dorst, Fontijne
  // and Mann, Geometric Algebra for Computer Science, 2007).
  const bladesOf = k.def("blades of");
  k.define(bladesOf, k.fn(["squares"], (sq) => k.fold(sq, [
    { variant: NIL, names: [], body: () => k.list(NIL) },
    { variant: CONS, names: ["square", "rest"], results: [null, "the rest's blades"], body: (_, [, r]) => k.fold(r!, [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["blade", "more"], results: [null, "more with this vector"], body: ([b], [, m]) =>
        k.call(CONS, k.call(CONS, FALSE, b), k.call(CONS, k.call(CONS, TRUE, b), m!)) },
    ]) },
  ])));
  const outer = k.def("blade outer");
  k.define(outer, k.fn(["a", "b"], (a, b) => k.match(a, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["x", "xs"], body: ([x, xs]) => k.match(b, [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["y", "ys"], body: ([y, ys]) => k.call(CONS, k.call(S.not, k.call(S.equal, x, y)), k.call(outer, xs, ys)) },
    ]) },
  ])));
  // −1 for each vector in the blade, 1 when it has none.
  const flips = k.def("blade flips");
  k.define(flips, k.fn(["blade"], (bl) => k.fold(bl, [
    { variant: NIL, names: [], body: () => k.lit(1) },
    { variant: CONS, names: ["has", "rest"], results: [null, "the rest's flips"], body: ([h], [, r]) => k.if(h, k.call(B.neg, r!), r!) },
  ])));
  const bladeSign = k.def("blade sign");
  k.define(bladeSign, k.fn(["squares", "a", "b"], (sq, a, b) => k.match(sq, [
    { variant: NIL, names: [], body: () => k.lit(1) },
    { variant: CONS, names: ["square", "squares₂"], body: ([s0, sqs]) => k.match(a, [
      { variant: NIL, names: [], body: () => k.lit(1) },
      { variant: CONS, names: ["x", "xs"], body: ([x, xs]) => k.match(b, [
        { variant: NIL, names: [], body: () => k.lit(1) },
        // y moves past every vector of a after it; x and y together square.
        { variant: CONS, names: ["y", "ys"], body: ([y, ys]) => n.mul(n.mul(
          k.if(k.call(S.and, x, y), s0, k.lit(1)),
          k.if(y, k.call(flips, xs), k.lit(1))),
          k.call(bladeSign, sqs, xs, ys)) },
      ]) },
    ]) },
  ])));
  const zipped = k.def("zipped");
  k.define(zipped, k.fn(["first", "second"], (xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => k.call(CONS, k.call(PAIR_V, x, y), k.call(zipped, xr, yr)) },
    ]) },
  ])));
  // Pairs each blade with its basis element (once its own `blades with`,
  // which was zipped under another name: L223).
  const pairUp = zipped;
  // The basis element of a blade, or `none` (a zero) when no element has it.
  const elementOf = k.def("element of blade");
  k.define(elementOf, k.fn(["pairs", "blade", "none"], (ps, bl, no) => k.match(ps, [
    { variant: NIL, names: [], body: () => no },
    { variant: CONS, names: ["pair", "pairs₂"], body: ([pr, ps2]) => k.match(pr, [
      { variant: PAIR_V, names: ["b", "e"], body: ([b, e]) => k.if(k.call(S.equal, b, bl), e, k.call(elementOf, ps2, bl, no)) },
    ]) },
  ])));
  const cliffordTable = k.def("clifford table");
  // The basis comes from the record type alone (L264): unit parts of a 1
  // at that type, one record per part, so a program gives only the
  // signature and never writes the identity out.
  const basisOf = () => k.call(S.unitParts, k.lit(1));
  k.define(cliffordTable, k.fn(["squares"], (sq) => k.let("basis", basisOf(), (es) => k.let("pairs", k.call(pairUp, k.call(bladesOf, sq), es), (ps) =>
    k.fold(ps, [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["left", "rest"], results: [null, "the rest's lines"], body: ([l], [, r]) => k.match(l, [
        { variant: PAIR_V, names: ["a", "ea"], body: ([a, ea]) => k.fold(ps, [
          { variant: NIL, names: [], body: () => r! },
          { variant: CONS, names: ["right", "more"], results: [null, "more lines"], body: ([rt], [, m]) => k.match(rt, [
            { variant: PAIR_V, names: ["b", "eb"], body: ([b, eb]) => k.let("sign", k.call(bladeSign, sq, a, b), (sg) =>
              k.if(k.call(S.equal, sg, k.lit(0)), m!,
                k.call(CONS, k.call(TIMES_V, ea, eb, k.call(S.mapParts, k.fn(["part"], (x) => n.mul(sg, x)), k.call(elementOf, ps, k.call(outer, a, b), k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), ea)))), m!))) },
          ]) },
        ]) },
      ]) },
    ])))));

  // The reverse of x, x̃: each blade's vectors in the opposite order, which
  // is (−1)^(g(g−1)/2) for a blade of g vectors, the blade's square when
  // every vector squares to 1. A rotor R turns a vector v into R · v · R̃
  // (BACKLOG L43): in Cl(3, 0) the rotors are the even part 1, e₁₂, e₁₃,
  // e₂₃, which multiplies as the quaternions do (Hamilton, 1843; Clifford,
  // 1878; Hestenes, New Foundations for Classical Mechanics, 1986).
  // An algebra's parts, by name (std's Algebra, BACKLOG I79).
  type Parts = { squares: Id; basis: Id; blades: Id; table: Id };
  const parts = (al: Id, body: (p: Parts) => Id) => k.match(al, [{ variant: ALGEBRA_V, names: ["squares", "basis", "blades", "table"],
    body: ([squares, basis, blades, table]) => body({ squares, basis, blades, table }) }]);
  // The algebra of a signature, its table built once: what the clifford
  // functions below take (BACKLOG I79). Its basis is the record type's
  // (L264), so the signature is all a program gives.
  const cliffordAlgebra = k.def("clifford algebra");
  k.define(cliffordAlgebra, k.fn(["squares"], (sq) => k.let("basis", basisOf(), (es) => k.call(ALGEBRA_V, sq, es, k.call(pairUp, k.call(bladesOf, sq), es), k.call(cliffordTable, sq)))));
  const cliffordReverse = k.def("clifford reverse");
  k.define(cliffordReverse, k.fn(["algebra", "x"], (al, x) => parts(al, ({ squares: sq, blades }) => k.let("ones", k.fold(sq, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["square", "rest"], results: [null, "the rest's ones"], body: (_, [, r]) => k.call(CONS, k.lit(1), r!) },
  ]), (ones) => k.fold(blades, [
    { variant: NIL, names: [], body: () => k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x) },
    { variant: CONS, names: ["pair", "rest"], results: [null, "the rest reversed"], body: ([pr], [, r]) => k.match(pr, [
      { variant: PAIR_V, names: ["blade", "element"], body: ([b, e]) => k.let("weight", n.mul(k.call(bladeSign, ones, b, b), along(x, e)), (w) =>
        k.call(S.zipParts, B.add, k.call(S.mapParts, k.fn(["part"], (y) => n.mul(w, y)), e), r!)) },
    ]) },
  ])))));

  // Geometry from the tables (MATRICES.md layer 2, BACKLOG L44b): turning,
  // reflecting, projecting and moving are products in the algebra, so they
  // are written once for every signature. In Cl(3, 0) a rotor turns
  // vectors; in projective geometric algebra, [1, 1, 1, 0], a motor turns
  // and moves points. Versors and the sandwich are Hestenes's (1986); the
  // projective forms follow Gunn and De Keninck, "Geometric Algebra for
  // Computer Graphics" (SIGGRAPH 2019 course), and ganja.js.
  // w is worked out once, outside the function map parts runs (which must be pure).
  const scaledBy = (w: Id, x: Id) => ["ref", "lit"].includes(k.code.nodes[w]?.kind ?? "") ? k.call(S.mapParts, k.fn(["part"], (y) => n.mul(w, y)), x)
    : k.let("weight", w, (wv) => k.call(S.mapParts, k.fn(["part"], (y) => n.mul(wv, y)), x));
  const added = (a: Id, b: Id) => k.call(S.zipParts, B.add, a, b);
  // The basis's first element, the scalar 1 (x's zero when there is none).
  const scalarOne = (es: Id, x: Id) => k.match(es, [
    { variant: NIL, names: [], body: () => k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x) },
    { variant: CONS, names: ["one", "others"], body: ([one]) => one },
  ]);
  // x̂: each blade times −1 for each of its vectors, so odd grades flip.
  const cliffordInvolute = k.def("clifford involute");
  k.define(cliffordInvolute, k.fn(["algebra", "x"], (al, x) => parts(al, ({ blades }) => k.fold(blades, [
    { variant: NIL, names: [], body: () => k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x) },
    { variant: CONS, names: ["pair", "rest"], results: [null, "the rest involuted"], body: ([pr], [, r]) => k.match(pr, [
      { variant: PAIR_V, names: ["blade", "element"], body: ([b, e]) => added(scaledBy(n.mul(k.call(flips, b), along(x, e)), e), r!) },
    ]) },
  ]))));
  // A versor's inverse, ṽ / (v ṽ): a vector's, a rotor's or a blade's,
  // whose v ṽ is a number (Hestenes, 1986). When v ṽ isn't a number, or is
  // 0, there is no answer here (BACKLOG I108): 1 + e₁ has no inverse at
  // all, and 2 + e₁, which has one, isn't a versor. The general inverse
  // (Hitzer and Sangwine, 2017) would be another function.
  const sumOfSquares = (x: Id) => k.call(S.total, k.call(S.zipParts, B.mul, x, x));
  // reflect and project take a vector or a blade, whose v ṽ is a number,
  // so they divide by it without the check (a null one, v ṽ = 0, stops
  // the program: x / 0 has no answer). Not offered on its own.
  const bladeInverse = k.def("clifford blade inverse");
  k.define(bladeInverse, k.fn(["algebra", "v"], (al, v) => parts(al, ({ basis: es, table: t }) => k.let("ṽ", k.call(cliffordReverse, al, v), (rv) =>
    scaledBy(n.div(k.lit(1), along(k.call(tableProduct, t, v, rv), scalarOne(es, v))), rv)))));
  const cliffordInverse = k.def("clifford versor inverse");
  k.define(cliffordInverse, k.fn(["algebra", "v"], (al, v) => parts(al, ({ basis: es, table: t }) => k.let("ṽ", k.call(cliffordReverse, al, v), (rv) =>
    k.let("one", scalarOne(es, v), (one) => k.let("v ṽ", k.call(tableProduct, t, v, rv), (vv) => k.let("s", along(vv, one), (sc) =>
      k.let("the rest of v ṽ", k.call(S.zipParts, B.sub, vv, scaledBy(sc, one)), (rest) =>
      k.if(k.call(S.or, k.call(S.equal, sc, k.lit(0)), k.call(S.less, n.mul(k.lit(1e-18), n.mul(sc, sc)), sumOfSquares(rest))),
        k.call(S.fail),
        scaledBy(n.div(k.lit(1), sc), rv))))))))));
  const cliffordProduct = k.def("clifford product");
  k.define(cliffordProduct, k.fn(["algebra", "a", "b"], (al, a, b) => parts(al, ({ table: t }) => k.call(tableProduct, t, a, b))));
  const cliffordSandwich = k.def("clifford sandwich");
  k.define(cliffordSandwich, k.fn(["algebra", "r", "x"], (al, r, x) => parts(al, ({ table: t }) =>
    k.call(tableProduct, t, k.call(tableProduct, t, r, x), k.call(cliffordReverse, al, r)))));
  const cliffordReflect = k.def("clifford reflect");
  k.define(cliffordReflect, k.fn(["algebra", "n", "x"], (al, nv, x) => parts(al, ({ table: t }) =>
    k.call(tableProduct, t, k.call(tableProduct, t, k.call(cliffordInvolute, al, nv), x), k.call(bladeInverse, al, nv)))));
  // x's part in the blade b: ½(x − b̂ x b⁻¹), since b̂ x b⁻¹ keeps the
  // part outside b and flips the part in it.
  const cliffordProject = k.def("clifford project");
  k.define(cliffordProject, k.fn(["algebra", "b", "x"], (al, b, x) =>
    scaledBy(k.lit(0.5), k.call(S.zipParts, B.sub, x, k.call(cliffordReflect, al, b, x)))));
  // e^b for a bivector b whose square is a number s: cos √−s + sin √−s / √−s · b
  // when s < 0 (a rotor), 1 + b when s = 0 (a translator in projective
  // geometric algebra), cosh √s + sinh √s / √s · b when s > 0. The rotor
  // turning by θ in the plane B (B² = −1) is clifford exp(−θ/2 · B).
  // When b² isn't a number (an electromagnetic field with E·B ≠ 0 squares
  // to a number plus a pseudoscalar part; a screw motion in projective
  // geometric algebra), the series instead (BACKLOG I92): halved until
  // small, Horner's form of 1 + b + b²/2! + … to 16 terms, then squared
  // back up, e^b = (e^(b/2ᵏ))^(2ᵏ). That is scaling and squaring, as for
  // the matrix exponential (Moler and Van Loan, "Nineteen dubious ways to
  // compute the exponential of a matrix", 1978/2003).
  const cliffordSeries = k.def("clifford exp by series");
  k.define(cliffordSeries, k.fn(["table", "one", "b"], (t, one, b) =>
    k.let("halvings", k.let("size", k.call(B.sqrt, sumOfSquares(b)), (size) =>
      k.if(k.call(S.less, size, k.lit(0.25)), k.lit(0), n.add(k.call(S.floor, n.div(k.call(B.log, n.div(size, k.lit(0.25))), k.call(B.log, k.lit(2)))), k.lit(1)))), (h) =>
      k.let("small", scaledBy(n.div(k.lit(1), k.call(B.pow, k.lit(2), h)), b), (x) =>
        k.fold(k.call(S.range, h), [
          { variant: NIL, names: [], body: () => k.fold(k.list(...Array.from({ length: 16 }, (_, i) => k.lit(1 / (i + 1)))), [
            { variant: NIL, names: [], body: () => one },
            { variant: CONS, names: ["1/(i + 1)", "rest"], results: [null, "the rest's terms"], body: ([c], [, r]) =>
              added(one, scaledBy(c, k.call(tableProduct, t, x, r!))) },
          ]) },
          { variant: CONS, names: ["_", "rest"], results: [null, "half as far"], body: (_, [, r]) => k.call(tableProduct, t, r!, r!) },
        ])))));
  const cliffordExp = k.def("clifford exp");
  k.define(cliffordExp, k.fn(["algebra", "b"], (al, b) => parts(al, ({ basis: es, table: t }) => k.let("one", scalarOne(es, b), (one) =>
    k.let("b²", k.call(tableProduct, t, b, b), (bb) => k.let("s", along(bb, one), (s) =>
      k.let("the rest of b²", k.call(S.zipParts, B.sub, bb, scaledBy(s, one)), (rest) =>
      k.if(k.call(S.less, k.lit(1e-18), n.sub(sumOfSquares(rest), k.call(B.mul, k.lit(1e-18), n.mul(s, s)))),
        k.call(cliffordSeries, t, one, b),
      k.if(k.call(S.equal, s, k.lit(0)), added(one, b),
        k.if(k.call(S.less, s, k.lit(0)),
          k.let("a", k.call(B.sqrt, k.call(B.neg, s)), (a) => added(scaledBy(k.call(B.cos, a), one), scaledBy(n.div(k.call(B.sin, a), a), b))),
          k.let("a", k.call(B.sqrt, s), (a) => k.let("eᵃ", k.call(B.exp, a), (ea) => k.let("e⁻ᵃ", n.div(k.lit(1), ea), (eb) =>
            added(scaledBy(n.mul(k.lit(0.5), n.add(ea, eb)), one), scaledBy(n.div(n.mul(k.lit(0.5), n.sub(ea, eb)), a), b)))))))))))))));

  // The other products, grades and duals (BACKLOG I89), as in Dorst,
  // Fontijne and Mann (2007) and Gunn and De Keninck (2019). The outer and
  // inner products are the geometric product's table with some lines left
  // out: e_A ∧ e_B is e_A e_B when A and B share no vector, else 0; the
  // left contraction e_A ⌋ e_B is e_A e_B when A is inside B, else 0. So
  // each is a table for `table product`, built as clifford table is.
  // Two blades, position by position: does any position hold `x` in a and
  // `y` in b?
  const anyPair = (name: string, x: boolean, y: boolean) => {
    const d = k.def(name);
    k.define(d, k.fn(["a", "b"], (a, b) => k.match(a, [
      { variant: NIL, names: [], body: () => FALSE },
      { variant: CONS, names: ["p", "ps"], body: ([p, ps]) => k.match(b, [
        { variant: NIL, names: [], body: () => FALSE },
        { variant: CONS, names: ["q", "qs"], body: ([q, qs]) => k.if(k.call(S.and, x ? p : k.call(S.not, p), y ? q : k.call(S.not, q)), TRUE, k.call(d, ps, qs)) },
      ]) },
    ])));
    return d;
  };
  const share = anyPair("blades share", true, true);
  const sticksOut = anyPair("blade sticks out", true, false);
  // clifford table, keeping only the lines whose blades `wanted` says yes to.
  const tableWhere = k.def("clifford table where");
  k.define(tableWhere, k.fn(["squares", "basis", "wanted"], (sq, es, wanted) => k.let("pairs", k.call(pairUp, k.call(bladesOf, sq), es), (ps) =>
    k.fold(ps, [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["left", "rest"], results: [null, "the rest's lines"], body: ([l], [, r]) => k.match(l, [
        { variant: PAIR_V, names: ["a", "ea"], body: ([a, ea]) => k.fold(ps, [
          { variant: NIL, names: [], body: () => r! },
          { variant: CONS, names: ["right", "more"], results: [null, "more lines"], body: ([rt], [, m]) => k.match(rt, [
            { variant: PAIR_V, names: ["b", "eb"], body: ([b, eb]) => k.let("sign", k.call(bladeSign, sq, a, b), (sg) =>
              k.if(k.call(S.or, k.call(S.equal, sg, k.lit(0)), k.call(S.not, k.call(wanted, a, b))), m!,
                k.call(CONS, k.call(TIMES_V, ea, eb, k.call(S.mapParts, k.fn(["part"], (x) => n.mul(sg, x)), k.call(elementOf, ps, k.call(outer, a, b), k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), ea)))), m!))) },
          ]) },
        ]) },
      ]) },
    ]))));
  const cliffordOuter = k.def("clifford outer");
  k.define(cliffordOuter, k.fn(["algebra", "a", "b"], (al, a, b) => parts(al, ({ squares: sq, basis: es }) =>
    k.call(tableProduct, k.call(tableWhere, sq, es, k.fn(["p", "q"], (p, q) => k.call(S.not, k.call(share, p, q)))), a, b))));
  const cliffordInner = k.def("clifford inner");
  k.define(cliffordInner, k.fn(["algebra", "a", "b"], (al, a, b) => parts(al, ({ squares: sq, basis: es }) =>
    k.call(tableProduct, k.call(tableWhere, sq, es, k.fn(["p", "q"], (p, q) => k.call(S.not, k.call(sticksOut, p, q)))), a, b))));

  // How many vectors a blade has: its grade.
  const gradeOf = k.def("blade grade");
  k.define(gradeOf, k.fn(["blade"], (bl) => k.fold(bl, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["has", "rest"], results: [null, "the rest's grade"], body: ([h], [, r]) => k.if(h, n.add(r!, k.lit(1)), r!) },
  ])));
  // x's parts on the blades the function `weigh` gives each blade's
  // weight for, summed: grade selection, dual and undual are each one.
  const reweigh = (ps: Id, x: Id, weigh: (blade: Id, element: Id, ps: Id) => Id) => k.fold(ps, [
    { variant: NIL, names: [], body: () => k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x) },
    { variant: CONS, names: ["pair", "rest"], results: [null, "the rest's sum"], body: ([pr], [, r]) => k.match(pr, [
      { variant: PAIR_V, names: ["blade", "element"], body: ([b, e]) => added(weigh(b, e, ps), r!) },
    ]) },
  ]);
  const cliffordGrade = k.def("clifford grade");
  k.define(cliffordGrade, k.fn(["algebra", "grade", "x"], (al, g, x) => parts(al, ({ blades }) => reweigh(blades, x, (b, e) =>
    k.if(k.call(S.equal, k.call(gradeOf, b), k.call(INT_OPS.toNumber, g)), scaledBy(along(x, e), e), k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x))))));
  // The dual by complement, which works in degenerate algebras too
  // (projective geometric algebra, where the pseudoscalar squares to 0):
  // e_A goes to ± e_Ā, Ā the vectors A doesn't have, signed so that
  // e_A ∧ dual(e_A) is the pseudoscalar. undual undoes it, and the
  // regressive product (the join of points, the meet of planes) is
  // undual(dual(a) ∧ dual(b)).
  const complement = (bl: Id) => k.call(map, bl, k.fn(["has"], (h) => k.call(S.not, h)));
  const cliffordDual = k.def("clifford dual");
  k.define(cliffordDual, k.fn(["algebra", "x"], (al, x) => parts(al, ({ squares: sq, blades }) => reweigh(blades, x, (b, e, ps) => k.let("other", complement(b), (c) =>
    scaledBy(n.mul(k.call(bladeSign, sq, b, c), along(x, e)), k.call(elementOf, ps, c, k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x))))))));
  const cliffordUndual = k.def("clifford undual");
  k.define(cliffordUndual, k.fn(["algebra", "x"], (al, x) => parts(al, ({ squares: sq, blades }) => reweigh(blades, x, (c, e, ps) => k.let("other", complement(c), (b) =>
    scaledBy(n.mul(k.call(bladeSign, sq, b, c), along(x, e)), k.call(elementOf, ps, b, k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x))))))));
  const cliffordRegressive = k.def("clifford regressive");
  k.define(cliffordRegressive, k.fn(["algebra", "a", "b"], (al, a, b) =>
    k.call(cliffordUndual, al, k.call(cliffordOuter, al, k.call(cliffordDual, al, a), k.call(cliffordDual, al, b)))));

  // Parts by blade (BACKLOG I81): a blade is named by its vectors,
  // numbered from 1 in the order of the algebra's squares, so in Cl(3, 0)
  // [1, 2] is e₁₂ and in projective geometric algebra ([1, 1, 1, 0])
  // [1, 2, 3] is e₁₂₃ and 4 is e₀. Naming them in another order flips the
  // sign once per swap: [2, 1] is e₂₁ = −e₁₂. Bounce wrote solid(0, 0, 0,
  // 2, 0, 1, 0, 0) for 2e₁₂ + e₁₃, and Spacetime named all 16 parts to
  // read one. A vector named twice, or past the last, is no blade: its
  // part reads 0 and writing it changes nothing.
  // How many swaps put the vectors in order: −1 for an odd count, else 1.
  const orderSign = k.def("vectors order sign");
  k.define(orderSign, k.fn(["vectors"], (vs) => k.fold(vs, [
    { variant: NIL, names: [], body: () => k.lit(1) },
    { variant: CONS, names: ["v", "later"], results: [null, "the later ones' sign"], body: ([v, later], [, r]) => k.fold(later, [
      { variant: NIL, names: [], body: () => r! },
      { variant: CONS, names: ["w", "more"], results: [null, "with more"], body: ([w], [, m]) => k.if(k.call(INT_OPS.less, w, v), k.call(B.neg, m!), m!) },
    ]) },
  ])));
  // The blade with those vectors, as clifford algebra lists them: for each
  // position 1 … n, whether it is among them.
  const namedBlade = (sq: Id, vs: Id) => k.call(map, k.call(S.range, k.call(INT_OPS.toNumber, k.call(length, sq))), k.fn(["position"], (i) =>
    k.fold(vs, [
      { variant: NIL, names: [], body: () => FALSE },
      { variant: CONS, names: ["v", "others"], results: [null, "among the others"], body: ([v], [, r]) => k.call(S.or, k.call(S.equal, k.call(INT_OPS.toNumber, v), n.add(i, k.lit(1))), r!) },
    ])));
  // The sign is 0 for no blade: a blade with fewer vectors than were named.
  const byBlade = (al: Id, x: Id, vs: Id, body: (sign: Id, element: Id) => Id) => parts(al, ({ squares: sq, blades }) =>
    k.let("blade", namedBlade(sq, vs), (bl) =>
      k.let("element", k.call(elementOf, blades, bl, k.call(S.mapParts, k.fn(["part"], () => k.lit(0)), x)), (e) =>
        k.let("sign", k.if(k.call(S.equal, k.call(gradeOf, bl), k.call(INT_OPS.toNumber, k.call(length, vs))), k.call(orderSign, vs), k.lit(0)), (sg) => body(sg, e)))));
  const cliffordPart = k.def("clifford part");
  k.define(cliffordPart, k.fn(["algebra", "x", "vectors"], (al, x, vs) => byBlade(al, x, vs, (sg, e) => n.mul(sg, along(x, e)))));
  const cliffordWithPart = k.def("clifford with part");
  k.define(cliffordWithPart, k.fn(["algebra", "x", "vectors", "value"], (al, x, vs, v) => byBlade(al, x, vs, (sg, e) =>
    k.if(k.call(S.equal, sg, k.lit(0)), x, added(x, scaledBy(n.sub(n.mul(sg, v), along(x, e)), e))))));

  // Small matrices (BACKLOG L44): the multiplication table of n × n
  // matrices from their matrix units, given as rows of basis elements.
  // E_ij · E_jl = E_il, and any other product of two units is 0, so the
  // lines are, for each row i, each E_ij beside row j, and each E_jl of
  // row j beside E_il of row i. The matrix units are the textbook
  // basis of a matrix algebra (as in Cayley, 1858).
  const matrixTable = k.def("matrix table");
  k.define(matrixTable, k.fn(["rows"], (rows) => k.fold(rows, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["row", "rest"], results: [null, "the rest's lines"], body: ([row], [, rest]) => k.call(append, k.fold(k.call(pairUp, row, rows), [
      { variant: NIL, names: [], body: () => NIL },
      { variant: CONS, names: ["unit", "units"], results: [null, "more lines"], body: ([u], [, more]) => k.match(u, [
        { variant: PAIR_V, names: ["eij", "row j"], body: ([eij, rowJ]) => k.call(append, k.fold(k.call(pairUp, rowJ, row), [
          { variant: NIL, names: [], body: () => NIL },
          { variant: CONS, names: ["pair", "pairs"], results: [null, "the row's lines"], body: ([pr], [, lines]) => k.match(pr, [
            { variant: PAIR_V, names: ["ejl", "eil"], body: ([ejl, eil]) => k.call(CONS, k.call(TIMES_V, eij, ejl, eil), lines!) },
          ]) },
        ]), more!) },
      ]) },
    ]), rest!) },
  ])));

  // Each number type's + − · −x and < (INTERFACES.md step 4): the one +
  // at a type is its Arithmetic's, found by the type. Not offered: + is.
  // Words (BACKLOG L193, std.ts's Word8 to Word64): an Int from 0 to
  // 2ⁿ − 1 in `bits`. + − · and −x keep the low n bits of the Int's own
  // (two's complement, so −1 at Word8 is 255); < compares the bits, so it is
  // unsigned; and, or, xor are the Int's, and a shift up drops what passes
  // the top. As in C's unsigned types, Java's int and Rust's wrapping_add.
  const intShiftUp = k.def("shifted up int");
  k.define(intShiftUp, k.fn(["x", "n"], (x, by) => k.call(INT_OPS.shiftDown, x, k.call(INT_OPS.neg, by))));
  const wordDefs = WORD_SIZES.map((w) => {
    const V = WORD_V[w], top = () => k.int((1n << BigInt(w)) - 1n);
    const wrap = (x: Id) => k.call(V, k.call(INT_OPS.bitAnd, x, top()));
    const bitsOf = (v: Id, f: (b: Id) => Id, name = "bits") => k.match(v, [{ variant: V, names: [name], body: ([b]) => f(b) }]);
    const two = (name: string, f: (a: Id, b: Id) => Id) => { const d = k.def(name); k.define(d, k.fn(["x", "y"], (x, y) => bitsOf(x, (a) => bitsOf(y, (b) => f(a, b), "bits₂")))); return d; };
    const shift = (name: string, f: (a: Id, n: Id) => Id) => { const d = k.def(name); k.define(d, k.fn(["x", "n"], (x, by) => bitsOf(x, (a) => f(a, by)))); return d; };
    const as = k.def(`as word${w}`);
    k.define(as, k.fn(["whole"], (x) => wrap(x)));
    const add = two(`add word${w}`, (a, b) => wrap(k.call(INT_OPS.add, a, b)));
    const sub = two(`subtract word${w}`, (a, b) => wrap(k.call(INT_OPS.sub, a, b)));
    const mul = two(`multiply word${w}`, (a, b) => wrap(k.call(INT_OPS.mul, a, b)));
    const neg = k.def(`negate word${w}`);
    k.define(neg, k.fn(["x"], (x) => bitsOf(x, (a) => wrap(k.call(INT_OPS.neg, a)))));
    const less = two(`word${w} less than`, (a, b) => k.call(INT_OPS.less, a, b));
    const and = two(`word${w} bits and`, (a, b) => k.call(V, k.call(INT_OPS.bitAnd, a, b)));
    const or = two(`word${w} bits or`, (a, b) => k.call(V, k.call(INT_OPS.bitOr, a, b)));
    const xor = two(`word${w} bits xor`, (a, b) => k.call(V, k.call(INT_OPS.bitXor, a, b)));
    const up = shift(`word${w} shifted up`, (a, by) => wrap(k.call(INT_OPS.shiftDown, a, k.call(INT_OPS.neg, by))));
    const down = shift(`word${w} shifted down`, (a, by) => wrap(k.call(INT_OPS.shiftDown, a, by)));
    const show = k.def(`show word${w}`);
    k.define(show, k.fn(["x"], (x) => bitsOf(x, (a) => k.call(INT_OPS.show, a))));
    return { w, as, add, sub, mul, neg, less, and, or, xor, up, down, show };
  });
  const wordHelpers = wordDefs.flatMap((d) => [d.add, d.sub, d.mul, d.neg, d.less, d.and, d.or, d.xor, d.up, d.down, d.show]);
  const wordMakers = wordDefs.map((d) => d.as);
  const impl = (name: string, v: Id, ops: Id[]) => { const d = k.def(name); k.define(d, k.call(v, ...ops.map((o) => k.x(o)))); return d; };
  const arithmetics = [
    impl("arithmetic at float64", ARITHMETIC_V, [B.add, B.sub, B.mul, B.neg]),
    impl("arithmetic at int", ARITHMETIC_V, [INT_OPS.add, INT_OPS.sub, INT_OPS.mul, INT_OPS.neg]),
    impl("arithmetic at algebraic", ARITHMETIC_V, [ALGEBRAIC_OPS.add, ALGEBRAIC_OPS.sub, ALGEBRAIC_OPS.mul, ALGEBRAIC_OPS.neg]),
    impl("ordered at float64", ORDERED_V, [S.less]),
    impl("ordered at int", ORDERED_V, [INT_OPS.less]),
    impl("ordered at algebraic", ORDERED_V, [ALGEBRAIC_OPS.less]),
    // A number written at Rational, Algebraic or Fixed (L204d): its digits
    // as top/bottom, kept exactly; at Fixed rounded once to the nearest
    // step of 2⁻³², halves up, so 0.1 is the same steps on every target.
    impl("literal at algebraic", LITERAL_V, [ALGEBRAIC_OPS.fraction]),
    ...wordDefs.flatMap((d) => [impl(`arithmetic at word${d.w}`, ARITHMETIC_V, [d.add, d.sub, d.mul, d.neg]), impl(`ordered at word${d.w}`, ORDERED_V, [d.less])]),
    // Text's < is `comes before`, alphabetical (L152): at most, smaller,
    // larger and the rest take Text, and no + − · does.
    impl("ordered at text", ORDERED_V, [TEXT_OPS.less]),
    // Real (L88e1): + − · make the Real they are; a number written there is
    // its fraction, as at Algebraic.
    impl("arithmetic at real", ARITHMETIC_V, [REAL_OPS.add, REAL_OPS.sub, REAL_OPS.mul, REAL_OPS.neg]),
    impl("literal at real", LITERAL_V, [REAL_OPS.fraction]),
    // Its < narrows until the two come apart (L88), so it may not finish.
    impl("ordered at real", ORDERED_V, [REAL_OPS.lessForever]),
  ];
  // The one ÷ (L155): each number type's own divide, found by its type.
  // Int has none. Not offered: divide is.
  const divisions = [
    impl("division at float64", DIVISION_V, [B.div]),
    impl("division at algebraic", DIVISION_V, [ALGEBRAIC_OPS.divide]),
  ];

  // How each number type shows (L205): `show any` asks the type's Shown.
  // Extended shows as the number it stands for, or −∞ and +∞ (L125d,
  // C139), through its own Shown, so no target shows it by name.
  const showExt = extDef("show extended", ["x"], (x) => ext(x, () => k.lit("−∞"), (y) => k.call(SHOW_ANY, y), () => k.lit("+∞")));
  const showns = [
    impl("shown at extended", SHOWN_V, [showExt]),
    ...wordDefs.map((d) => impl(`shown at word${d.w}`, SHOWN_V, [d.show])),
  ];
  // and, or, xor and shifts (L193): Int's own and each word's.
  const bitses = [
    impl("bits at int", BITS_V, [INT_OPS.bitAnd, INT_OPS.bitOr, INT_OPS.bitXor, intShiftUp, INT_OPS.shiftDown]),
    ...wordDefs.map((d) => impl(`bits at word${d.w}`, BITS_V, [d.and, d.or, d.xor, d.up, d.down])),
  ];

  // Sorting by the order on plain data (`compare`, L66): a merge sort
  // written bottom-up, so every step is a fold or a recursion the
  // termination check accepts (merge shrinks one list or the other; add
  // run walks the slots), and the type has no Diverge. Each slot holds a
  // sorted run of 2^i items or none, as a binary counter: von Neumann's
  // merge sort (1945), counted as Okasaki's bottom-up mergesort does.
  const mergeSorted = k.def("merge sorted");
  k.define(mergeSorted, k.fn(["xs", "ys"], (xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => ys },
    { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
      { variant: NIL, names: [], body: () => xs },
      { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => k.match(k.call(COMPARE, y, x), [
        { variant: ORDER_V.before, names: [], body: () => k.call(CONS, y, k.call(mergeSorted, xs, yr)) },
      ], k.call(CONS, x, k.call(mergeSorted, xr, ys))) },
    ]) },
  ])));
  const addRun = k.def("add run");
  k.define(addRun, k.fn(["run", "slots"], (run, slots) => k.match(slots, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.call(SOME, run), k.x(NIL)) },
    { variant: CONS, names: ["slot", "higher"], body: ([slot, higher]) => k.match(slot, [
      { variant: NONE, names: [], body: () => k.call(CONS, k.call(SOME, run), higher) },
      { variant: SOME, names: ["held"], body: ([held]) => k.call(CONS, k.x(NONE), k.call(addRun, k.call(mergeSorted, held, run), higher)) },
    ]) },
  ])));
  const sort = k.def("sort");
  k.define(sort, k.fn(["list"], (xs) => k.fold(
    k.fold(xs, [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["item", "rest"], results: [null, "slots"], body: ([item], [, slots]) => k.call(addRun, k.call(CONS, item, k.x(NIL)), slots!) },
    ]), [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["slot", "higher"], results: [null, "merged"], body: ([slot], [, merged]) => k.match(slot, [
        { variant: NONE, names: [], body: () => merged! },
        { variant: SOME, names: ["run"], body: ([run]) => k.call(mergeSorted, run, merged!) },
      ]) },
    ])));

  // Sorting by a key (L104, routes' LG3): the same bottom-up merge sort,
  // comparing key(item)s, so a program sorts records by one field without
  // a type whose fields put that one first. Stable: items with the same
  // key keep the list's order. The fold adds the items from the end, so
  // each new run holds earlier items than the one it meets and goes first
  // on a tie. Python's sorted(key=…) and Haskell's sortOn are the same.
  const mergeByKey = k.def("merge by key");
  k.define(mergeByKey, k.fn(["key", "xs", "ys"], (key, xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => ys },
    { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
      { variant: NIL, names: [], body: () => xs },
      { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => k.match(k.call(COMPARE, k.call(key, y), k.call(key, x)), [
        { variant: ORDER_V.before, names: [], body: () => k.call(CONS, y, k.call(mergeByKey, key, xs, yr)) },
      ], k.call(CONS, x, k.call(mergeByKey, key, xr, ys))) },
    ]) },
  ])));
  const addRunByKey = k.def("add run by key");
  k.define(addRunByKey, k.fn(["key", "run", "slots"], (key, run, slots) => k.match(slots, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.call(SOME, run), k.x(NIL)) },
    { variant: CONS, names: ["slot", "higher"], body: ([slot, higher]) => k.match(slot, [
      { variant: NONE, names: [], body: () => k.call(CONS, k.call(SOME, run), higher) },
      { variant: SOME, names: ["held"], body: ([held]) => k.call(CONS, k.x(NONE), k.call(addRunByKey, key, k.call(mergeByKey, key, run, held), higher)) },
    ]) },
  ])));
  // A list's items by position (BACKLOG I83): three examples each wrote
  // their own. Positions count from 0 and are Ints, as `length` is (L140);
  // a position outside the list gives `otherwise` (item at) or the list as
  // it was (replace at), so neither has Choice. Each walks to the
  // position, n steps.
  const lt = (a: Id, b: Id) => k.call(INT_OPS.less, a, b);
  const less1 = (i: Id) => k.call(INT_OPS.sub, i, k.int(1));
  // The walk of position where: the position of the first item that
  // passes, the list's first item being at `from`.
  const positionFrom = k.def("position from");
  k.define(positionFrom, k.fn(["list", "test", "from"], (xs, test, from) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.x(NONE) },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(k.call(test, x), k.call(SOME, from), k.call(positionFrom, rest, test, k.call(INT_OPS.add, from, k.int(1)))) },
  ])));
  const itemAt = k.def("item at");
  k.define(itemAt, k.fn(["list", "position", "otherwise"], (xs, i, o) => k.match(xs, [
    { variant: NIL, names: [], body: () => o },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(lt(i, k.int(0)), o,
      k.if(lt(i, k.int(1)), x, k.call(itemAt, rest, less1(i), o))) },
  ])));
  const replaceAt = k.def("replace at");
  k.define(replaceAt, k.fn(["list", "position", "by"], (xs, i, by) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(lt(i, k.int(0)), xs,
      k.if(lt(i, k.int(1)), k.call(CONS, by, rest), k.call(CONS, x, k.call(replaceAt, rest, less1(i), by)))) },
  ])));
  // The first n items, and the rest after them (BACKLOG L135, GAPS round 6
  // NG3: notebook wrote take for its best five). Counted in Ints, as
  // `length` is (L140); fewer than n items give them all (take) or none
  // (drop).
  const take = k.def("take");
  k.define(take, k.fn(["list", "count"], (xs, c) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(lt(c, k.int(1)), NIL, k.call(CONS, x, k.call(take, rest, less1(c)))) },
  ])));
  const drop = k.def("drop");
  k.define(drop, k.fn(["list", "count"], (xs, c) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["item", "rest"], body: ([, rest]) => k.if(lt(c, k.int(1)), xs, k.call(drop, rest, less1(c))) },
  ])));
  // The position of the first item that passes a test, counting from 0, as
  // some(position); none when no item does (L160). Not a Choice, so the
  // test runs as the function it is.
  const positionWhere = k.def("position where");
  k.define(positionWhere, k.fn(["list", "test"], (xs, test) => k.call(positionFrom, xs, test, k.int(0))));
  // A path to the list item that passes a test, so one item of a cell's
  // list can be written by its key (BACKLOG L160, GAPS round 8 B2 and BL5:
  // board rewrote its whole state to change one card's time). The list is
  // read now and the item found by position: `write at(board, then
  // path(item where(board, cards, (c) ↦ c.id = id), time), t)` wakes only
  // that card's readers. Prior art: Solid stores' path filters
  // (`setState("todos", t => t.id === id, "done", true)`). When no item
  // passes, the path is to no item, as `item path` past the end is: read
  // at has no answer there and an edit changes nothing.
  const itemWhere = k.def("item where");
  k.define(itemWhere, k.fn(["cell", "path", "test"], (c, p, test) =>
    k.call(CELL_OPS.itemPath, p, k.match(k.call(positionWhere, k.call(S.first, k.thunk(() => k.call(CELL_OPS.readAt, c, p)), k.thunk(() => k.x(NIL))), test), [
      { variant: SOME, names: ["position"], body: ([i]) => i },
      { variant: NONE, names: [], body: () => k.int(-1) },
    ]))));
  // A cell changed by a function of what it holds (L170, REVIEW-2026-11-02d
  // §4): board wrote write(stc, undone(read(stc))) six times. change(cell,
  // f) is that as one call, as React's setState(f) and Solid's setter
  // given a function are.
  const change = k.def("change");
  k.define(change, k.fn(["cell", "f"], (c, f) => k.call(CELL_OPS.write, c, k.call(f, k.call(CELL_OPS.read, c)))));
  // An item drawn at random (L171, REVIEW-2026-11-02d §4): board picked a
  // card with a Float64 position it counted down itself. Each item is as
  // likely, and an empty list has no answer (Python's random.choice, which
  // raises there instead).
  const randomItem = k.def("random item");
  k.define(randomItem, k.fn(["list"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["first", "rest"], body: ([x]) => k.call(itemAt, xs,
      k.call(INT_OPS.wholePart, n.mul(k.call(RANDOM_OP), k.call(INT_OPS.toNumber, k.call(length, xs)))), x) },
  ])));
  // Lists side by side, numbered, made of copies, and tested whole (L164,
  // GAPS round 9 MG3: machine wrote zipped, numbered, zeros and all
  // digits). zipped stops at the shorter list, as Haskell's zip and
  // Python's zip do; numbered counts from 0, as positions do (L140); all
  // pass and any pass stop at the first item that decides (Haskell's all
  // and any; `all` and `any of` were taken).
  const numberedFrom = k.def("numbered from");
  k.define(numberedFrom, k.fn(["list", "from"], (xs, from) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.call(CONS, k.call(PAIR_V, from, x), k.call(numberedFrom, rest, k.call(INT_OPS.add, from, k.int(1)))) },
  ])));
  const numbered = k.def("numbered");
  k.define(numbered, k.fn(["list"], (xs) => k.call(numberedFrom, xs, k.int(0))));
  // Each item's neighbours (L280g, NEARBY-2026-11-22.md): the positions of
  // the other items whose places are within reach of its own, smallest
  // first, every pair compared. Squared, so a grid or a tree compares just
  // what this does. Places are any record of Float64s (a point in 2D, 3D).
  const neighbours = k.def("neighbours");
  const second = (pair: Id, body: (i: Id, x: Id) => Id) => k.match(pair, [{ variant: PAIR_V, names: ["position", "place"], body: ([i, x]) => body(i, x) }]);
  // Every pair compared, given the places numbered: the definition's own,
  // and the grid's for what it can't take (`neighbours on a grid`, C292).
  const everyPair = (ps: Id, r: Id) =>
    k.let("reach squared", k.call(B.mul, r, r), (r2) =>
      k.call(map, ps, k.fn(["here"], (here) => second(here, (i, a) =>
        k.call(map, k.call(keep, ps, k.fn(["there"], (there) => second(there, (j, b) =>
          k.and(k.call(S.not, k.equal(i, j)), k.let("apart", k.call(S.zipParts, B.sub, a, b), (d) =>
            k.call(S.not, k.call(S.less, r2, k.call(S.total, k.call(S.zipParts, B.mul, d, d))))))))),
        k.fn(["neighbour"], (n) => second(n, (j) => j)))))));
  k.define(neighbours, k.fn(["items", "place", "reach"], (xs, place, r) =>
    k.let("placed", k.call(numbered, k.call(map, xs, place)), (ps) => everyPair(ps, r))));
  // The items that reach a place (G15b, LIGHTS.md): those whose place is
  // within their own reach of here, in the list's order. Squared, as
  // neighbours compares, so a grid built over the places finds the same
  // items. A light's place and reach are its own fields, read by the two
  // functions given; nothing here says light.
  // Whether an item reaches here: its place within its own reach of it.
  // A helper of within reach, which a fold over its items is made a fold
  // over the list with (compiler/src/fuse-steps.ts). Not offered.
  const reaches = k.def("reaches");
  k.define(reaches, k.fn(["item", "place", "reach", "here"], (x, place, reach, here) =>
    k.let("apart", k.call(S.zipParts, B.sub, k.call(place, x), here), (d) =>
      k.let("reach", k.call(reach, x), (r) =>
        k.call(S.not, k.call(S.less, k.call(B.mul, r, r), k.call(S.total, k.call(S.zipParts, B.mul, d, d))))))));
  const withinReach = k.def("within reach");
  k.define(withinReach, k.fn(["items", "place", "reach", "here"], (xs, place, reach, here) => k.match(xs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) =>
      k.if(k.call(reaches, x, place, reach, here), k.call(CONS, x, k.call(withinReach, rest, place, reach, here)), k.call(withinReach, rest, place, reach, here)) },
  ])));
  const copies = k.def("copies");
  // Made onto the empty list a copy at a time, one list built (C270: a
  // looper's tapes are copies of 0 minutes long; mapped over a range, the
  // range and the mapped list were made too).
  const copiesOnto = k.def("copies onto");
  k.define(copiesOnto, k.fn(["count", "item", "onto"], (c, x, acc) => k.if(k.call(INT_OPS.less, k.int(0), c),
    k.call(copiesOnto, k.call(INT_OPS.sub, c, k.int(1)), x, k.call(CONS, x, acc)), acc)));
  k.define(copies, k.fn(["count", "item"], (c, x) => k.call(copiesOnto, c, x, NIL)));
  const allPass = k.def("all pass");
  k.define(allPass, k.fn(["list", "test"], (xs, test) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.true },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(k.call(test, x), k.call(allPass, rest, test), k.false) },
  ])));
  const anyPass = k.def("any pass");
  k.define(anyPass, k.fn(["list", "test"], (xs, test) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.false },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(k.call(test, x), k.true, k.call(anyPass, rest, test)) },
  ])));
  // Searching a list, its largest and smallest item, and an item put in
  // at a position (L161, GAPS round 8 BL2 to BL4: board wrote card of,
  // position of, tag in, largest id and inserted for itself). Its whole
  // number from text and Float64 to Int were already std's `read whole
  // number` and `whole part`.
  const firstWhere = k.def("first where");
  k.define(firstWhere, k.fn(["list", "test"], (xs, test) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.x(NONE) },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.if(k.call(test, x), k.call(SOME, x), k.call(firstWhere, rest, test)) },
  ])));
  const positionOf = k.def("position of");
  k.define(positionOf, k.fn(["list", "item"], (xs, y) => k.call(positionFrom, xs, k.fn(["x"], (x) => k.call(S.equal, x, y)), k.int(0))));
  const contains = k.def("contains");
  k.define(contains, k.fn(["list", "item"], (xs, y) => k.call(anyPass, xs, k.fn(["x"], (x) => k.call(S.equal, x, y)))));
  // The largest and smallest by the one generic <, none for an empty list.
  const extremeOf = (name: string, keep: (a: Id, b: Id) => Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["list"], (xs) => k.match(xs, [
      { variant: NIL, names: [], body: () => k.x(NONE) },
      { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.call(SOME, k.fold(rest, [
        { variant: NIL, names: [], body: () => x },
        { variant: CONS, names: ["next", "rest"], results: [null, "best of the rest"], body: ([y], [, r]) => keep(r!, y) },
      ])) },
    ])));
    return d;
  };
  const largestOf = extremeOf("largest of", (a, b) => k.if(k.call(ARITH.less, a, b), b, a));
  const smallestOf = extremeOf("smallest of", (a, b) => k.if(k.call(ARITH.less, b, a), b, a));
  const insertedAt = k.def("inserted at");
  k.define(insertedAt, k.fn(["list", "position", "item"], (xs, i, y) => k.call(append, k.call(take, xs, i), k.call(CONS, y, k.call(drop, xs, i)))));
  // A choice by value (L164b, GAPS round 9 MG3): machine's `instruction
  // of` was a 21-way if chain over the instruction's name. case of(key,
  // cases, otherwise) runs the first case whose key equals key, or
  // otherwise when none does: Lisp's `case` and C's `switch`, written as a
  // list of (key, what to do) pairs, so any plain data is a key.
  const caseOf = k.def("case of");
  k.define(caseOf, k.fn(["key", "cases", "otherwise"], (key, cs, o) => k.match(cs, [
    { variant: NIL, names: [], body: () => k.call(o) },
    { variant: CONS, names: ["case", "rest"], body: ([c, rest]) => k.match(c, [
      { variant: PAIR_V, names: ["when", "then"], body: ([w, then]) => k.if(k.call(S.equal, w, key), k.call(then), k.call(caseOf, key, rest, o)) },
    ]) },
  ])));
  // A Float64 shown to a fixed number of decimals (BACKLOG I93): the
  // Spacetime demo wrote its own `rounded`. Rounds half away from 0 at
  // the last place, by the number the Float64 exactly is, and keeps
  // trailing zeros, as JavaScript's toFixed does, and never shows -0.
  // Worked out in Ints (I2076): a scale that is a Float64 rounds the
  // product, which gave 1e21 as 999999999999999900000.00 and 0.1 to 30
  // places with 13 digits that aren't its own. What is after the point is
  // steps of 2^-64, or of 2^-1074 where those don't hold it (every Float64
  // is whole in them). Places below 0 round to tens, hundreds and so on.
  const showDecimals = k.def("show decimals");
  const iPow = (base: number, e: Id) => k.call(S.first, k.thunk(() => k.call(INT_OPS.power, k.int(base), e)), k.thunk(() => k.int(1)));
  const ofFloat = (x: Id) => k.call(S.first, k.thunk(() => k.call(INT_OPS.wholePart, x)), k.thunk(() => k.int(0)));
  const pow2 = (e: number) => k.call(B.pow, k.lit(2), k.lit(e));
  const iPlus = (a: Id, b: Id) => k.call(INT_OPS.add, a, b), iTimes = (a: Id, b: Id) => k.call(INT_OPS.mul, a, b);
  const decimalSteps = k.def("decimal steps");
  // |x| in steps of one over the scale, a half going up.
  k.define(decimalSteps, k.fn(["size", "scale"], (size, scale) => k.let("after the point", n.sub(size, k.call(S.floor, size)), (f) => k.let("in steps", n.mul(f, pow2(64)), (near) =>
    iPlus(iTimes(ofFloat(size), scale), k.if(k.call(S.equal, near, k.call(S.floor, near)),
      k.call(INT_OPS.shiftDown, iPlus(iTimes(ofFloat(near), scale), iPow(2, k.int(63))), k.int(64)),
      k.call(INT_OPS.shiftDown, iPlus(iTimes(iPlus(iTimes(ofFloat(near), iPow(2, k.int(1010))), ofFloat(n.mul(n.sub(near, k.call(S.floor, near)), pow2(1010)))), scale), iPow(2, k.int(1073))), k.int(1074))))))));
  k.define(showDecimals, k.fn(["x", "places"], (x, places) => k.let("size", k.call(S.abs, x), (size) =>
    k.let("steps", k.if(k.call(INT_OPS.less, places, k.int(0)),
      k.let("unit", iPow(10, k.call(INT_OPS.neg, places)), (unit) => iTimes(k.call(S.first, k.thunk(() => k.call(INT_OPS.quotient, iPlus(iTimes(k.int(2), ofFloat(size)), unit), iTimes(k.int(2), unit))), k.thunk(() => k.int(0))), unit)),
      k.call(decimalSteps, size, iPow(10, places))), (m) =>
      k.let("text", k.if(k.call(INT_OPS.less, k.int(0), places),
        k.let("digits", k.call(padStart, k.call(INT_OPS.show, m), iPlus(places, k.int(1)), k.lit("0")), (d) => k.let("point", k.call(INT_OPS.sub, k.call(TEXT_OPS.length, d), places), (at) =>
          k.call(S.concat, k.call(TEXT_OPS.slice, d, k.int(0), at), k.call(S.concat, k.lit("."), k.call(TEXT_OPS.slice, d, at, k.call(TEXT_OPS.length, d)))))),
        k.call(INT_OPS.show, m)), (text) =>
        k.if(k.call(S.and, k.call(S.less, x, k.lit(0)), k.call(INT_OPS.less, k.int(0), m)), k.call(S.concat, k.lit("-"), text), text))))));
  // Rounding (L299h): Float64's own floor, whole part and show decimals.
  divisions.push(impl("rounding at float64", ROUNDING_V, [S.floor, INT_OPS.wholePart, showDecimals, S.mod]));
  // Power (L299l): an Int's own, exact however large, and Float64's pow.
  const powerOfFloat = k.def("float64 to a whole power");
  k.define(powerOfFloat, k.fn(["x", "exponent"], (x, e) => k.call(B.pow, x, k.call(INT_OPS.toNumber, e))));
  divisions.push(powerOfFloat, impl("power at int", POWERS_V, [INT_OPS.power]), impl("power at float64", POWERS_V, [powerOfFloat]));
  // An Algebraic number's (L299y), exactly: by squaring, so √2 to the 2 is
  // 2; a negative power is the inverse's, which 0 doesn't have. A fold
  // over the count's binary places, the lowest first, each place's answer
  // the square of the higher places' (times the number where the place is
  // 1): as many places as four for each of its digits, which is enough.
  const algebraicOne = () => k.call(ALGEBRAIC_OPS.fraction, k.int(1), k.int(1));
  const timesAlgebraic = k.def("algebraic multiplied by itself");
  k.define(timesAlgebraic, k.fn(["a", "times"], (a, e) =>
    k.fold(k.call(INT_OPS.range, k.call(INT_OPS.mul, k.int(4), k.call(TEXT_OPS.length, k.call(INT_OPS.show, e)))), [
      { variant: NIL, names: [], body: () => algebraicOne() },
      { variant: CONS, names: ["place", "rest"], results: [null, "higher places"], body: ([i], [, r]) => k.let("square", k.call(ALGEBRAIC_OPS.mul, r!, r!), (sq) =>
        k.if(k.call(S.equal, k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, e, i), k.int(1)), k.int(1)), k.call(ALGEBRAIC_OPS.mul, sq, a), sq)) },
    ])));
  const powerOfAlgebraic = k.def("power of algebraic");
  k.define(powerOfAlgebraic, k.fn(["a", "exponent"], (a, e) => k.if(k.call(INT_OPS.less, e, k.int(0)),
    k.call(ALGEBRAIC_OPS.divide, algebraicOne(), k.call(timesAlgebraic, a, k.call(INT_OPS.neg, e))),
    k.call(timesAlgebraic, a, e))));
  divisions.push(timesAlgebraic, powerOfAlgebraic, impl("power at algebraic", POWERS_V, [powerOfAlgebraic]));
  // Rounding at Algebraic (L324), exactly: floor(square root(2)) is 1.
  // The whole part of a number that isn't negative is built a binary
  // place at a time, the highest first, each kept when the number isn't
  // under the whole with it: four places for each digit before its point
  // are enough. A negative number's is its size's, one further down unless
  // the size is whole. show decimals rounds half away from 0 as a
  // fraction's does, and mod is a − b · floor(a ÷ b).
  const algebraicWhole = (n: Id) => k.call(ALGEBRAIC_OPS.fraction, n, k.int(1));
  const sizeWhole = k.def("whole part of algebraic size");
  k.define(sizeWhole, k.fn(["size"], (x) =>
    k.fold(k.call(INT_OPS.range, k.call(INT_OPS.mul, k.int(4), k.call(TEXT_OPS.length, k.call(ALGEBRAIC_OPS.digits, x, k.int(0))))), [
      { variant: NIL, names: [], body: () => k.int(0) },
      { variant: CONS, names: ["place", "rest"], results: [null, "higher places"], body: ([i], [, r]) => k.let("with place", k.call(INT_OPS.add, r!, k.call(intShiftUp, k.int(1), i)), (w) =>
        k.if(k.call(ALGEBRAIC_OPS.less, x, algebraicWhole(w)), r!, w)) },
    ])));
  const wholeOfAlgebraic = k.def("whole part of algebraic");
  k.define(wholeOfAlgebraic, k.fn(["x"], (x) => k.if(k.call(ALGEBRAIC_OPS.less, x, algebraicWhole(k.int(0))),
    k.let("size", k.call(ALGEBRAIC_OPS.neg, x), (size) => k.let("whole", k.call(sizeWhole, size), (w) =>
      k.call(INT_OPS.neg, k.if(k.call(ALGEBRAIC_OPS.less, algebraicWhole(w), size), k.call(INT_OPS.add, w, k.int(1)), w)))),
    k.call(sizeWhole, x))));
  const floorOfAlgebraic = k.def("floor of algebraic");
  k.define(floorOfAlgebraic, k.fn(["x"], (x) => algebraicWhole(k.call(wholeOfAlgebraic, x))));
  const decimalsOfAlgebraic = k.def("show decimals of algebraic");
  k.define(decimalsOfAlgebraic, k.fn(["x", "places"], (x, places) =>
    k.let("scale", k.if(k.call(INT_OPS.less, k.int(0), places), k.call(S.first, k.thunk(() => k.call(INT_OPS.power, k.int(10), places)), k.thunk(() => k.int(1))), k.int(1)), (scale) => k.let("unit", k.if(k.call(INT_OPS.less, places, k.int(0)), iPow(10, k.call(INT_OPS.neg, places)), k.int(1)), (unit) =>
      k.let("negative", k.call(ALGEBRAIC_OPS.less, x, algebraicWhole(k.int(0))), (negative) =>
        k.let("steps", k.call(sizeWhole, k.call(ALGEBRAIC_OPS.add, k.call(ALGEBRAIC_OPS.mul, k.if(negative, k.call(ALGEBRAIC_OPS.neg, x), x), k.call(ALGEBRAIC_OPS.fraction, scale, unit)), k.call(ALGEBRAIC_OPS.fraction, k.int(1), k.int(2)))), (m) =>
          k.let("whole", iTimes(k.call(S.first, k.thunk(() => k.call(INT_OPS.quotient, m, scale)), k.thunk(() => k.int(0))), unit), (w) =>
            k.let("text", k.if(k.call(INT_OPS.less, k.int(0), places),
              k.let("under one", k.call(INT_OPS.show, k.call(INT_OPS.add, scale, k.call(INT_OPS.sub, m, k.call(INT_OPS.mul, w, scale)))), (u) =>
                k.call(S.concat, k.call(INT_OPS.show, w), k.call(S.concat, k.lit("."), k.call(TEXT_OPS.slice, u, k.int(1), k.call(TEXT_OPS.length, u))))),
              k.call(INT_OPS.show, w)), (text) =>
              k.if(k.call(S.and, negative, k.call(INT_OPS.less, k.int(0), m)), k.call(S.concat, k.lit("-"), text), text)))))))));
  const modOfAlgebraic = k.def("mod of algebraics");
  k.define(modOfAlgebraic, k.fn(["a", "b"], (a, b) => k.call(ALGEBRAIC_OPS.sub, a, k.call(ALGEBRAIC_OPS.mul, b, k.call(floorOfAlgebraic, k.call(ALGEBRAIC_OPS.divide, a, b))))));
  divisions.push(sizeWhole, wholeOfAlgebraic, floorOfAlgebraic, decimalsOfAlgebraic, modOfAlgebraic, impl("rounding at algebraic", ROUNDING_V, [floorOfAlgebraic, wholeOfAlgebraic, decimalsOfAlgebraic, modOfAlgebraic]));
  // Reading (L330, Ersagun's card 2026-12-02): read number at each number
  // type, like a literal. A decimal's text as a fraction in lowest terms,
  // (top, bottom): what read number reads ("30.5", "-2", ".5", "1e-3"),
  // exactly, however many digits. Digits are read as the Int "1" and then
  // they spell, less that 1's power of ten: the Int reader takes only what
  // show writes, so no leading zeros, and so anything but digits has no
  // answer.
  const digitsRead = k.def("digits read");
  k.define(digitsRead, k.fn(["digits"], (d) => k.let("count", k.call(TEXT_OPS.length, d), (c) =>
    k.if(k.equal(c, k.int(0)), k.call(S.fail),
      k.call(INT_OPS.sub, k.call(INT_OPS.read, k.call(S.concat, k.lit("1"), d)), k.call(INT_OPS.power, k.int(10), c))))));
  // A text's sign, 1 or −1, and what follows it.
  const signOf = (t: Id, then: (sign: Id, rest: Id) => Id) => k.let("first", k.call(TEXT_OPS.slice, t, k.int(0), k.int(1)), (f) =>
    k.if(k.equal(f, k.lit("-")), then(k.int(-1), k.call(TEXT_OPS.slice, t, k.int(1), k.call(TEXT_OPS.length, t))),
      k.if(k.equal(f, k.lit("+")), then(k.int(1), k.call(TEXT_OPS.slice, t, k.int(1), k.call(TEXT_OPS.length, t))), then(k.int(1), t))));
  const decimalOfParts = k.def("decimal of parts");
  k.define(decimalOfParts, k.fn(["sign", "before", "after", "exponent"], (sg, w, f, e) =>
    k.let("top", k.call(INT_OPS.mul, sg, k.call(digitsRead, k.call(S.concat, w, f))), (top) =>
      k.let("tens", k.call(INT_OPS.sub, e, k.call(TEXT_OPS.length, f)), (t) =>
        k.if(k.call(INT_OPS.less, t, k.int(0)), k.call(INT_OPS.lowestTerms, top, k.call(INT_OPS.power, k.int(10), k.call(INT_OPS.neg, t))),
          k.call(PAIR_V, k.call(INT_OPS.mul, top, k.call(INT_OPS.power, k.int(10), t)), k.int(1)))))));
  const decimalMantissa = k.def("decimal mantissa read");
  k.define(decimalMantissa, k.fn(["sign", "text", "exponent"], (sg, t, e) => k.match(k.call(TEXT_OPS.split, t, k.lit(".")), [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["before", "more"], body: ([w, more]) => k.match(more, [
      { variant: NIL, names: [], body: () => k.call(decimalOfParts, sg, w, k.lit(""), e) },
      { variant: CONS, names: ["after", "others"], body: ([f, others]) => k.match(others, [
        { variant: NIL, names: [], body: () => k.call(decimalOfParts, sg, w, f, e) },
        { variant: CONS, names: ["another", "rest"], body: () => k.call(S.fail) },
      ]) },
    ]) },
  ])));
  const signedDigits = k.def("signed digits read");
  k.define(signedDigits, k.fn(["text"], (t) => signOf(t, (sg, rest) => k.call(INT_OPS.mul, sg, k.call(digitsRead, rest)))));
  // A fraction's text as show writes it ("1/3", "-7/2", L352): a whole
  // top over a whole bottom that is not 0, in lowest terms.
  const fractionRead = k.def("fraction text read");
  k.define(fractionRead, k.fn(["top", "bottom"], (a, b) => k.let("below", k.call(digitsRead, b), (d) =>
    k.if(k.equal(d, k.int(0)), k.call(S.fail), k.call(INT_OPS.lowestTerms, k.call(signedDigits, a), d)))));
  const decimalText = k.def("decimal text read");
  const decimalRead = k.def("decimal read");
  k.define(decimalRead, k.fn(["text"], (t) => k.match(k.call(TEXT_OPS.split, t, k.lit("/")), [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["top", "more"], body: ([a, more]) => k.match(more, [
      { variant: NIL, names: [], body: () => k.call(decimalText, t) },
      { variant: CONS, names: ["bottom", "others"], body: ([b, others]) => k.match(others, [
        { variant: NIL, names: [], body: () => k.call(fractionRead, a, b) },
        { variant: CONS, names: ["another", "rest"], body: () => k.call(S.fail) },
      ]) },
    ]) },
  ])));
  k.define(decimalText, k.fn(["text"], (t) => k.match(k.call(TEXT_OPS.split, k.call(TEXT_OPS.joinAll, k.call(TEXT_OPS.split, t, k.lit("E")), k.lit("e")), k.lit("e")), [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["mantissa", "more"], body: ([m, more]) => k.match(more, [
      { variant: NIL, names: [], body: () => signOf(m, (sg, rest) => k.call(decimalMantissa, sg, rest, k.int(0))) },
      { variant: CONS, names: ["exponent", "others"], body: ([e, others]) => k.match(others, [
        { variant: NIL, names: [], body: () => k.let("tens", k.call(signedDigits, e), (tens) => signOf(m, (sg, rest) => k.call(decimalMantissa, sg, rest, tens))) },
        { variant: CONS, names: ["another", "rest"], body: () => k.call(S.fail) },
      ]) },
    ]) },
  ])));
  const readAlgebraic = k.def("read algebraic");
  k.define(readAlgebraic, k.fn(["text"], (t) => k.match(k.call(decimalRead, t), [{ variant: PAIR_V, names: ["top", "bottom"], body: ([a, b]) => k.call(ALGEBRAIC_OPS.fraction, a, b) }])));
  divisions.push(digitsRead, decimalOfParts, decimalMantissa, signedDigits, fractionRead, decimalText, decimalRead, readAlgebraic,
    impl("reading at float64", READING_V, [TEXT_OPS.readNumber]), impl("reading at algebraic", READING_V, [readAlgebraic]));
  // Each item's key worked out once (I376: larder's shopping asked key 2n
  // log n times, its keys sums of packs): the items paired with their keys
  // in order, the pairs merge sorted by their keys as sort by sorts, then
  // the items taken back out (decorate, sort, undecorate: Perl's
  // Schwartzian transform, Python's key=).
  const keyOf = (p: Id, f: (key: Id, item: Id) => Id) => k.match(p, [{ variant: PAIR_V, names: ["key", "item"], body: ([a, b]) => f(a, b) }]);
  const mergeKeyed = k.def("merge keyed");
  k.define(mergeKeyed, k.fn(["xs", "ys"], (xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => ys },
    { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
      { variant: NIL, names: [], body: () => xs },
      { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => k.match(keyOf(y, (ky) => keyOf(x, (kx) => k.call(COMPARE, ky, kx))), [
        { variant: ORDER_V.before, names: [], body: () => k.call(CONS, y, k.call(mergeKeyed, xs, yr)) },
      ], k.call(CONS, x, k.call(mergeKeyed, xr, ys))) },
    ]) },
  ])));
  const addRunKeyed = k.def("add run keyed");
  k.define(addRunKeyed, k.fn(["run", "slots"], (run, slots) => k.match(slots, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.call(SOME, run), k.x(NIL)) },
    { variant: CONS, names: ["slot", "higher"], body: ([slot, higher]) => k.match(slot, [
      { variant: NONE, names: [], body: () => k.call(CONS, k.call(SOME, run), higher) },
      { variant: SOME, names: ["held"], body: ([held]) => k.call(CONS, k.x(NONE), k.call(addRunKeyed, k.call(mergeKeyed, run, held), higher)) },
    ]) },
  ])));
  const sortBy = k.def("sort by");
  k.define(sortBy, k.fn(["list", "key"], (xs, key) => k.call(map, k.fold(
    k.fold(k.call(map, xs, k.fn(["item"], (x) => k.call(PAIR_V, k.call(key, x), x))), [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["pair", "rest"], results: [null, "slots"], body: ([pair], [, slots]) => k.call(addRunKeyed, k.call(CONS, pair, k.x(NIL)), slots!) },
    ]), [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["slot", "higher"], results: [null, "merged"], body: ([slot], [, merged]) => k.match(slot, [
        { variant: NONE, names: [], body: () => merged! },
        { variant: SOME, names: ["run"], body: ([run]) => k.call(mergeKeyed, run, merged!) },
      ]) },
    ]), k.fn(["keyed"], (p) => keyOf(p, (_, item) => item)))));

  // The first item with the least key, as a list of it (none for an empty
  // list): what `sort by` puts first, each key worked out once, in order,
  // as sort by does, and n − 1 compares instead of n log n. The compiler
  // asks it where a sorted list is read only for its first item
  // (compiler/src/first-sorted.ts, larder's `nicest of(sort by(…))`). A
  // later item takes the place only with a key before the one kept, so of
  // equal keys the first stays, as the stable sort keeps them.
  const leastKeyed = k.def("least keyed");
  k.define(leastKeyed, k.fn(["best", "pairs"], (best, ps) => k.match(ps, [
    { variant: NIL, names: [], body: () => k.call(CONS, best, k.x(NIL)) },
    { variant: CONS, names: ["pair", "rest"], body: ([p, r]) => k.match(keyOf(p, (kp) => keyOf(best, (kb) => k.call(COMPARE, kp, kb))), [
      { variant: ORDER_V.before, names: [], body: () => k.call(leastKeyed, p, r) },
    ], k.call(leastKeyed, best, r)) },
  ])));
  const firstByKey = k.def("first by key");
  k.define(firstByKey, k.fn(["list", "key"], (xs, key) => k.match(k.call(map, xs, k.fn(["item"], (x) => k.call(PAIR_V, k.call(key, x), x))), [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["first", "rest"], body: ([p, r]) => k.call(map, k.call(leastKeyed, p, r), k.fn(["keyed"], (q) => keyOf(q, (_, item) => item))) },
  ])));

  // Sorting by an order the program gives (L214d): a collation for
  // people's names, or any (a, b) → Order. The same stable merge sort as
  // sort by, asking order(y, x) where it asked compare(key(y), key(x)).
  const mergeWith = k.def("merge with order");
  k.define(mergeWith, k.fn(["order", "xs", "ys"], (order, xs, ys) => k.match(xs, [
    { variant: NIL, names: [], body: () => ys },
    { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
      { variant: NIL, names: [], body: () => xs },
      { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => k.match(k.call(order, y, x), [
        { variant: ORDER_V.before, names: [], body: () => k.call(CONS, y, k.call(mergeWith, order, xs, yr)) },
      ], k.call(CONS, x, k.call(mergeWith, order, xr, ys))) },
    ]) },
  ])));
  const addRunWith = k.def("add run with order");
  k.define(addRunWith, k.fn(["order", "run", "slots"], (order, run, slots) => k.match(slots, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.call(SOME, run), k.x(NIL)) },
    { variant: CONS, names: ["slot", "higher"], body: ([slot, higher]) => k.match(slot, [
      { variant: NONE, names: [], body: () => k.call(CONS, k.call(SOME, run), higher) },
      { variant: SOME, names: ["held"], body: ([held]) => k.call(CONS, k.x(NONE), k.call(addRunWith, order, k.call(mergeWith, order, run, held), higher)) },
    ]) },
  ])));
  // The library checks itself (TESTS-IN-THE-LANGUAGE.md §6, T7e7): sort
  // gives its items in order and keeps every one, as often as it came;
  // append is associative. Over small lists of whole numbers: `ints`
  // pins a law's list to Int (n + 0), as compiled code needs one type.
  const ints = (xs: Id) => k.call(map, xs, k.fn(["n"], (n) => k.call(INT_OPS.add, n, k.int(0))));
  const countIn = (x: Id, xs: Id) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.int(0) },
    { variant: CONS, names: ["item", "rest"], results: [null, "count in rest"], body: ([y], [, r]) => k.call(INT_OPS.add, k.if(k.equal(y, x), k.int(1), k.int(0)), r!) },
  ]);
  const sortInOrder = k.def("sort gives its items in order");
  k.define(sortInOrder, k.fn(["list"], (xs) => expect(k.fold(k.call(sort, ints(xs)), [
    { variant: NIL, names: [], body: () => k.x(TRUE) },
    { variant: CONS, names: ["item", "rest"], results: [null, "rest in order"], body: ([x, rest], [, r]) => k.match(rest, [
      { variant: CONS, names: ["next", "after"], body: ([y]) => k.match(k.call(COMPARE, y, x), [{ variant: ORDER_V.before, names: [], body: () => k.x(FALSE) }], r!) },
    ], r!) },
  ]), "each item of sort(list) comes no later than the next")));
  const sortKeeps = k.def("sort keeps every item");
  k.define(sortKeeps, k.fn(["numbers"], (ns) => k.let("list", ints(ns), (xs) => k.let("sorted", k.call(sort, xs), (s) =>
    expect(k.call(S.and, k.equal(k.call(length, s), k.call(length, xs)), k.fold(xs, [
      { variant: NIL, names: [], body: () => k.x(TRUE) },
      { variant: CONS, names: ["item", "rest"], results: [null, "rest kept"], body: ([x], [, r]) => k.call(S.and, k.equal(countIn(x, s), countIn(x, xs)), r!) },
    ])), "sort(list) has each item as often as list")))));
  const appendAssociative = k.def("append is associative");
  k.define(appendAssociative, k.fn(["a", "b", "c"], (a0, b0, c0) => k.let("a", ints(a0), (a) => k.let("b", ints(b0), (b) => k.let("c", ints(c0), (c) => expect(
    k.equal(k.call(append, k.call(append, a, b), c), k.call(append, a, k.call(append, b, c))), "append(append(a, b), c) is append(a, append(b, c))"))))));
  laws.push(sortInOrder, sortKeeps, appendAssociative);
  const sortWith = k.def("sort with");
  k.define(sortWith, k.fn(["list", "order"], (xs, order) => k.fold(
    k.fold(xs, [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["item", "rest"], results: [null, "slots"], body: ([item], [, slots]) => k.call(addRunWith, order, k.call(CONS, item, k.x(NIL)), slots!) },
    ]), [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["slot", "higher"], results: [null, "merged"], body: ([slot], [, merged]) => k.match(slot, [
        { variant: NONE, names: [], body: () => merged! },
        { variant: SOME, names: ["run"], body: ([run]) => k.call(mergeWith, order, run, merged!) },
      ]) },
    ])));
  const collated = k.def("collated");
  k.define(collated, k.fn(["locale"], (l) => k.fn(["a", "b"], (a, b) => k.call(TEXT_OPS.collate, a, b, l))));
  // The list sorted by each item's name in the locale's order (L288). C
  // and WebAssembly work each name's collation key out once and sort by
  // the keys (table-text.ts), where a compare is their own.
  const sortCollated = k.def("sort collated");
  k.define(sortCollated, k.fn(["list", "name", "locale"], (xs, name, l) => k.call(sortWith, xs, k.fn(["a", "b"], (a, b) => k.call(TEXT_OPS.collate, k.call(name, a), k.call(name, b), l)))));
  // Maps and sets (L65, DATA-STRUCTURES.md): the entries sorted by key in
  // compare's order with no key twice, the items sorted with none twice,
  // so each has one spelling. Every operation keeps it. Each walks the
  // list, so each is linear until the balanced tree (L76) stores them;
  // ordered maps with folds in key order are Haskell's Data.Map, OCaml's
  // Map and Rust's BTreeMap.
  const byOrder = (a: Id, b: Id, before: () => Id, same: () => Id, after: () => Id) => k.match(k.call(COMPARE, a, b), [
    { variant: ORDER_V.before, names: [], body: before },
    { variant: ORDER_V.same, names: [], body: same },
    { variant: ORDER_V.after, names: [], body: after },
  ]);
  const entry = (e: Id, f: (key: Id, value: Id) => Id, names = ["key", "value"]) => k.match(e, [{ variant: PAIR_V, names, body: ([a, b]) => f(a, b) }]);
  const entriesOf = (m: Id, f: (es: Id) => Id) => k.match(m, [{ variant: MAP_V, names: ["entries"], body: ([es]) => f(es) }]);
  const itemsOf = (s: Id, f: (xs: Id) => Id, name = "items") => k.match(s, [{ variant: SET_V, names: [name], body: ([xs]) => f(xs) }]);
  const P = (a: Id, b: Id) => k.call(PAIR_V, a, b);
  // A walk down a sorted list to the place of `key`: what to give at the
  // end, where the item is the key, and where it is past it.
  const walk = (name: string, params: string[], at: (keyOf: (item: Id, f: (itemKey: Id) => Id) => Id) => (args: Id[], self: Id) => { end: Id; here: (item: Id, rest: Id) => Id; past: (item: Id, rest: Id) => Id; before: (item: Id, rest: Id) => Id }, keyOf: (item: Id, f: (itemKey: Id) => Id) => Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["list", ...params], (xs, ...args) => {
      const c = at(keyOf)(args, d);
      return k.match(xs, [
        { variant: NIL, names: [], body: () => c.end },
        { variant: CONS, names: ["item", "rest"], body: ([item, rest]) => keyOf(item, (ik) => byOrder(args[0], ik, () => c.before(item, rest), () => c.here(item, rest), () => c.past(item, rest))) },
      ]);
    }));
    return d;
  };
  const pairKey = (item: Id, f: (ik: Id) => Id) => entry(item, (ik) => f(ik), ["item key", "item value"]);
  const itself = (item: Id, f: (ik: Id) => Id) => f(item);
  const putEntry = walk("put entry", ["key", "value"], () => ([key, value], self) => ({
    end: k.call(CONS, P(key, value), k.x(NIL)),
    before: (item, rest) => k.call(CONS, P(key, value), k.call(CONS, item, rest)),
    here: (_, rest) => k.call(CONS, P(key, value), rest),
    past: (item, rest) => k.call(CONS, item, k.call(self, rest, key, value)),
  }), pairKey);
  const removeEntry = walk("remove entry", ["key"], () => ([key], self) => ({
    end: k.x(NIL),
    before: (item, rest) => k.call(CONS, item, rest),
    here: (_, rest) => rest,
    past: (item, rest) => k.call(CONS, item, k.call(self, rest, key)),
  }), pairKey);
  const lookupEntry = walk("lookup entry", ["key"], () => ([key], self) => ({
    end: k.call(S.fail),
    before: () => k.call(S.fail),
    here: (item) => entry(item, (_, v) => v),
    past: (_, rest) => k.call(self, rest, key),
  }), pairKey);
  const addItem_ = walk("add to items", ["item"], () => ([x], self) => ({
    end: k.call(CONS, x, k.x(NIL)),
    before: (item, rest) => k.call(CONS, x, k.call(CONS, item, rest)),
    here: (item, rest) => k.call(CONS, item, rest),
    past: (item, rest) => k.call(CONS, item, k.call(self, rest, x)),
  }), itself);
  const removeItem_ = walk("remove from items", ["item"], () => ([x], self) => ({
    end: k.x(NIL),
    before: (item, rest) => k.call(CONS, item, rest),
    here: (_, rest) => rest,
    past: (item, rest) => k.call(CONS, item, k.call(self, rest, x)),
  }), itself);
  const hasItem_ = walk("items have", ["item"], () => ([x], self) => ({
    end: k.x(FALSE),
    before: () => k.x(FALSE),
    here: () => k.x(TRUE),
    past: (_, rest) => k.call(self, rest, x),
  }), itself);
  // One walk to the key's place, changing what it holds or putting
  // change(default) where it has nothing (L103).
  const updateEntry = walk("update entry", ["key", "default", "change"], () => ([key, dflt, change], self) => ({
    end: k.call(CONS, P(key, k.call(change, dflt)), k.x(NIL)),
    before: (item, rest) => k.call(CONS, P(key, k.call(change, dflt)), k.call(CONS, item, rest)),
    here: (item, rest) => entry(item, (_, v) => k.call(CONS, P(key, k.call(change, v)), rest), ["item key", "item value"]),
    past: (item, rest) => k.call(CONS, item, k.call(self, rest, key, dflt, change)),
  }), pairKey);
  const hasEntry = walk("entries have", ["key"], () => ([key], self) => ({
    end: k.x(FALSE),
    before: () => k.x(FALSE),
    here: () => k.x(TRUE),
    past: (_, rest) => k.call(self, rest, key),
  }), pairKey);

  const def = (name: string, params: string[], body: (...ps: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const emptyMap = k.def("empty map");
  k.define(emptyMap, k.call(MAP_V, k.x(NIL)));
  const emptySet = k.def("empty set");
  k.define(emptySet, k.call(SET_V, k.x(NIL)));
  const put = def("put", ["map", "key", "value"], (m, key, v) => entriesOf(m, (es) => k.call(MAP_V, k.call(putEntry, es, key, v))));
  const remove = def("remove key", ["map", "key"], (m, key) => entriesOf(m, (es) => k.call(MAP_V, k.call(removeEntry, es, key))));
  const lookup = def("value at", ["map", "key"], (m, key) => entriesOf(m, (es) => k.call(lookupEntry, es, key)));
  const updateAt = def("update at", ["map", "key", "default", "change"], (m, key, d, f) => entriesOf(m, (es) => k.call(MAP_V, k.call(updateEntry, es, key, d, f))));
  const hasKey = def("has key", ["map", "key"], (m, key) => entriesOf(m, (es) => k.call(hasEntry, es, key)));
  // Folded from the end of the list, so an earlier pair is put last: the
  // pairs reversed first, so a later pair wins, as puts in a row would.
  const pairsAsEntries = def("pairs as entries", ["pairs"], (ps) => k.fold(k.call(reverse, ps), [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["pair", "rest"], results: [null, "entries"], body: ([pr], [, es]) => entry(pr, (key, v) => k.call(putEntry, es!, key, v)) },
  ]));
  const asMap = def("as map", ["pairs"], (ps) => k.call(MAP_V, k.call(pairsAsEntries, ps)));

  // neighbours on a grid (C292, L280g): what C and WebAssembly run for
  // `neighbours`, written once here so every target compiles the same
  // code. Each place once, in the items' order; a cell a little wider than
  // reach per place, by its unit parts, so two places within reach are in
  // cells next to each other however the division rounds; the cells as
  // Int keys, the places sorted by them so each cell is a run of one array
  // (a Map of Ints gives where it starts: a Map holding lists would keep
  // the program's lists as written in C); each place compared with those in the 3, 9 or 27
  // cells around its own by the definition's own sum and ≤, each cell's
  // in their numbers' order (the sort keeps it), the cells' merged, so
  // the lists are the definition's (ters/library/near.ts does
  // the same in the evaluator and compiled JavaScript). What the grid
  // can't take, every pair as the definition does: places of more than 3
  // parts, a reach that isn't positive, a cell more than 65535 from 0.
  const first = (x: Id, otherwise: Id) => k.call(S.first, k.thunk(() => x), k.thunk(() => otherwise));
  const gridKey = k.def("grid key");
  k.define(gridKey, k.fn(["cells", "offsets", "key"], (cs, os, acc) => k.match(cs, [
    { variant: NIL, names: [], body: () => acc },
    { variant: CONS, names: ["cell", "cells rest"], body: ([c, cr]) => k.match(os, [
      { variant: NIL, names: [], body: () => acc },
      { variant: CONS, names: ["offset", "offsets rest"], body: ([o, or]) => k.call(gridKey, cr, or,
        k.call(INT_OPS.add, k.call(INT_OPS.add, k.call(INT_OPS.add, k.call(INT_OPS.mul, acc, k.int(131072)), c), o), k.int(65536))) },
    ]) },
  ])));
  const gridCells = def("grid cells", ["place", "units", "cell"], (p, us, cell) =>
    k.call(map, us, k.fn(["unit"], (u) => k.call(wholeOf, k.call(dividedOr, k.call(S.total, k.call(S.zipParts, B.mul, u, p)), cell, k.lit(0))))));
  const gridAround = k.def("grid around");
  k.define(gridAround, k.fn(["units"], (us) => k.match(us, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.x(NIL), k.x(NIL)) },
    { variant: CONS, names: ["unit", "units rest"], body: ([, rest]) => k.call(flatMap, k.call(gridAround, rest),
      k.fn(["offsets"], (o) => k.call(map, k.list(k.int(-1), k.int(0), k.int(1)), k.fn(["offset"], (c) => k.call(CONS, c, o))))) },
  ])));
  // Where each cell's run starts among the places sorted by cell.
  const gridFiled = k.def("grid filed");
  k.define(gridFiled, k.fn(["starts", "sorted", "position"], (m, sorted, at) => k.match(sorted, [
    { variant: NIL, names: [], body: () => m },
    { variant: CONS, names: ["placed", "sorted rest"], body: ([pr, rest]) => k.match(pr, [
      { variant: PAIR_V, names: ["number", "key"], body: ([, key]) => k.call(gridFiled,
        k.if(k.call(hasKey, m, key), m, k.call(put, m, key, at)), rest, k.call(INT_OPS.add, at, k.int(1))) },
    ]) },
  ])));
  const inGrid = (x: Id) => k.and(k.call(S.not, k.call(INT_OPS.less, x, k.int(-65535))), k.call(INT_OPS.less, x, k.int(65535)));
  const gridFits = def("grid fits", ["reach", "units", "cells"], (r, us, cs) => k.and(
    k.call(S.less, k.lit(0), r),
    k.call(S.not, k.call(INT_OPS.less, k.int(3), k.call(length, us))),
    k.call(allPass, cs, k.fn(["cells of one"], (c) => k.call(allPass, c, k.fn(["cell"], inGrid))))));
  const gridClose = def("grid close", ["reach squared", "a", "b"], (r2, a, b) =>
    k.let("apart", k.call(S.zipParts, B.sub, a, b), (d) => k.call(S.not, k.call(S.less, r2, k.call(S.total, k.call(S.zipParts, B.mul, d, d))))));
  // The places within reach of place i at the start of `run` (the places
  // sorted by cell, from where cell `key`'s start), in order, before `found`.
  const gridRun = k.def("grid run");
  k.define(gridRun, k.fn(["run", "key", "number", "place", "reach squared", "places", "first place", "found"], (run, key, i, a, r2, placed, p0, acc) =>
    k.match(run, [
      { variant: NIL, names: [], body: () => acc },
      { variant: CONS, names: ["placed", "run rest"], body: ([pr, rest]) => k.match(pr, [
        { variant: PAIR_V, names: ["there", "its key"], body: ([j, kk]) => k.if(k.equal(kk, key),
          k.let("others", k.call(gridRun, rest, key, i, a, r2, placed, p0, acc), (others) =>
            k.if(k.and(k.call(S.not, k.equal(j, i)), k.call(gridClose, r2, a, first(k.call(ARRAY_OPS.at, placed, j), p0))), k.call(CONS, j, others), others)),
          acc) },
      ]) },
    ])));
  // Each place's cell key once; the cells around it are that key plus each
  // offset's step, since a key is linear in the cells.
  const gridFound = def("grid found", ["places", "first place", "units", "cells", "reach"], (placed, p0, us, cs, r) =>
    k.let("zeros", k.call(map, us, k.fn(["unit"], () => k.int(0))), (zs) =>
    k.let("keys", k.call(map, cs, k.fn(["cells of one"], (c) => k.call(gridKey, c, zs, k.int(0)))), (keys) =>
    k.let("sorted", k.call(sortBy, k.call(numbered, keys),
      k.fn(["placed"], (pr) => k.match(pr, [{ variant: PAIR_V, names: ["number", "key"], body: ([, key]) => key }]))), (sorted) =>
    k.let("starts", k.call(gridFiled, k.x(emptyMap), sorted, k.int(0)), (g) =>
      k.let("count", k.call(length, sorted), (n) =>
      k.let("middle", k.call(gridKey, zs, zs, k.int(0)), (z) =>
      k.let("steps", k.call(map, k.call(gridAround, us), k.fn(["offsets"], (o) => k.call(INT_OPS.sub, k.call(gridKey, zs, o, k.int(0)), z))), (steps) =>
        k.let("reach squared", k.call(B.mul, r, r), (r2) =>
          k.call(map, k.call(numbered, keys), k.fn(["here"], (here) => second(here, (i, kc) =>
            k.let("at", first(k.call(ARRAY_OPS.at, placed, i), p0), (a) =>
              k.fold(steps, [
                { variant: NIL, names: [], body: () => k.x(NIL) },
                { variant: CONS, names: ["step", "rest"], results: [null, "merged"], body: ([d], [, merged]) => k.let("key", k.call(INT_OPS.add, kc, d), (key) =>
                  k.call(mergeSorted, k.call(gridRun, k.call(drop, sorted, first(k.call(lookup, g, key), n)), key, i, a, r2, placed, p0, k.x(NIL)), merged!)) },
              ]))))))))))))));
  const everyPairOf = def("neighbours by every pair", ["places", "reach"], (ps0, r) => k.let("placed", k.call(numbered, ps0), (ps) => everyPair(ps, r)));
  const onGrid = def("neighbours on a grid", ["items", "place", "reach"], (xs, place, r) =>
    k.let("places", k.call(map, xs, place), (ps) => k.match(ps, [
      { variant: NIL, names: [], body: () => k.x(NIL) },
      { variant: CONS, names: ["first place", "more"], body: ([p0]) =>
        k.let("units", k.call(S.unitParts, p0), (us) =>
          k.let("cells", k.call(map, ps, k.fn(["p"], (p) => k.call(gridCells, p, us, k.call(B.mul, r, k.lit(1 + 2 ** -20))))), (cs) =>
            k.if(k.call(gridFits, r, us, cs), k.call(gridFound, k.call(ARRAY_OPS.of, ps), p0, us, cs, r), k.call(everyPairOf, ps, r)))) },
    ])));
  const gridHelpers = [gridKey, gridCells, gridAround, gridFiled, gridFits, gridClose, gridRun, gridFound, everyPairOf];
  const entries = def("entries of", ["map"], (m) => entriesOf(m, (es) => es));
  const keys = def("keys of", ["map"], (m) => entriesOf(m, (es) => k.call(map, es, k.fn(["entry"], (e) => entry(e, (key) => key)))));
  const values = def("values of", ["map"], (m) => entriesOf(m, (es) => k.call(map, es, k.fn(["entry"], (e) => entry(e, (_, v) => v)))));
  const mergeMaps = def("merge maps", ["first", "second"], (a, b) => entriesOf(a, (ea) => entriesOf(b, (eb) => k.call(MAP_V, k.fold(eb, [
    { variant: NIL, names: [], body: () => ea },
    { variant: CONS, names: ["entry", "rest"], results: [null, "merged"], body: ([e], [, merged]) => entry(e, (key, v) => k.call(putEntry, merged!, key, v)) },
  ])))));
  const mapSize = def("map size", ["map"], (m) => entriesOf(m, (es) => k.call(length, es)));

  const asSet = def("as set", ["items"], (xs) => k.call(SET_V, k.fold(xs, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["item", "rest"], results: [null, "items"], body: ([x], [, r]) => k.call(addItem_, r!, x) },
  ])));
  const addItem = def("add item", ["set", "item"], (st, x) => itemsOf(st, (xs) => k.call(SET_V, k.call(addItem_, xs, x))));
  const removeItem = def("remove item", ["set", "item"], (st, x) => itemsOf(st, (xs) => k.call(SET_V, k.call(removeItem_, xs, x))));
  const has = def("has item", ["set", "item"], (st, x) => itemsOf(st, (xs) => k.call(hasItem_, xs, x)));
  const items = def("items of", ["set"], (st) => itemsOf(st, (xs) => xs));
  const setSize = def("set size", ["set"], (st) => itemsOf(st, (xs) => k.call(length, xs)));
  // Maps' and sets' own laws (T7e8), over small lists of Ints as keys
  // and items: what was put or added is there, what was removed isn't,
  // and putting a key counts it once.
  const isFalse = (b: Id) => k.equal(b, k.x(FALSE));
  const all = (...bs: Id[]) => bs.reduce((a, b) => k.call(S.and, a, b));
  const mapOf = (xs: Id) => k.fold(xs, [
    { variant: NIL, names: [], body: () => k.x(emptyMap) },
    { variant: CONS, names: ["item", "rest"], results: [null, "map of rest"], body: ([x], [, m]) => k.call(put, m!, x, x) },
  ]);
  const mapLaw = k.def("put and remove key keep their key");
  k.define(mapLaw, k.fn(["numbers", "key"], (ns, key0) => k.let("map", mapOf(ints(ns)), (m) => k.let("key", k.call(INT_OPS.add, key0, k.int(0)), (key) =>
    k.let("put", k.call(put, m, key, k.int(7)), (p) => expect(all(
      k.call(hasKey, p, key),
      isFalse(k.call(hasKey, k.call(remove, m, key), key)),
      k.equal(k.call(mapSize, p), k.call(INT_OPS.add, k.call(mapSize, m), k.if(k.call(hasKey, m, key), k.int(0), k.int(1)))),
      k.equal(k.call(mapSize, k.call(put, p, key, k.int(8))), k.call(mapSize, p)),
    ), "put has its key, once; remove key hasn't it"))))));
  const setLaw = k.def("add item and remove item keep their item");
  k.define(setLaw, k.fn(["numbers", "item"], (ns, x0) => k.let("set", k.call(asSet, ints(ns)), (st) => k.let("item", k.call(INT_OPS.add, x0, k.int(0)), (x) =>
    k.let("added", k.call(addItem, st, x), (a) => expect(all(
      k.call(has, a, x),
      isFalse(k.call(has, k.call(removeItem, a, x), x)),
      k.equal(k.call(setSize, k.call(addItem, a, x)), k.call(setSize, a)),
      k.equal(k.call(items, a), k.call(sort, k.call(items, a))),
    ), "add item has its item, once and in order; remove item hasn't it"))))));
  const reverseLaw = k.def("reverse undoes reverse");
  k.define(reverseLaw, k.fn(["numbers"], (ns) => k.let("list", ints(ns), (xs) =>
    expect(k.equal(k.call(reverse, k.call(reverse, xs)), xs), "reverse(reverse(list)) is list"))));
  laws.push(mapLaw, setLaw, reverseLaw);
  // The two ends of a set, and of a map's keys (L102, routes' LG1): the
  // items are sorted, so the smallest is the first and the largest the
  // last. Each is a Choice with no answer when there is none, as value at
  // is. The trees (map-tree.ts) walk down one side instead, in log n.
  // Haskell's Data.Set lookupMin and lookupMax, Rust's BTreeSet first and
  // last are the same jobs.
  const lastItem = k.def("last of items");
  k.define(lastItem, k.fn(["list"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.match(rest, [
      { variant: NIL, names: [], body: () => x },
      { variant: CONS, names: ["next", "after"], body: () => k.call(lastItem, rest) },
    ]) },
  ])));
  const firstOf = (xs: Id) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["item", "rest"], body: ([x]) => x },
  ]);
  const keyOfEntry = (e: Id) => entry(e, (key) => key);
  const smallestItem = def("smallest item", ["set"], (st) => itemsOf(st, (xs) => firstOf(xs)));
  const largestItem = def("largest item", ["set"], (st) => itemsOf(st, (xs) => k.call(lastItem, xs)));
  const smallestKey = def("smallest key", ["map"], (m) => entriesOf(m, (es) => keyOfEntry(firstOf(es))));
  const largestKey = def("largest key", ["map"], (m) => entriesOf(m, (es) => keyOfEntry(k.call(lastItem, es))));
  // A queue and a priority queue (L177, std.ts's Queue and Priority
  // queue). A queue's front is empty only when the queue is, so its first
  // item is the front's; taking it, the back turns round when the front
  // runs out. A priority queue's soonest is its Map's smallest key: the
  // lowest priority, and of those the one put in first.
  const Q = (front: Id, back: Id, size: Id) => k.call(QUEUE_V, front, back, size);
  const queueOf_ = (q: Id, f: (front: Id, back: Id, size: Id) => Id) => k.match(q, [{ variant: QUEUE_V, names: ["front", "back", "size"], body: ([a, b, n]) => f(a, b, n) }]);
  const plus1 = (n: Id) => k.call(INT_OPS.add, n, k.int(1));
  const emptyQueue = k.def("empty queue");
  k.define(emptyQueue, Q(k.x(NIL), k.x(NIL), k.int(0)));
  const queueOf = def("queue of", ["items"], (xs) => Q(xs, k.x(NIL), k.call(length, xs)));
  const queued = def("queued", ["queue", "item"], (q, x) => queueOf_(q, (front, back, n) => k.match(front, [
    { variant: NIL, names: [], body: () => Q(k.call(CONS, x, k.x(NIL)), back, plus1(n)) },
  ], Q(front, k.call(CONS, x, back), plus1(n)))));
  const frontOf = def("front of", ["queue"], (q) => queueOf_(q, (front) => firstOf(front)));
  const dequeued = def("dequeued", ["queue"], (q) => queueOf_(q, (front, back, n) => k.match(front, [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["item", "rest"], body: ([, rest]) => k.match(rest, [
      { variant: NIL, names: [], body: () => Q(k.call(reverse, back), k.x(NIL), k.call(INT_OPS.sub, n, k.int(1))) },
    ], Q(rest, back, k.call(INT_OPS.sub, n, k.int(1)))) },
  ])));
  const queueSize = def("queue size", ["queue"], (q) => queueOf_(q, (_f, _b, n) => n));
  const queueItems = def("queue items", ["queue"], (q) => queueOf_(q, (front, back) => k.call(append, front, k.call(reverse, back))));
  const PQ = (es: Id, next: Id) => k.call(PRIORITY_QUEUE_V, es, next);
  const pqOf = (q: Id, f: (es: Id, next: Id) => Id) => k.match(q, [{ variant: PRIORITY_QUEUE_V, names: ["entries", "next"], body: ([es, n]) => f(es, n) }]);
  const emptyPriorityQueue = k.def("empty priority queue");
  k.define(emptyPriorityQueue, PQ(k.x(emptyMap), k.int(0)));
  const prioritized = def("prioritized", ["queue", "priority", "item"], (q, pr, x) => pqOf(q, (es, n) => PQ(k.call(put, es, P(pr, n), x), plus1(n))));
  const prioritizedAll = k.def("prioritized all");
  k.define(prioritizedAll, k.fn(["queue", "pairs"], (q, ps) => k.match(ps, [
    { variant: NIL, names: [], body: () => q },
    { variant: CONS, names: ["pair", "rest"], body: ([pr, rest]) => entry(pr, (p, x) => k.call(prioritizedAll, k.call(prioritized, q, p, x), rest), ["priority", "item"]) },
  ])));
  const priorityQueueOf = def("priority queue of", ["pairs"], (ps) => k.call(prioritizedAll, k.x(emptyPriorityQueue), ps));
  const soonest = def("soonest", ["queue"], (q) => pqOf(q, (es) => k.let("key", k.call(smallestKey, es), (key) =>
    entry(key, (p) => P(p, k.call(lookup, es, key)), ["priority", "order"]))));
  const withoutSoonest = def("without soonest", ["queue"], (q) => pqOf(q, (es, n) => PQ(k.call(remove, es, k.call(smallestKey, es)), n)));
  const priorityQueueSize = def("priority queue size", ["queue"], (q) => pqOf(q, (es) => k.call(mapSize, es)));
  const priorityQueueItems = def("priority queue items", ["queue"], (q) => pqOf(q, (es) => k.call(map, k.call(entries, es),
    k.fn(["entry"], (e) => entry(e, (key, x) => entry(key, (p) => P(p, x), ["priority", "order"]))))));
  // A pool (C58, std.ts Pool; its meaning L280f,
  // POOL-CHOICE-2026-11-23.md): the items by key in a map, and the number
  // the next item added gets. A key is that number, never given out twice,
  // so a key kept after its item was removed finds nothing. Stored by the
  // compiler as it chooses: a map, or slots with a free list (the choices).
  // `next key` is the key `added to pool` will give the item it adds, so a
  // program can put the key in the item itself.
  const PL = (es: Id, next: Id) => k.call(POOL_V, es, next);
  const poolOf = (p: Id, f: (es: Id, next: Id) => Id) => k.match(p, [{ variant: POOL_V, names: ["entries", "next"], body: ([a, b]) => f(a, b) }]);
  const numberOf = (key: Id, f: (n: Id) => Id) => k.match(key, [{ variant: POOL_KEY_V, names: ["number"], body: ([n]) => f(n) }]);
  const pAdd1 = (n: Id) => k.call(INT_OPS.add, n, k.int(1));
  const emptyPool = k.def("empty pool");
  k.define(emptyPool, PL(k.x(emptyMap), k.int(0)));
  const nextKey = def("next key", ["pool"], (p) => poolOf(p, (_es, next) => k.call(POOL_KEY_V, next)));
  const poolAdded = def("added to pool", ["pool", "item"], (p, x) => poolOf(p, (es, next) => PL(k.call(put, es, next, x), pAdd1(next))));
  const poolItem = def("pool item", ["pool", "key"], (p, key) => poolOf(p, (es) => numberOf(key, (n) => k.call(lookup, es, n))));
  const replacedInPool = def("replaced in pool", ["pool", "key", "item"], (p, key, x) => poolOf(p, (es, next) => numberOf(key, (n) =>
    k.if(k.call(hasKey, es, n), PL(k.call(put, es, n, x), next), p))));
  const removedFromPool = def("removed from pool", ["pool", "key"], (p, key) => poolOf(p, (es, next) => numberOf(key, (n) => PL(k.call(remove, es, n), next))));
  const poolSize = def("pool size", ["pool"], (p) => poolOf(p, (es) => k.call(mapSize, es)));
  const poolKeys = def("pool keys", ["pool"], (p) => poolOf(p, (es) => k.call(map, k.call(keys, es), k.fn(["number"], (n) => k.call(POOL_KEY_V, n)))));
  // A game's systems over a pool of entities (G1a, ENTITIES.md): every
  // item changed by f, each keeping its key; the items that pass a test
  // kept and the rest removed. Each walks the entries once: the changed
  // put in a new map (so f may give another type), the failed removed.
  const updatedFrom = k.def("pool updated from");
  k.define(updatedFrom, k.fn(["entries", "f", "map"], (es, f, m) => k.match(es, [
    { variant: NIL, names: [], body: () => m },
    { variant: CONS, names: ["entry", "rest"], body: ([e, rest]) => entry(e, (n, x) => k.call(updatedFrom, rest, f, k.call(put, m, n, k.call(f, x))), ["number", "item"]) },
  ])));
  const updatedInPool = def("updated in pool", ["pool", "f"], (p, f) => poolOf(p, (es, next) => PL(k.call(updatedFrom, k.call(entries, es), f, k.x(emptyMap)), next)));
  const keptFrom = k.def("pool kept from");
  k.define(keptFrom, k.fn(["entries", "test", "map"], (es, test, m) => k.match(es, [
    { variant: NIL, names: [], body: () => m },
    { variant: CONS, names: ["entry", "rest"], body: ([e, rest]) => entry(e, (n, x) => k.call(keptFrom, rest, test, k.if(k.call(test, x), m, k.call(remove, m, n))), ["number", "item"]) },
  ])));
  const keptInPool = def("kept in pool", ["pool", "test"], (p, test) => poolOf(p, (es, next) => PL(k.call(keptFrom, k.call(entries, es), test, es), next)));
  const poolItems = def("pool items", ["pool"], (p) => poolOf(p, (es) => k.call(values, es)));
  // The same three told which items they may touch (G4, ENTITIES.md,
  // compiler/src/pool-shapes.ts): `shape` gives an item's shape (which of
  // its Optional parts it has), and only items whose shape is in `shapes`
  // are given to f or the test, or listed. The compiler writes these where
  // it has worked out that f gives every other item back as it was, the
  // test passes every other item, or the list's own test fails every
  // other, so each means the word it was written as. A pool stored as a
  // table per shape (map-tree.ts) walks only those tables. `empty pool
  // shaped` is an empty pool that knows its items' shape.
  // A shape is a function in a record of its own, so its type says it
  // only computes, whichever job is given it.
  const PS = k.type("Pool shape", ["a"], [["pool shape", [["of", (_, [a]) => k.tfun([k.tref(a)], k.tref(INT))]]]]);
  const inShapes = (shapes: Id, shape: Id, x: Id) => k.call(contains, shapes, k.match(shape, [{ variant: PS.v["pool shape"], names: ["of"], body: ([f]) => k.call(f, x) }]));
  const updatedShaped = def("updated in pool shaped", ["pool", "shape", "shapes", "f"], (p, shape, shapes, f) =>
    k.call(updatedInPool, p, k.fn(["item"], (x) => k.if(inShapes(shapes, shape, x), k.call(f, x), x))));
  const poolShaped = [PS.def, def("empty pool shaped", ["shape"], (shape) => k.call(updatedInPool, k.x(emptyPool), k.fn(["item"], (x) => k.if(inShapes(k.x(NIL), shape, x), x, x)))),
  def("pool items shaped", ["pool", "shape", "shapes"], (p, shape, shapes) => k.call(keep, k.call(poolItems, p), k.fn(["item"], (x) => inShapes(shapes, shape, x)))),
  updatedShaped,
  // One that gives each item it changes its own shape back: so a pool's
  // tables needn't look for items to move.
  def("updated in pool keeping shapes", ["pool", "shape", "shapes", "f"], (p, shape, shapes, f) => k.call(updatedShaped, p, shape, shapes, f)),
  def("kept in pool shaped", ["pool", "shape", "shapes", "test"], (p, shape, shapes, test) =>
    k.call(keptInPool, p, k.fn(["item"], (x) => k.if(inShapes(shapes, shape, x), k.call(test, x), k.x(TRUE)))))];
  const iLess = (a: Id, b: Id) => k.call(INT_OPS.less, a, b);
  const iSame = (a: Id, b: Id) => k.equal(a, b);
  const iMul = (a: Id, b: Id) => k.call(INT_OPS.mul, a, b);
  const iAdd = (a: Id, b: Id) => k.call(INT_OPS.add, a, b);
  const texts = (...parts: Id[]) => parts.reduceRight((acc, t) => k.call(S.concat, t, acc));
  // Tensors (L51, TENSORS-2026-11-03.md step a): a shape and its items
  // row-major, written in the language like the numbers module's matrices.
  // The items are one array (C302), read by position.
  const T = (shape: Id, xs: Id) => k.call(TENSOR_V, shape, xs);
  const tenOf = (t: Id, f: (shape: Id, xs: Id) => Id) => k.match(t, [{ variant: TENSOR_V, names: ["shape", "items"], body: ([sh, xs]) => f(sh, xs) }]);
  // A length below 0 makes the whole size -1, which no items fill: −1 × −1
  // took one item (I2083).
  const shapeSize = k.def("shape size");
  k.define(shapeSize, k.fn(["shape"], (sh) => k.match(sh, [
    { variant: NIL, names: [], body: () => k.int(1) },
    { variant: CONS, names: ["length", "rest"], body: ([n, rest]) => k.let("size of rest", k.call(shapeSize, rest), (r) => k.if(k.call(S.or, iLess(n, k.int(0)), iLess(r, k.int(0))), k.int(-1), iMul(n, r))) },
  ])));
  const shapeText = k.def("shape text");
  k.define(shapeText, k.fn(["shape"], (sh) => k.match(sh, [
    { variant: NIL, names: [], body: () => k.lit("[]") },
    { variant: CONS, names: ["length", "rest"], body: ([n, rest]) => k.match(rest, [
      { variant: NIL, names: [], body: () => k.call(INT_OPS.show, n) },
    ], texts(k.call(INT_OPS.show, n), k.lit(" × "), k.call(shapeText, rest))) },
  ])));
  const alen = (xs: Id) => k.call(ARRAY_OPS.length, xs);
  const arrayItems = (xs: Id) => k.call(ARRAY_OPS.items, xs);
  const shapeUnfilled = def("shape unfilled", ["shape", "count"], (sh, count) => k.let("size", k.call(shapeSize, sh), (size) => k.if(iLess(size, k.int(0)),
    texts(k.lit("a "), k.call(shapeText, sh), k.lit(" shape has a length below 0")),
    texts(k.lit("a "), k.call(shapeText, sh), k.lit(" shape holds "), k.call(INT_OPS.show, size), k.lit(" items, not "), k.call(INT_OPS.show, count)))));
  const tensorOf = def("tensor of", ["shape", "items"], (sh, ls) => k.let("array", k.call(ARRAY_OPS.of, ls), (xs) => k.if(iSame(alen(xs), k.call(shapeSize, sh)), T(sh, xs),
    k.call(ABORT_OP, texts(k.lit("tensor of: "), k.call(shapeUnfilled, sh, alen(xs)))))));
  // The items already in an array (C302): kept as they are, no list made.
  const tensorOfArray = def("tensor of array", ["shape", "items"], (sh, xs) => k.if(iSame(alen(xs), k.call(shapeSize, sh)), T(sh, xs),
    k.call(ABORT_OP, texts(k.lit("tensor of array: "), k.call(shapeUnfilled, sh, alen(xs))))));
  const tensorShape = def("tensor shape", ["tensor"], (t) => tenOf(t, (sh) => sh));
  const tensorItems = def("tensor items", ["tensor"], (t) => tenOf(t, (_sh, xs) => arrayItems(xs)));
  const tensorItemsArray = def("tensor items array", ["tensor"], (t) => tenOf(t, (_sh, xs) => xs));
  const rank = def("rank", ["tensor"], (t) => tenOf(t, (sh) => k.call(length, sh)));
  const tensorSize = def("tensor size", ["tensor"], (t) => tenOf(t, (_sh, xs) => alen(xs)));
  // Where an index's item is among the items, row-major: each axis's
  // position, then the next axis's within it. No answer for an index of
  // the wrong length or out of its axis.
  const tensorOffset = k.def("tensor offset");
  k.define(tensorOffset, k.fn(["shape", "index", "so far"], (sh, ix, acc) => k.match(sh, [
    { variant: NIL, names: [], body: () => k.match(ix, [{ variant: NIL, names: [], body: () => acc }], k.call(S.fail)) },
    { variant: CONS, names: ["length", "rest"], body: ([n, rest]) => k.match(ix, [
      { variant: CONS, names: ["position", "later"], body: ([i, later]) => k.if(k.call(S.or, iLess(i, k.int(0)), k.call(S.not, iLess(i, n))), k.call(S.fail),
        k.call(tensorOffset, rest, later, iAdd(iMul(acc, n), i))) },
    ], k.call(S.fail)) },
  ])));
  const tensorEntry = def("tensor entry", ["tensor", "index"], (t, ix) => tenOf(t, (sh, xs) =>
    k.call(ARRAY_OPS.at, xs, k.call(tensorOffset, sh, ix, k.int(0)))));
  const tensorMap = def("tensor map", ["f", "tensor"], (f, t) => tenOf(t, (sh, xs) => T(sh, k.call(ARRAY_OPS.of, k.call(map, arrayItems(xs), f)))));
  const tensorZipWith = def("tensor zip with", ["f", "first", "second"], (f, a, b) => tenOf(a, (sa, xs) => tenOf(b, (sb, ys) =>
    k.if(k.equal(sa, sb),
      T(sa, k.call(ARRAY_OPS.of, k.call(map, k.call(zipped, arrayItems(xs), arrayItems(ys)), k.fn(["pair"], (p) => entry(p, (x, y) => k.call(f, x, y), ["x", "y"]))))),
      k.call(ABORT_OP, texts(k.lit("tensor zip with: a "), k.call(shapeText, sa), k.lit(" tensor and a "), k.call(shapeText, sb), k.lit(" one")))))));
  const reshaped = def("reshaped", ["tensor", "shape"], (t, sh) => tenOf(t, (was, xs) => k.if(iSame(k.call(shapeSize, sh), alen(xs)), T(sh, xs),
    k.call(ABORT_OP, texts(k.lit("reshaped: a "), k.call(shapeText, was), k.lit(" tensor can't be read as "), k.call(shapeText, sh))))));
  // Step b: contraction over named pairs of axes (Einstein summation, as
  // numpy.einsum), a transpose by an axis order, and a trace.
  const tsum = k.def("tensor items added");
  k.define(tsum, k.fn(["items"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["item", "rest"], body: ([x, rest]) => k.call(ARITH.add, x, k.call(tsum, rest)) },
  ])));
  // Every index of a shape, row-major.
  const indicesOf = k.def("indices of");
  k.define(indicesOf, k.fn(["shape"], (sh) => k.match(sh, [
    { variant: NIL, names: [], body: () => k.call(CONS, k.x(NIL), k.x(NIL)) },
    { variant: CONS, names: ["length", "rest"], body: ([n, rest]) => k.let("later indices", k.call(indicesOf, rest), (laters) => k.call(flatMap, k.call(INT_OPS.range, n), k.fn(["i"], (i) =>
      k.call(map, laters, k.fn(["later"], (later) => k.call(CONS, i, later)))))) },
  ])));
  // Where an index known to fit is among the items.
  const rowMajor = k.def("row-major offset");
  k.define(rowMajor, k.fn(["shape", "index", "so far"], (sh, ix, acc) => k.match(sh, [
    { variant: NIL, names: [], body: () => acc },
    { variant: CONS, names: ["length", "rest"], body: ([n, rest]) => k.match(ix, [
      { variant: CONS, names: ["position", "later"], body: ([i, later]) => k.call(rowMajor, rest, later, iAdd(iMul(acc, n), i)) },
    ], acc) },
  ])));
  const itemFitting = (sh: Id, xs: Id, ix: Id) => first(k.call(ARRAY_OPS.at, xs, k.call(rowMajor, sh, ix, k.int(0))), k.lit(0));
  // Where x is in a list of Ints, or −1.
  const placeOf = k.def("place of axis");
  k.define(placeOf, k.fn(["axes", "axis", "from"], (as, x, i) => k.match(as, [
    { variant: NIL, names: [], body: () => k.int(-1) },
    { variant: CONS, names: ["first", "rest"], body: ([y, rest]) => k.if(iSame(y, x), i, k.call(placeOf, rest, x, iAdd(i, k.int(1)))) },
  ])));
  const axesBut = k.def("axes but");
  k.define(axesBut, k.fn(["axes", "taken"], (as, taken) => k.match(as, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["first", "rest"], body: ([y, rest]) => k.if(k.call(contains, taken, y), k.call(axesBut, rest, taken), k.call(CONS, y, k.call(axesBut, rest, taken))) },
  ])));
  const lengthsAt = (sh: Id, axes: Id) => k.call(map, axes, k.fn(["axis"], (p) => k.call(itemAt, sh, p, k.int(0))));
  const axesInRange = (axes: Id, r: Id) => k.call(allPass, axes, k.fn(["axis"], (p) => k.call(S.and, k.call(S.not, iLess(p, k.int(0))), iLess(p, r))));
  const axesOnce = k.def("axes once each");
  k.define(axesOnce, k.fn(["axes"], (as) => k.match(as, [
    { variant: NIL, names: [], body: () => k.true },
    { variant: CONS, names: ["first", "rest"], body: ([y, rest]) => k.call(S.and, k.call(S.not, k.call(contains, rest, y)), k.call(axesOnce, rest)) },
  ])));
  const once = (axes: Id) => k.call(axesOnce, axes);
  const firsts = (ps: Id) => k.call(map, ps, k.fn(["pair"], (pr) => entry(pr, (x) => x, ["a axis", "b axis"])));
  const seconds = (ps: Id) => k.call(map, ps, k.fn(["pair"], (pr) => entry(pr, (_x, y) => y, ["a axis", "b axis"])));
  // Each axis's stride among the items, row-major: the lengths after it
  // multiplied.
  const stridesOf = k.def("strides of");
  k.define(stridesOf, k.fn(["shape"], (sh) => k.match(sh, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["length", "rest"], body: ([, rest]) => k.call(CONS, k.call(shapeSize, rest), k.call(stridesOf, rest)) },
  ])));
  // An index's offset by the strides of its axes.
  const strided = k.def("strided offset");
  k.define(strided, k.fn(["index", "strides", "so far"], (ix, st, acc) => k.match(ix, [
    { variant: CONS, names: ["position", "later"], body: ([i, later]) => k.match(st, [
      { variant: CONS, names: ["stride", "rest"], body: ([sd, rest]) => k.call(strided, later, rest, iAdd(acc, iMul(i, sd))) },
    ], acc) },
  ], acc)));
  // The sum over the summed indices from the last down (as tensor items
  // added sums them, the first item outermost): item `a base` + its
  // offset of the first's items times the second's, each read in an array
  // (C302: an index list a product and `item at` on the items list a read
  // took 10 s for a 10 × 784 by 784 × 32 contraction).
  const contractionSum = k.def("contraction sum");
  k.define(contractionSum, k.fn(["a items", "b items", "a offsets", "b offsets", "a base", "b base", "at", "so far"], (xa, xb, ka, kb, ba, bb, j, acc) =>
    k.if(iLess(j, k.int(0)), acc,
      k.call(contractionSum, xa, xb, ka, kb, ba, bb, k.call(INT_OPS.sub, j, k.int(1)), k.call(ARITH.add, k.call(ARITH.mul,
        first(k.call(ARRAY_OPS.at, xa, iAdd(ba, first(k.call(ARRAY_OPS.at, ka, j), k.int(0)))), k.lit(0)),
        first(k.call(ARRAY_OPS.at, xb, iAdd(bb, first(k.call(ARRAY_OPS.at, kb, j), k.int(0)))), k.lit(0))), acc)))));
  // One pair of axes (a matrix product): the summed index's offsets are
  // its stride in each, so the sum steps by them, as a dot product does
  // (C302: the offsets read from arrays cost 8 times the product).
  // An item read on its own, so the C compiler's range check of the walk
  // (checked-once.ts) knows it: one check for the whole sum. (A read with
  // 0 past the end would be the same definition as a program's own, as
  // mnist's `at`, and take its place there.)
  const itemRead = k.def("item read");
  k.define(itemRead, k.fn(["items", "at"], (xa, i) => k.call(ARRAY_OPS.at, xa, i)));
  const stridedSum = k.def("strided contraction sum");
  // From the first summed index's items on, a stride at a time.
  k.define(stridedSum, k.fn(["a items", "b items", "a at", "b at", "a stride", "b stride", "left", "so far"], (xa, xb, ao, bo, sa, sb, n, acc) =>
    k.if(k.call(atMost, n, k.int(0)), acc,
      k.call(stridedSum, xa, xb, iAdd(ao, sa), iAdd(bo, sb), sa, sb, k.call(INT_OPS.sub, n, k.int(1)), k.call(ARITH.add, acc, k.call(ARITH.mul,
        k.call(itemRead, xa, ao), k.call(itemRead, xb, bo)))))));
  // One pair's products, every result item's sum (C306): result item r
  // starts at a's starts[r ÷ b's count] and b's starts[r mod it]. On its
  // own, so C can work several items' sums at once, each still added in
  // its order (c.ts stridedProductsC).
  const stridedProducts = k.def("strided products");
  k.define(stridedProducts, k.fn(["a items", "b items", "a starts", "b starts", "a stride", "b stride", "count"], (xs, ys, abs, bbs, sa1, sb1, n) =>
    k.let("b count", alen(bbs), (nb) =>
      k.call(ARRAY_OPS.of, k.call(map, k.call(INT_OPS.range, iMul(alen(abs), nb)), k.fn(["at"], (r) =>
        k.let("a base", first(k.call(ARRAY_OPS.at, abs, first(k.call(INT_OPS.quotient, r, nb), k.int(0))), k.int(0)), (ba) =>
        k.let("b base", first(k.call(ARRAY_OPS.at, bbs, first(k.call(INT_OPS.remainder, r, nb), k.int(0))), k.int(0)), (bb) =>
          first(k.call(stridedSum, xs, ys, ba, bb, sa1, sb1, n, k.lit(0)), k.lit(0))))))))));
  const contracted = def("contracted", ["first", "second", "pairs"], (a, b, ps) => tenOf(a, (sa, xs) => tenOf(b, (sb, ys) =>
    k.let("a axes", firsts(ps), (as) => k.let("b axes", seconds(ps), (bs) =>
      k.let("a rank", k.call(length, sa), (ra) => k.let("b rank", k.call(length, sb), (rb) =>
        k.if(k.call(S.and, k.call(S.and, axesInRange(as, ra), axesInRange(bs, rb)), k.call(S.and, k.call(S.and, once(as), once(bs)), k.equal(lengthsAt(sa, as), lengthsAt(sb, bs)))),
          k.let("a free", k.call(axesBut, k.call(INT_OPS.range, ra), as), (fa) => k.let("b free", k.call(axesBut, k.call(INT_OPS.range, rb), bs), (fb) =>
            k.let("shape", k.call(append, lengthsAt(sa, fa), lengthsAt(sb, fb)), (shape) => k.let("summed indices", k.call(indicesOf, lengthsAt(sa, as)), (sums) =>
              k.let("b starts", k.call(length, fa), (bStart) => k.let("a strides", k.call(stridesOf, sa), (sta) => k.let("b strides", k.call(stridesOf, sb), (stb) =>
              k.let("a offsets", k.call(ARRAY_OPS.of, k.call(map, sums, k.fn(["summed"], (kix) => k.call(strided, kix, lengthsAt(sta, as), k.int(0))))), (ka) =>
              k.let("b offsets", k.call(ARRAY_OPS.of, k.call(map, sums, k.fn(["summed"], (kix) => k.call(strided, kix, lengthsAt(stb, bs), k.int(0))))), (kb) =>
              k.let("last summed", k.call(INT_OPS.sub, k.call(length, sums), k.int(1)), (last) => T(shape,
              k.let("one pair", iSame(k.call(length, as), k.int(1)), (one) =>
              k.let("a step", k.call(itemAt, lengthsAt(sta, as), k.int(0), k.int(0)), (sa1) => k.let("b step", k.call(itemAt, lengthsAt(stb, bs), k.int(0), k.int(0)), (sb1) =>
              // Where each free index of a starts among a's items, and of b
              // among b's: result item r, row-major over a's free axes then
              // b's, starts at a's (r ÷ b's count) and b's (r mod it).
              k.let("a starts", k.call(ARRAY_OPS.of, k.call(map, k.call(indicesOf, lengthsAt(sa, fa)), k.fn(["at"], (ix) => k.call(strided, ix, lengthsAt(sta, fa), k.int(0))))), (abs) =>
              k.let("b starts", k.call(ARRAY_OPS.of, k.call(map, k.call(indicesOf, lengthsAt(sb, fb)), k.fn(["at"], (ix) => k.call(strided, ix, lengthsAt(stb, fb), k.int(0))))), (bbs) =>
              k.if(one, k.call(stridedProducts, xs, ys, abs, bbs, sa1, sb1, iAdd(last, k.int(1))),
              k.let("b count", alen(bbs), (nb) =>
              k.call(ARRAY_OPS.of, k.call(map, k.call(INT_OPS.range, iMul(alen(abs), nb)), k.fn(["at"], (r) =>
                k.let("a base", first(k.call(ARRAY_OPS.at, abs, first(k.call(INT_OPS.quotient, r, nb), k.int(0))), k.int(0)), (ba) =>
                k.let("b base", first(k.call(ARRAY_OPS.at, bbs, first(k.call(INT_OPS.remainder, r, nb), k.int(0))), k.int(0)), (bb) =>
                  k.call(contractionSum, xs, ys, ka, kb, ba, bb, last, k.lit(0))))))))))))))))))))))))),
          k.call(ABORT_OP, texts(k.lit("contracted: the pairs don't fit a "), k.call(shapeText, sa), k.lit(" tensor and a "), k.call(shapeText, sb), k.lit(" one: each pair needs an axis of each, of the same length, each axis in one pair at most")))))))))));
  // Axis order[k] of the tensor becomes axis k.
  const transposedBy = def("transposed by", ["tensor", "order"], (t, order) => tenOf(t, (sa, xs) => k.let("rank", k.call(length, sa), (r) =>
    k.if(k.call(S.and, iSame(k.call(length, order), r), k.call(S.and, axesInRange(order, r), once(order))),
      // Each new axis's stride among the items, each item read in an
      // array (as contracted reads them).
      k.let("shape", lengthsAt(sa, order), (shape) => k.let("moved strides", lengthsAt(k.call(stridesOf, sa), order), (st) =>
        T(shape, k.call(ARRAY_OPS.of, k.call(map, k.call(indicesOf, shape), k.fn(["at"], (nix) => first(k.call(ARRAY_OPS.at, xs, k.call(strided, nix, st, k.int(0))), k.lit(0)))))))),
      k.call(ABORT_OP, texts(k.lit("transposed by: the order doesn't name each axis of a "), k.call(shapeText, sa), k.lit(" tensor once")))))));
  // The slopes of contracted(a, b, pairs)'s inputs, for a pass back
  // (L285): given its result's slopes (its items, row-major), a's are
  // they contracted with b over b's free axes, and b's they contracted
  // with a over a's, each then put in its input's axis order. As arrays
  // of the input's items.
  const pairOf = (x: Id, y: Id) => k.call(PAIR_V, x, y);
  const contractedSlopes = (ofFirst: boolean) => def(ofFirst ? "contracted slopes of first" : "contracted slopes of second", ["first", "second", "pairs", "slopes"], (a, b, ps, ys) => tenOf(a, (sa) => tenOf(b, (sb) =>
    k.let("a axes", firsts(ps), (as) => k.let("b axes", seconds(ps), (bs) =>
      k.let("a free", k.call(axesBut, k.call(INT_OPS.range, k.call(length, sa)), as), (fa) => k.let("b free", k.call(axesBut, k.call(INT_OPS.range, k.call(length, sb)), bs), (fb) =>
        k.let("result slopes", T(k.call(append, lengthsAt(sa, fa), lengthsAt(sb, fb)), ys), (yb) => {
          // The result's slopes contracted with the other input over its
          // free axes; what is left of the other input's axes (paired
          // ones, in its order) stands for this input's partners.
          const [mine, other, mineAxes, otherAxes, mineFree, otherFree, mineShape, otherShape] = ofFirst ? [a, b, as, bs, fa, fb, sa, sb] : [b, a, bs, as, fb, fa, sb, sa];
          void mine;
          const start = ofFirst ? () => k.call(length, fa) : () => k.int(0);
          return k.let("pairs back", k.call(map, k.call(INT_OPS.range, k.call(length, otherFree)), k.fn(["i"], (i) => pairOf(iAdd(start(), i), k.call(itemAt, otherFree, i, k.int(0))))), (pb) =>
            k.let("axes", k.call(append, mineFree, k.call(map, k.call(axesBut, k.call(INT_OPS.range, k.call(length, otherShape)), otherFree), k.fn(["axis"], (y) => k.call(itemAt, mineAxes, k.call(placeOf, otherAxes, y, k.int(0)), k.int(0))))), (ax) =>
              tenOf(k.call(transposedBy, k.call(contracted, yb, other, pb), k.call(map, k.call(INT_OPS.range, k.call(length, mineShape)), k.fn(["axis"], (q) => k.call(placeOf, ax, q, k.int(0))))), (_sh, xs) => xs)));
        }))))))));
  const contractedSlopesOfFirst = contractedSlopes(true), contractedSlopesOfSecond = contractedSlopes(false);
  // The sum over the diagonal of two axes of the same length.
  const traced = def("traced", ["tensor", "first axis", "second axis"], (t, i, j) => tenOf(t, (sa, xs) => k.let("rank", k.call(length, sa), (r) =>
    k.let("both", k.call(CONS, i, k.call(CONS, j, k.x(NIL))), (ij) =>
    k.if(k.call(S.and, k.call(S.and, axesInRange(ij, r), once(ij)), iSame(k.call(itemAt, sa, i, k.int(0)), k.call(itemAt, sa, j, k.int(0)))),
      k.let("free", k.call(axesBut, k.call(INT_OPS.range, r), ij), (free) => k.let("shape", lengthsAt(sa, free), (shape) =>
        k.let("diagonal", k.call(INT_OPS.range, k.call(itemAt, sa, i, k.int(0))), (diag) =>
        T(shape, k.call(ARRAY_OPS.of, k.call(map, k.call(indicesOf, shape), k.fn(["at"], (rix) => k.call(tsum, k.call(map, diag, k.fn(["d"], (d) =>
          itemFitting(sa, xs, k.call(map, k.call(INT_OPS.range, r), k.fn(["axis"], (p) => k.if(k.call(contains, ij, p), d, k.call(itemAt, rix, k.call(placeOf, free, p, k.int(0)), k.int(0)))))))))))))))),
      k.call(ABORT_OP, texts(k.lit("traced: two different axes of the same length, of a "), k.call(shapeText, sa), k.lit(" tensor"))))))));
  // Step c (L51c): a Tensor of a Number has + − · −x item by item, for any
  // Number (one implementation with a type parameter, L219). Shapes that
  // differ stop the program, naming both, as an overflow stops (Ersagun's
  // choice, 2026-11-03): Arithmetic's operations are pure, so not abort.
  const itemByItem = (what: string, op: Id) => def(`tensor ${what}`, ["first", "second"], (a, b) => tenOf(a, (sa, xs) => tenOf(b, (sb, ys) =>
    k.if(k.equal(sa, sb),
      T(sa, k.call(ARRAY_OPS.of, k.call(map, k.call(INT_OPS.range, alen(xs)), k.fn(["i"], (i) => k.call(op, first(k.call(ARRAY_OPS.at, xs, i), k.lit(0)), first(k.call(ARRAY_OPS.at, ys, i), k.lit(0))))))),
      k.call(S.stop, texts(k.lit(`tensor ${what}: a `), k.call(shapeText, sa), k.lit(" tensor and a "), k.call(shapeText, sb), k.lit(" one")))))));
  const tensorAdd = itemByItem("sum", ARITH.add), tensorSub = itemByItem("difference", ARITH.sub), tensorMul = itemByItem("product item by item", ARITH.mul);
  const tensorNeg = def("tensor negated", ["tensor"], (t) => tenOf(t, (sh, xs) => T(sh, k.call(ARRAY_OPS.of, k.call(map, arrayItems(xs), k.fn(["x"], (x) => k.call(ARITH.neg, x)))))));
  arithmetics.push(impl("arithmetic at tensor", ARITHMETIC_V, [tensorAdd, tensorSub, tensorMul, tensorNeg]));
  // State (L16, std.ts's State): with state(initial, action) runs the
  // action with get state and put state answered, and gives its value and
  // the last state. Each case answers with a function of the state so far
  // and hands the rest the next one.
  const withState = def("with state", ["initial", "action"], (init, a) => k.call(k.handle(k.call(a), [
    { variant: STATE_OPS.get, names: ["rest"], body: ([rest]) => k.fn(["state"], (st) => k.call(k.call(rest, st), st)) },
    { variant: STATE_OPS.put, names: ["value", "rest"], body: ([v, rest]) => k.fn(["state"], () => k.call(k.call(rest, k.unitValue), v)) },
  ], ["value", (v) => k.fn(["state"], (st) => P(v, st))]), init));
  // A file kept open while a body runs (L213c, RESOURCES-2026-11-03.md):
  // the first resource, a handler and never a value. next line and write
  // line inside the body read the file's lines from its start and add
  // lines at its end; the release closes it once, however the body ends
  // (finished, an Abort, a with fuel running out).
  const withOpenFile = def("with open file", ["path", "body"], (p, body) => k.match(k.call(FILE_OPS.open, p), [
    { variant: NONE, names: [], body: () => k.call(ABORT_OP, texts(k.lit("with open file: can't open "), p)) },
    { variant: SOME, names: ["file"], body: ([f]) => k.handle(k.call(body), [
      { variant: NEXT_LINE_OP, names: [], body: () => k.call(FILE_OPS.line, f) },
      { variant: WRITE_LINE_OP, names: ["text"], body: ([t]) => k.if(k.call(FILE_OPS.addLine, f, t), k.unitValue, k.call(ABORT_OP, texts(k.lit("with open file: can't write to "), p))) },
      { variant: NEXT_BYTES_OP, names: ["count"], body: ([n]) => k.call(FILE_OPS.bytes, f, n) },
      { variant: ADD_BYTES_OP, names: ["bytes"], body: ([b]) => k.if(k.call(FILE_OPS.addBytes, f, b), k.unitValue, k.call(ABORT_OP, texts(k.lit("with open file: can't write to "), p))) },
    ], undefined, () => k.call(FILE_OPS.close, f)) },
  ]));
  const changeState = def("change state", ["f"], (f) => k.call(STATE_OPS.put, k.call(f, k.call(STATE_OPS.get))));
  // A pipeline (L64, std.ts's Send and Receive): `piped` runs the consumer
  // with the producer's steps over Send (steps.ts, L421) as its handler's
  // state; each receive takes the item the producer stopped at and runs it
  // on to its next send, or gives none once it is done.
  const sendSteps = stepsOf(k, SEND, stdNames);
  const piped = def("piped", ["producer", "consumer"], (pr, co) => k.call(k.handle(k.call(co), [
    { variant: PIPE_OPS.receive, names: ["rest"], body: ([rest]) => k.fn(["pipe"], (p) => k.match(p, [
      { variant: sendSteps.v[PIPE_OPS.send], names: ["item", "more"], body: ([x, more]) => k.call(k.call(rest, k.call(SOME, x)), k.call(more, k.unitValue)) },
      { variant: sendSteps.done, names: ["value"], body: () => k.call(k.call(rest, k.x(NONE)), p) },
    ])) },
  ], ["value", (v) => k.fn(["pipe"], () => v)]), k.call(sendSteps.steps, pr)));
  const matrixHelpers = [tensorAdd, tensorSub, tensorMul, tensorNeg];
  // The three set operations: one walk down both sorted lists at once,
  // keeping what each wants from the smaller head, the shape of merge
  // sorted.
  const both = (name: string, keepLeft: boolean, keepBoth: boolean, keepRight: boolean) => {
    const d = k.def(name);
    k.define(d, k.fn(["xs", "ys"], (xs, ys) => k.match(xs, [
      { variant: NIL, names: [], body: () => (keepRight ? ys : k.x(NIL)) },
      { variant: CONS, names: ["x", "xs rest"], body: ([x, xr]) => k.match(ys, [
        { variant: NIL, names: [], body: () => (keepLeft ? xs : k.x(NIL)) },
        { variant: CONS, names: ["y", "ys rest"], body: ([y, yr]) => byOrder(x, y,
          () => { const r = k.call(d, xr, ys); return keepLeft ? k.call(CONS, x, r) : r; },
          () => { const r = k.call(d, xr, yr); return keepBoth ? k.call(CONS, x, r) : r; },
          () => { const r = k.call(d, xs, yr); return keepRight ? k.call(CONS, y, r) : r; }) },
      ]) },
    ])));
    return d;
  };
  const unionItems = both("union of items", true, true, true);
  const interItems = both("intersection of items", false, true, false);
  const diffItems = both("difference of items", true, false, false);
  const setOp = (name: string, f: Id) => def(name, ["a", "b"], (a, b) => itemsOf(a, (xs) => itemsOf(b, (ys) => k.call(SET_V, k.call(f, xs, ys)), "items₂")));
  const union = setOp("set union", unionItems);
  const intersection = setOp("set intersection", interItems);
  const difference = setOp("set difference", diffItems);
  // The least set holding start and closed under more, inside universe
  // (L237): each round adds what more gives of the items the last round
  // added (only those, as semi-naive Datalog does) that universe has and
  // the set hasn't yet. Every round but the last adds an item of universe,
  // so it ends within set size(universe) rounds: `left` counts them down to
  // 0 (counting.ts), and it is total with no Diverge.
  const growRounds = k.def("grow rounds");
  k.define(growRounds, k.fn(["left", "universe", "more", "set", "newest"], (left, uni, more, seen, newest) =>
    k.if(k.call(INT_OPS.less, k.int(0), left),
      k.let("found", k.call(difference, k.call(intersection, k.fold(k.call(items, newest), [
        { variant: NIL, names: [], body: () => k.x(emptySet) },
        { variant: CONS, names: ["item", "rest"], results: [null, "found of rest"], body: ([x], [, r]) => k.call(union, r!, k.call(asSet, k.call(more, x))) },
      ]), uni), seen), (found) =>
        k.if(k.equal(k.call(setSize, found), k.int(0)), seen, k.call(growRounds, k.call(INT_OPS.sub, left, k.int(1)), uni, more, k.call(union, seen, found), found))),
      seen)));
  const grow = def("grow", ["universe", "start", "more"], (uni, start, more) => k.call(growRounds, k.call(setSize, uni), uni, more, start, start));

  // Fixed points of a contraction (L239, FIXPOINT.md): a list of Float64s
  // x with step(x) within tolerance of x, the sum of the differences of
  // its parts (the L1 norm, in which a step of PageRank or of a Markov
  // chain shrinks by its damping). Banach: if each step shrinks by q < 1, then
  // after a step of size d the fixed point is within d · q / (1 − q), and
  // a step of size d₀ is followed by one at most d₀ · qᵏ after k more, so
  // the rounds needed are counted before they run. `settled` reads q off
  // its first rounds (the largest ratio of consecutive step sizes),
  // with a margin: half way from the largest to 1, since one step can
  // shrink by less than its first ones did (PageRank's 0.71, 0.85 later).
  // `settled by` is given it. A later step that shrinks by less than q is
  // no answer (Choice), as is q ≥ 1: it never runs on, so no Diverge.
  const stepSize = k.def("step size");
  k.define(stepSize, k.fn(["from", "to"], (a, b) => k.fold(k.call(zipped, a, b), [
    { variant: NIL, names: [], body: () => k.lit(0) },
    { variant: CONS, names: ["pair", "rest"], results: [null, "size of rest"], body: ([pr], [, r]) => k.match(pr, [
      { variant: PAIR_V, names: ["x", "y"], body: ([x, y]) => n.add(k.call(S.abs, n.sub(x, y)), r!) },
    ]) },
  ])));
  // The rounds after a step of size d until d · qᵏ · q / (1 − q) ≤ tolerance, and two more for rounding.
  const roundsNeeded = k.def("rounds needed");
  k.define(roundsNeeded, k.fn(["rate", "size", "tolerance"], (q, d, tol) =>
    k.if(k.call(S.less, q, k.lit(1e-12)), k.int(2),
      k.let("rounds", k.call(S.floor, n.div(k.call(B.log, n.div(n.mul(tol, n.sub(k.lit(1), q)), n.mul(d, q))), k.call(B.log, q))), (m) =>
        k.call(INT_OPS.add, k.call(INT_OPS.wholePart, k.if(k.call(S.less, m, k.lit(0)), k.lit(0), m)), k.int(2))))));
  const settledRounds = k.def("settled rounds");
  k.define(settledRounds, k.fn(["left", "step", "rate", "tolerance", "x", "size"], (left, step, q, tol, x, d) =>
    k.if(k.call(INT_OPS.less, k.int(0), left),
      k.let("next", k.call(step, x), (nx) => k.let("next size", k.call(stepSize, x, nx), (d2) =>
        // A millionth of slack for rounding: a step that shrinks by exactly q measures a hair over.
        k.if(k.call(S.less, n.mul(n.mul(q, k.lit(1.000001)), d), d2), k.call(S.fail),
          k.if(k.call(S.not, k.call(S.less, n.mul(tol, n.sub(k.lit(1), q)), n.mul(d2, q))), nx,
            k.call(settledRounds, k.call(INT_OPS.sub, left, k.int(1)), step, q, tol, nx, d2))))),
      k.call(S.fail))));
  // Rounds from a step of size d at rate q: done already, or counted.
  const settledFrom = (step: Id, q: Id, tol: Id, x: Id, d: Id) =>
    k.if(k.call(S.not, k.call(S.less, n.mul(tol, n.sub(k.lit(1), q)), n.mul(d, q))), x,
      k.call(settledRounds, k.call(roundsNeeded, q, d, tol), step, q, tol, x, d));
  // Its first rounds: the rate is the largest ratio of consecutive step sizes seen.
  const settlingRounds = k.def("settling rounds");
  k.define(settlingRounds, k.fn(["left", "step", "tolerance", "x", "size", "rate"], (left, step, tol, x, d, q) =>
    k.if(k.equal(d, k.lit(0)), x,
      k.if(k.call(INT_OPS.less, k.int(0), left),
        k.let("next", k.call(step, x), (nx) => k.let("next size", k.call(stepSize, x, nx), (d2) =>
          k.let("ratio", n.div(d2, d), (r) =>
            k.call(settlingRounds, k.call(INT_OPS.sub, left, k.int(1)), step, tol, nx, d2, k.if(k.call(S.less, q, r), r, q))))),
        k.if(k.call(S.less, q, k.lit(1)), k.let("margin", n.mul(k.lit(0.5), n.add(q, k.lit(1))), (m) => settledFrom(step, m, tol, x, d)), k.call(S.fail))))));
  const settled = def("settled", ["start", "step", "tolerance"], (start, step, tol) =>
    k.let("first", k.call(step, start), (x1) => k.call(settlingRounds, k.int(4), step, tol, x1, k.call(stepSize, start, x1), k.lit(0))));
  const settledBy = def("settled by", ["start", "step", "rate", "tolerance"], (start, step, q, tol) =>
    k.if(k.and(k.call(S.not, k.call(S.less, q, k.lit(0))), k.call(S.less, q, k.lit(1))),
      k.let("first", k.call(step, start), (x1) => k.let("size", k.call(stepSize, start, x1), (d) =>
        k.if(k.equal(d, k.lit(0)), x1, settledFrom(step, q, tol, x1, d)))),
      k.call(S.fail)));

  // Errors as data (L67): `attempt` runs an action and keeps its answer or
  // its Abort as an Outcome, the way `optional` keeps a Choice; `value or
  // abort` is the Abort again, the way `value of` is the Choice. Rust's
  // Result and `?` are the influence.
  const attempt = k.def("attempt");
  k.define(attempt, k.fn(["action"], (action) => k.handle(k.call(OUTCOME_V.done, k.call(action)), [
    { variant: ABORT_OP, names: ["reason"], body: ([why]) => k.call(OUTCOME_V.refused, why) },
  ])));
  const valueOrAbort = k.def("value or abort");
  k.define(valueOrAbort, k.fn(["outcome"], (o) => k.match(o, [
    { variant: OUTCOME_V.done, names: ["value"], body: ([v]) => v },
    { variant: OUTCOME_V.refused, names: ["reason"], body: ([why]) => k.call(ABORT_OP, why) },
  ])));

  // Waiting for several things at once (BACKLOG L71b, ANSWERED-LATER.md
  // "Typing await and together"). together runs each action until it
  // awaits a ticket, parks its rest as a thunk that awaits that ticket
  // again (so every parked branch has one type, whatever its ticket's), and
  // asks outward which parked ticket is ready first: the world (L71c), or a
  // handler such as a test's. Prior art: Promise.all and Promise.race
  // (JavaScript), Trio's nursery and OCaml 5's Eio fibers, here a handler
  // written in the language.
  const ticketId = k.def("ticket id");
  k.define(ticketId, k.fn(["ticket"], (t) => k.match(t, [
    { variant: TICKET_V.ticket, names: ["number"], body: ([n]) => k.call(TICKET_V.ticket, n) },
    { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms]) => k.call(TICKET_V.timer, ms, k.unitValue) },
    { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: ([ts]) => k.call(TICKET_V.firstReady, ts, k.fn(["i"], () => k.unitValue)) },
    { variant: TICKET_V.at, names: ["time", "value"], body: ([at]) => k.call(TICKET_V.at, at, k.unitValue) },
  ])));
  const anyOf = k.def("any of");
  k.define(anyOf, k.fn(["tickets"], (ts) => k.call(TICKET_V.firstReady, ts, k.fn(["i"], (i) => i))));
  // When a ticket is ready is known without asking the world when every
  // ticket in it is one `at` a time (a simulated world's timers): the
  // first ready of several is then the earliest of theirs. A branch that
  // parks on such a first ready of several is kept as a ticket `at` that
  // time (I752c), so each await after weighs it once, not every ticket
  // inside it again (quorum's clients each wait on every replica and a
  // timeout, inside a together of all the clients). Which is ready first,
  // and which tie, is the same; going on, the branch awaits its own ticket.
  const knownTime = k.def("known ready time");
  const soonestKnown = k.def("soonest known");
  k.define(soonestKnown, k.fn(["tickets", "best"], (ts, best) => k.match(ts, [
    { variant: NIL, names: [], body: () => k.call(SOME, best) },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => k.match(k.call(knownTime, t), [
      { variant: NONE, names: [], body: () => k.x(NONE) },
      { variant: SOME, names: ["time"], body: ([at]) => k.call(soonestKnown, others, k.if(k.call(S.less, at, best), at, best)) },
    ]) },
  ])));
  k.define(knownTime, k.fn(["ticket"], (t) => k.match(t, [
    { variant: TICKET_V.at, names: ["time", "value"], body: ([at]) => k.call(SOME, at) },
    { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: ([ts]) => k.match(ts, [
      { variant: NIL, names: [], body: () => k.x(NONE) },
      { variant: CONS, names: ["ticket", "others"], body: ([first, others]) => k.match(k.call(knownTime, first), [
        { variant: NONE, names: [], body: () => k.x(NONE) },
        { variant: SOME, names: ["time"], body: ([at]) => k.call(soonestKnown, others, at) },
      ]) },
    ]) },
    { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: () => k.x(NONE) },
    { variant: TICKET_V.ticket, names: ["number"], body: () => k.x(NONE) },
  ])));
  const parkedAs = k.def("parked as");
  k.define(parkedAs, k.fn(["ticket"], (t) => k.match(t, [
    { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: () => k.match(k.call(knownTime, k.call(ticketId, t)), [
      { variant: NONE, names: [], body: () => k.call(ticketId, t) },
      { variant: SOME, names: ["time"], body: ([at]) => k.call(TICKET_V.at, at, k.unitValue) },
    ]) },
  ], k.call(ticketId, t))));
  const startBranch = k.def("start branch");
  k.define(startBranch, k.fn(["action"], (a) => k.handle(k.call(a), [
    // A timer, counted from when it is awaited, is started here, so the
    // branch's rest awaits that one again and not a new timer from when
    // it resumes (I507: two waits of 10 and 5 ms ended at 10 and 15).
    { variant: AWAIT_OP, names: ["ticket", "rest"], body: ([t, rest]) => k.match(t, [
      { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms, v]) => k.let("started", k.call(START_TIMER_OP, ms), (s) =>
        k.call(BRANCH_V.parked, k.call(ticketId, s), k.thunk(() => k.call(rest, k.seq(k.call(AWAIT_OP, s), v))))) },
    ], k.call(BRANCH_V.parked, k.call(parkedAs, t), k.thunk(() => k.call(rest, k.call(AWAIT_OP, t))))) },
    // Starting a timer is answered outward, and the branch goes on at once.
    { variant: START_TIMER_OP, names: ["milliseconds", "rest"], body: ([ms, rest]) => k.call(rest, k.call(START_TIMER_OP, ms)) },
  ], ["value", (v) => k.call(BRANCH_V.done, v)])));
  const waiting = k.def("waiting tickets");
  k.define(waiting, k.fn(["branches"], (bs) => k.fold(bs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["branch", "rest"], results: [null, "waiting in rest"], body: ([b], [, r]) => k.match(b, [
      { variant: BRANCH_V.done, names: ["value"], body: () => r! },
      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: ([t]) => k.call(CONS, t, r!) },
    ]) },
  ])));
  const goOn = k.def("go on with");
  k.define(goOn, k.fn(["branches", "i"], (bs, i) => k.match(bs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["branch", "others"], body: ([b, others]) => k.match(b, [
      { variant: BRANCH_V.done, names: ["value"], body: () => k.call(CONS, b, k.call(goOn, others, i)) },
      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: ([, resume]) => k.if(k.equal(i, k.int(0)),
        k.call(CONS, k.call(resume), others),
        k.call(CONS, b, k.call(goOn, others, k.call(INT_OPS.sub, i, k.int(1))))) },
    ]) },
  ])));
  const finished = k.def("finished values");
  k.define(finished, k.fn(["branches"], (bs) => k.fold(bs, [
    { variant: NIL, names: [], body: () => NIL },
    { variant: CONS, names: ["branch", "rest"], results: [null, "values in rest"], body: ([b], [, r]) => k.match(b, [
      { variant: BRANCH_V.done, names: ["value"], body: ([v]) => k.call(CONS, v, r!) },
      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: () => r! },
    ]) },
  ])));
  const settle = k.def("settle");
  k.define(settle, k.fn(["branches"], (bs) => k.match(k.call(waiting, bs), [
    { variant: NIL, names: [], body: () => k.call(finished, bs) },
    { variant: CONS, names: ["first", "more"], body: ([f, m]) => k.call(settle, k.call(goOn, bs, k.call(AWAIT_OP, k.call(anyOf, k.call(CONS, f, m))))) },
  ])));
  // I752d: while every parked branch waits on a ticket `at` a known time
  // (I752c), together keeps them in a list sorted by (time, position), so
  // each await looks at the soonest and those tied with it, not every
  // branch: it awaits the first ready of just those, in their order, so
  // the world sees the same time and the same ties and picks the same one.
  // A branch that parks on any other ticket sends the rest back to settle.
  // Lists, not a Map: a Map here made every compiled program with a
  // together choose the Map's representation and check it again (#4351).
  const readyBefore = k.def("ready before");
  k.define(readyBefore, k.fn(["time", "position", "other time", "other position"], (t, p, t2, p2) =>
    k.call(S.or, k.call(S.less, t, t2), k.and(k.equal(t, t2), k.call(INT_OPS.less, p, p2)))));
  const readyInsert = k.def("ready insert");
  k.define(readyInsert, k.fn(["ready", "time", "position", "resume"], (ready, t, p, r) => k.match(ready, [
    { variant: NIL, names: [], body: () => k.call(CONS, P(P(t, p), r), k.x(NIL)) },
    { variant: CONS, names: ["entry", "others"], body: ([e, others]) => k.match(e, [
      { variant: PAIR_V, names: ["key", "its resume"], body: ([key]) => k.match(key, [
        { variant: PAIR_V, names: ["its time", "its position"], body: ([t2, p2]) => k.if(k.call(readyBefore, t, p, t2, p2),
          k.call(CONS, P(P(t, p), r), ready),
          k.call(CONS, e, k.call(readyInsert, others, t, p, r))) },
      ]) },
    ]) },
  ])));
  const readyIndex = k.def("ready index");
  k.define(readyIndex, k.fn(["branches", "position", "ready"], (bs, pos, ready) => k.match(bs, [
    { variant: NIL, names: [], body: () => k.call(SOME, ready) },
    { variant: CONS, names: ["branch", "others"], body: ([b, others]) => k.let("next", k.call(INT_OPS.add, pos, k.int(1)), (nx) => k.match(b, [
      { variant: BRANCH_V.done, names: ["value"], body: () => k.call(readyIndex, others, nx, ready) },
      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: ([t, resume]) => k.match(t, [
        { variant: TICKET_V.at, names: ["time", "value"], body: ([at]) => k.call(readyIndex, others, nx, k.call(readyInsert, ready, at, pos, resume)) },
      ], k.x(NONE)) },
    ])) },
  ])));
  // The (position, resume) of the branches ready at this time, taken off
  // the front, last first.
  const takeTied = k.def("take tied");
  k.define(takeTied, k.fn(["ready", "time", "taken"], (ready, time, taken) => k.match(ready, [
    { variant: NIL, names: [], body: () => P(ready, taken) },
    { variant: CONS, names: ["entry", "others"], body: ([e, others]) => k.match(e, [
      { variant: PAIR_V, names: ["key", "resume"], body: ([key, resume]) => k.match(key, [
        { variant: PAIR_V, names: ["at", "position"], body: ([at, pos]) => k.if(k.equal(at, time),
          k.call(takeTied, others, time, k.call(CONS, P(pos, resume), taken)),
          P(ready, taken)) },
      ]) },
    ]) },
  ])));
  // The tied branches but the one going on, back in the list: in front
  // of it as they are, in order, since they were the soonest and the
  // first of those tied (not each put in again, a walk of the list each:
  // I847, 400 clients tied by the 80 took 1 s on compiled JavaScript).
  const putBack = k.def("put back");
  k.define(putBack, k.fn(["ready", "time", "tied", "but"], (ready, time, ps, but) => k.match(ps, [
    { variant: NIL, names: [], body: () => ready },
    { variant: CONS, names: ["tied branch", "others"], body: ([pr, others]) => k.match(pr, [
      { variant: PAIR_V, names: ["position", "resume"], body: ([p, resume]) => k.if(k.equal(p, but),
        k.call(putBack, ready, time, others, but),
        k.call(CONS, P(P(time, p), resume), k.call(putBack, ready, time, others, but))) },
    ]) },
  ])));
  // The i-th of a list that has one (the world answers a position among
  // the tickets it was given).
  const pickedOf = k.def("picked of");
  k.define(pickedOf, k.fn(["head", "rest", "i"], (h, rest, i) => k.if(k.equal(i, k.int(0)), h, k.match(rest, [
    { variant: NIL, names: [], body: () => h },
    { variant: CONS, names: ["next", "others"], body: ([nx, others]) => k.call(pickedOf, nx, others, k.call(INT_OPS.sub, i, k.int(1))) },
  ]))));
  // The branches with the one at a position put in its place.
  const branchAt = k.def("branch replaced");
  k.define(branchAt, k.fn(["branches", "position", "branch"], (bs, p, b) => k.match(bs, [
    { variant: NIL, names: [], body: () => bs },
    { variant: CONS, names: ["first", "others"], body: ([f, others]) => k.if(k.equal(p, k.int(0)),
      k.call(CONS, b, others),
      k.call(CONS, f, k.call(branchAt, others, k.call(INT_OPS.sub, p, k.int(1)), b))) },
  ])));
  const settleReady = k.def("settle ready");
  k.define(settleReady, k.fn(["kept", "ready"], (kept, ready) => k.match(ready, [
    { variant: NIL, names: [], body: () => k.call(finished, kept) },
    { variant: CONS, names: ["soonest", "later"], body: ([e]) => k.match(e, [
      { variant: PAIR_V, names: ["key", "resume"], body: ([key]) => k.match(key, [
        { variant: PAIR_V, names: ["time", "position"], body: ([time]) => k.match(k.call(takeTied, ready, time, NIL), [
          { variant: PAIR_V, names: ["rest", "tied last first"], body: ([rest, last]) => k.match(k.call(reverse, last), [
            { variant: CONS, names: ["first tied", "more tied"], body: ([f, more]) => k.let("tied", k.call(CONS, f, more), (tied) =>
              k.let("i", k.call(AWAIT_OP, k.call(anyOf, k.call(map, tied, k.fn(["p"], () => k.call(TICKET_V.at, time, k.unitValue))))), (i) =>
                k.match(k.call(pickedOf, f, more, i), [
                  { variant: PAIR_V, names: ["position", "resume"], body: ([p, resume]) => k.let("others", k.call(putBack, rest, time, tied, p), (others) =>
                    k.let("went on", k.call(resume), (b) => k.let("now kept", k.call(branchAt, kept, p, b), (nk) => k.match(b, [
                      { variant: BRANCH_V.done, names: ["value"], body: () => k.call(settleReady, nk, others) },
                      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: ([t, r2]) => k.match(t, [
                        { variant: TICKET_V.at, names: ["time", "value"], body: ([at]) => k.call(settleReady, nk, k.call(readyInsert, others, at, p, r2)) },
                      ], k.call(settle, nk)) },
                    ])))) },
                ]))) },
          ], k.call(finished, kept)) },
        ]) },
      ]) },
    ]) },
  ])));
  const together = k.def("together");
  k.define(together, k.fn(["actions"], (as) => k.let("branches", k.call(map, as, startBranch), (bs) =>
    k.match(k.call(readyIndex, bs, k.int(0), k.x(NIL)), [
      { variant: SOME, names: ["ready"], body: ([ready]) => k.call(settleReady, bs, ready) },
    ], k.call(settle, bs)))));
  // race and within (L71c): the first action to finish wins; the others
  // stay parked and are dropped, which is all cancelling them takes.
  const firstDone = k.def("first done");
  k.define(firstDone, k.fn(["branches"], (bs) => k.match(bs, [
    { variant: NIL, names: [], body: () => k.x(NONE) },
    { variant: CONS, names: ["branch", "others"], body: ([b, others]) => k.match(b, [
      { variant: BRANCH_V.done, names: ["value"], body: ([v]) => k.call(SOME, v) },
      { variant: BRANCH_V.parked, names: ["ticket", "resume"], body: () => k.call(firstDone, others) },
    ]) },
  ])));
  const raceSettle = k.def("race settle");
  k.define(raceSettle, k.fn(["branches"], (bs) => k.match(k.call(firstDone, bs), [
    { variant: SOME, names: ["value"], body: ([v]) => v },
    { variant: NONE, names: [], body: () => k.call(raceSettle, k.call(goOn, bs, k.call(AWAIT_OP, k.call(anyOf, k.call(waiting, bs))))) },
  ])));
  const race = k.def("race");
  k.define(race, k.fn(["actions"], (as) => k.call(raceSettle, k.call(map, as, startBranch))));
  const within = k.def("within");
  k.define(within, k.fn(["milliseconds", "action"], (ms, a) => k.let("timer", k.call(START_TIMER_OP, ms), (t) =>
    k.call(race, k.list(
      k.thunk(() => k.call(SOME, k.call(a))),
      k.thunk(() => k.seq(k.call(AWAIT_OP, t), k.x(NONE))),
    )))));
  // A simulated world for tests (L63, LANGUAGE-NEEDS Part 1 "Deterministic
  // testing"): `simulated(seed, action)` answers Await from a virtual clock
  // that starts at 0, so no pause is real, and when several tickets are
  // ready at the same moment it picks one with Random, seeded by `seed`
  // like the action's own random numbers. Time's `now` reads the same
  // clock and Wait's `wait` moves it (L138). A schedule is then a seed: the
  // same every run, and another seed tries another order. The clock is
  // passed along as the rests resume (a handler's state, the
  // parameter-passing handlers of Plotkin and Pretnar), and a timer it
  // starts is a ticket `at` its deadline. Prior art: FoundationDB's
  // deterministic simulation (Will Wilson, 2014), tokio's paused clock.
  // Each await of the first ready of several tickets looks at every
  // ticket once (I752): the earliest time and the positions tied at it in
  // one pass, building no list of times.
  const readyAt = k.def("ready at");
  const soonestFrom = k.def("soonest from");
  k.define(soonestFrom, k.fn(["tickets", "now", "best"], (ts, now, best) => k.match(ts, [
    { variant: NIL, names: [], body: () => best },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => k.let("at", k.call(readyAt, t, now), (at) =>
      k.call(soonestFrom, others, now, k.if(k.call(S.less, at, best), at, best))) },
  ])));
  const earliest = k.def("earliest");
  k.define(earliest, k.fn(["tickets", "now"], (ts, now) => k.match(ts, [
    { variant: NIL, names: [], body: () => k.call(ABORT_OP, k.lit("any of no tickets is never ready")) },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => k.call(soonestFrom, others, now, k.call(readyAt, t, now)) },
  ])));
  const foreign = () => k.call(ABORT_OP, k.lit("a ticket from another world, awaited in a simulated one"));
  k.define(readyAt, k.fn(["ticket", "now"], (t, now) => k.match(t, [
    { variant: TICKET_V.ticket, names: ["number"], body: foreign },
    { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms]) => k.call(B.add, now, ms) },
    { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: ([ts]) => k.call(earliest, ts, now) },
    { variant: TICKET_V.at, names: ["time", "value"], body: ([at]) => at },
  ])));
  // The earliest time and the positions tied at it, last first.
  const tiedAt = k.def("tied soonest");
  k.define(tiedAt, k.fn(["tickets", "now", "position", "best", "tied"], (ts, now, i, best, tied) => k.match(ts, [
    { variant: NIL, names: [], body: () => k.call(PAIR_V, best, tied) },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => k.let("at", k.call(readyAt, t, now), (at) => k.let("next", k.call(INT_OPS.add, i, k.int(1)), (nx) =>
      k.if(k.call(S.less, at, best), k.call(tiedAt, others, now, nx, at, k.call(CONS, i, NIL)),
        k.if(k.equal(at, best), k.call(tiedAt, others, now, nx, best, k.call(CONS, i, tied)),
          k.call(tiedAt, others, now, nx, best, tied))))) },
  ])));
  const tiedFirst = (ts: Id, now: Id) => k.match(ts, [
    { variant: NIL, names: [], body: () => k.call(ABORT_OP, k.lit("any of no tickets is never ready")) },
    { variant: CONS, names: ["ticket", "others"], body: ([t, others]) => k.call(tiedAt, others, now, k.int(1), k.call(readyAt, t, now), k.call(CONS, k.int(0), NIL)) },
  ]);
  // The one at x · count, x in [0, 1): each as likely.
  const pickAt = k.def("pick at");
  k.define(pickAt, k.fn(["positions", "x"], (ps, x) => k.match(ps, [
    { variant: NIL, names: [], body: () => k.call(ABORT_OP, k.lit("nothing to pick from")) },
    { variant: CONS, names: ["position", "others"], body: ([p, others]) => k.match(others, [
      { variant: NIL, names: [], body: () => p },
      { variant: CONS, names: ["next", "rest"], body: () => k.if(k.call(S.less, x, k.lit(1)), p, k.call(pickAt, others, k.call(B.sub, x, k.lit(1)))) },
    ]) },
  ])));
  const later = (now: Id, at: Id) => k.if(k.call(S.less, at, now), now, at);
  // The schedule's own random numbers (L142), apart from the action's, so
  // an action that draws one more number keeps the schedule its seed
  // names: Park and Miller's minimal standard generator (CACM 1988), a
  // state in 1 … 2³¹ − 2 multiplied by 16807 modulo 2³¹ − 1, exact in a
  // Float64. Kept by the simulated world beside its clock.
  const M31 = 2147483647;
  const modM = (of: Id) => k.let("x", of, (x) => k.let("r", k.call(B.sub, x, k.call(B.mul, k.call(S.floor, k.call(B.mul, x, k.lit(1 / M31))), k.lit(M31))), (r) =>
    k.if(k.call(S.less, r, k.lit(0)), k.call(B.add, r, k.lit(M31)), k.if(k.call(S.less, r, k.lit(M31)), r, k.call(B.sub, r, k.lit(M31))))));
  const nextDraw = k.def("next schedule draw");
  k.define(nextDraw, k.fn(["state"], (st) => modM(k.call(B.mul, st, k.lit(16807)))));
  const firstDraw = k.def("first schedule draw");
  // A state from the seed, three steps on, so small seeds don't start
  // near 0.
  const step = (x: Id) => k.call(nextDraw, x);
  k.define(firstDraw, k.fn(["seed"], (seed) => step(step(step(k.call(B.add, k.lit(1), k.let("m", modM(k.call(S.abs, k.call(S.floor, seed))), (m) =>
    k.if(k.call(S.less, m, k.lit(M31 - 1)), m, k.lit(0)))))))));
  const simulatedWorld = k.def("simulated world");
  k.define(simulatedWorld, k.fn(["action"], (a) => k.handle(k.call(a), [
    { variant: START_TIMER_OP, names: ["milliseconds", "rest"], body: ([ms, rest]) => k.fn(["now", "schedule"], (now, sch) =>
      k.call(k.call(rest, k.call(TICKET_V.at, k.call(B.add, now, ms), k.unitValue)), now, sch)) },
    { variant: AWAIT_OP, names: ["ticket", "rest"], body: ([t, rest]) => k.fn(["now", "schedule"], (now, sch) => k.match(t, [
      { variant: TICKET_V.timer, names: ["milliseconds", "value"], body: ([ms, v]) => k.call(k.call(rest, v), k.call(B.add, now, ms), sch) },
      { variant: TICKET_V.at, names: ["time", "value"], body: ([at, v]) => k.call(k.call(rest, v), later(now, at), sch) },
      { variant: TICKET_V.firstReady, names: ["tickets", "which"], body: ([ts, which]) => k.match(tiedFirst(ts, now), [
        { variant: PAIR_V, names: ["soonest", "tied last first"], body: ([at, last]) => k.let("tied", k.call(reverse, last), (tied) =>
          k.let("picked", k.call(pickAt, tied, k.call(B.mul, k.call(B.mul, sch, k.lit(1 / M31)), k.call(INT_OPS.toNumber, k.call(length, tied)))), (i) =>
            k.call(k.call(rest, k.call(which, i)), later(now, at), k.call(nextDraw, sch)))) },
      ]) },
      { variant: TICKET_V.ticket, names: ["number"], body: foreign },
    ])) },
  ], ["value", (v) => k.fn(["now", "schedule"], () => v)])));
  // Time and Wait on the same clock (L138), so `now` after a 5 s timer is
  // 5000 every run and `wait` never really sleeps: a wait is an await of a
  // timer, and now is the time of a timer of 0 started now, which the
  // simulated world gives as a ticket `at` its clock.
  const simulatedClock = k.def("simulated clock");
  k.define(simulatedClock, k.fn(["action"], (a) => k.handle(
    k.handle(k.call(a), [
      { variant: WAIT_OP, names: ["milliseconds"], body: ([ms]) => k.call(AWAIT_OP, k.call(TICKET_V.timer, ms, k.unitValue)) },
    ]),
    [{ variant: NOW_OP, names: [], body: () => k.match(k.call(START_TIMER_OP, k.lit(0)), [
      { variant: TICKET_V.at, names: ["time", "value"], body: ([t]) => t },
    ], k.call(ABORT_OP, k.lit("the simulated world's clock gave no time"))) }],
  )));
  const simulated = k.def("simulated");
  k.define(simulated, k.fn(["seed", "action"], (seed, a) => k.call(S.seeded, seed, k.thunk(() => k.call(k.call(simulatedWorld, k.thunk(() => k.call(simulatedClock, a))), k.lit(0), k.call(firstDraw, seed))))));
  const simulatedHelpers = [readyAt, soonestFrom, earliest, tiedAt, pickAt, nextDraw, firstDraw, simulatedWorld, simulatedClock];
  const awaitHelpers = [knownTime, soonestKnown, parkedAs, startBranch, waiting, goOn, finished, settle, readyBefore, readyInsert, readyIndex, takeTied, putBack, pickedOf, branchAt, settleReady, firstDone, raceSettle, ...simulatedHelpers];

  // Bytes (L189): a list of Ints 0 to 255, checked when made. UTF-8 is
  // written here in the language (RFC 3629): a code point in one to four
  // bytes, a lead byte saying how many follow, each following one 10xxxxxx.
  const Bt = (xs: Id) => k.call(BYTES_V, xs);
  const bytesIn = (b: Id, f: (xs: Id) => Id) => k.match(b, [{ variant: BYTES_V, names: ["items"], body: ([xs]) => f(xs) }]);
  const isByte = def("is byte", ["number"], (n) => k.if(iLess(n, k.int(0)), k.false, iLess(n, k.int(256))));
  const bytesOf = def("bytes of", ["items"], (xs) => k.if(k.call(allPass, xs, k.x(isByte)), Bt(xs),
    k.call(ABORT_OP, k.lit("bytes of: every item is a byte, a whole number from 0 to 255"))));
  const byteItems = def("byte items", ["bytes"], (b) => bytesIn(b, (xs) => xs));
  const byteCount = def("byte count", ["bytes"], (b) => bytesIn(b, (xs) => k.call(length, xs)));
  // A byte by its position from 0, as `item at` is on a list, and
  // `otherwise` outside the bytes: constant where the bytes are stored side
  // by side (bytes-array.ts, L189b), which is what a binary format's
  // header is read with.
  const byteAt = def("byte at", ["bytes", "position", "otherwise"], (b, i, o) => bytesIn(b, (xs) => k.call(itemAt, xs, i, o)));
  // A baked answer's words (G16, docs/design/targets/BAKING.md): the
  // decoder a bake writes reads its answer's leaves from the baked bytes,
  // each a little-endian word of 4 bytes. Outside the bytes, 0. Not
  // offered: only the compiler writes them.
  const word32At = def("baked word at", ["bytes", "position"], (b, p) =>
    [0, 1, 2, 3].map((j) => k.call(INT_OPS.mul, k.call(byteAt, b, iAdd(p, k.int(j)), k.int(0)), k.int(256 ** j))).reduce((x, y) => iAdd(x, y)));
  const int32At = def("baked int32 at", ["bytes", "position"], (b, p) => k.let("word", k.call(word32At, b, p), (w) =>
    k.if(iLess(w, k.int(2 ** 31)), w, k.call(INT_OPS.sub, w, k.int(2 ** 32)))));
  // 2^(j − 150) for j from 0 to 299, made by doubling from 2^−150, so
  // each is exact: every power a Float32 needs.
  const doublings = k.def("baked doublings");
  k.define(doublings, k.fn(["power", "left"], (pw, left) => k.if(iLess(left, k.int(1)), k.list(), k.call(CONS, pw, k.call(doublings, k.call(B.mul, pw, k.lit(2)), k.call(INT_OPS.sub, left, k.int(1)))))));
  const f32Powers = k.def("baked float32 powers");
  k.define(f32Powers, k.call(ARRAY_OPS.of, k.call(doublings, k.lit(2 ** -150), k.int(300))));
  // A Float32's 32 bits (IEEE 754 binary32) as the number they are,
  // exactly: the fraction's 23 bits and its hidden 1, times a power of two.
  // Infinities and NaN, which a finite Float64 never is, read as 0.
  const float32At = def("baked float32 at", ["bytes", "position"], (b, p) => k.let("word", k.call(word32At, b, p), (w) =>
    k.let("exponent", k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, w, k.int(23)), k.int(255)), (e) =>
      k.let("fraction", k.call(INT_OPS.bitAnd, w, k.int(0x7fffff)), (m) =>
        k.let("size", k.if(k.equal(e, k.int(255)), k.lit(0),
          k.call(B.mul, k.call(INT_OPS.toNumber, k.if(k.equal(e, k.int(0)), m, iAdd(m, k.int(2 ** 23)))),
            k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, k.x(f32Powers), k.if(k.equal(e, k.int(0)), k.int(1), e))), k.thunk(() => k.lit(1))))), (v) =>
          k.if(iLess(w, k.int(2 ** 31)), v, k.call(B.mul, k.lit(-1), v)))))));
  // 2^(j − 1074) for j from 0 to 2045, made by doubling from 2^−1074:
  // every power a Float64 needs.
  const f64Powers = k.def("baked float64 powers");
  k.define(f64Powers, k.call(ARRAY_OPS.of, k.call(doublings, k.lit(2 ** -1074), k.int(2046))));
  // A Float64's 64 bits (IEEE 754 binary64), the low word first, as the
  // number they are, exactly; infinities and NaN read as 0.
  const float64At = def("baked float64 at", ["bytes", "position"], (b, p) => k.let("high", k.call(word32At, b, iAdd(p, k.int(4))), (hi) =>
    k.let("exponent", k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, hi, k.int(20)), k.int(2047)), (e) =>
      k.let("fraction", iAdd(k.call(INT_OPS.mul, k.call(INT_OPS.bitAnd, hi, k.int(0xfffff)), k.int(2 ** 32)), k.call(word32At, b, p)), (m) =>
        k.let("size", k.if(k.equal(e, k.int(2047)), k.lit(0),
          k.call(B.mul, k.call(INT_OPS.toNumber, k.if(k.equal(e, k.int(0)), m, iAdd(m, k.int(2 ** 52)))),
            k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, k.x(f64Powers), k.if(k.equal(e, k.int(0)), k.int(0), k.call(INT_OPS.sub, e, k.int(1))))), k.thunk(() => k.lit(1))))), (v) =>
          k.if(iLess(hi, k.int(2 ** 31)), v, k.call(B.mul, k.lit(-1), v)))))));
  // The other way (G16b3c): a leaf's bytes, little-endian, as the bake
  // writes them for the readers above to read back exactly. A bake runs
  // these compiled, so its answer is written in whatever representation the
  // compiler chose for it.
  const wordBytes = def("baked word bytes", ["word", "count"], (w, n) => k.call(map, k.call(INT_OPS.range, n), k.fn(["j"], (j) =>
    k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, w, k.call(INT_OPS.mul, k.int(8), j)), k.int(255)))));
  // The largest j up to high whose power, scaled, is at most a, where the
  // first's is: a bit at a time from the highest, so it ends.
  const powerAtMost = def("baked power at most", ["powers", "size", "scale", "high"], (ps, a, sc, hi) => {
    let at = k.int(0);
    for (let step = 1024; step >= 1; step /= 2) {
      const before = at, st = step;
      at = k.let("at", before, (j) => k.let("next", iAdd(j, k.int(st)), (nx) =>
        k.if(k.and(k.call(S.not, iLess(hi, nx)), k.call(S.not, k.call(S.less, a, k.call(B.mul, sc, k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, ps, nx)), k.thunk(() => k.lit(0))))))), nx, j)));
    }
    return at;
  });
  const powerOf = (ps: Id, j: Id) => k.call(S.first, k.thunk(() => k.call(ARRAY_OPS.at, ps, j)), k.thunk(() => k.lit(1)));
  const over = (a: Id, ps: Id, j: Id) => k.call(wholeOf, k.call(dividedOr, a, powerOf(ps, j), k.lit(0)));
  // A number's sign bit and size, then its word from its biased exponent
  // and fraction: the inverse of float32 at and float64 at.
  const signed = (x: Id, bit: number | bigint, f: (a: Id) => Id) => k.let("size", k.call(S.abs, x), (a) =>
    k.if(k.equal(a, k.lit(0)), k.int(0), iAdd(k.if(k.call(S.less, x, k.lit(0)), k.int(bit), k.int(0)), f(a))));
  // A Float32's 4 bytes: below 2^−126, exponent 0 and the size over
  // 2^−149; else the biased exponent e whose 2^(e − 150) · 2^23 is at
  // most the size, and the size over 2^(e − 150) less the hidden 1.
  const float32Bytes = def("baked float32 bytes", ["number"], (x) => k.call(wordBytes, signed(x, 2 ** 31, (a) =>
    k.if(k.call(S.less, a, k.lit(2 ** -126)), over(a, k.x(f32Powers), k.int(1)),
      k.let("exponent", k.call(powerAtMost, k.x(f32Powers), a, k.lit(2 ** 23), k.int(254)), (e) =>
        iAdd(k.call(INT_OPS.mul, e, k.int(2 ** 23)), k.call(INT_OPS.sub, over(a, k.x(f32Powers), e), k.int(2 ** 23)))))), k.int(4)));
  // A Float64's 8 bytes, the low word first: below 2^−1022, exponent 0
  // and the size over 2^−1074; else the j whose 2^(j − 1074) · 2^52 is at
  // most the size, the biased exponent j + 1, and the size over
  // 2^(j − 1074) less the hidden 1.
  const float64Bytes = def("baked float64 bytes", ["number"], (x) => k.call(wordBytes, signed(x, 2n ** 63n, (a) =>
    k.if(k.call(S.less, a, k.lit(2 ** -1022)), over(a, k.x(f64Powers), k.int(0)),
      k.let("power", k.call(powerAtMost, k.x(f64Powers), a, k.lit(2 ** 52), k.int(2045)), (j) =>
        iAdd(k.call(INT_OPS.mul, iAdd(j, k.int(1)), k.int(2 ** 52)), k.call(INT_OPS.sub, over(a, k.x(f64Powers), j), k.int(2 ** 52)))))), k.int(8)));
  // A signed 32-bit Int's 4 bytes; one outside that stops the bake, which
  // then leaves its definition computed at start.
  const int32Bytes = def("baked int32 bytes", ["number"], (n) => k.if(k.and(k.call(S.not, iLess(n, k.int(-(2 ** 31)))), iLess(n, k.int(2 ** 31))),
    k.call(wordBytes, k.if(iLess(n, k.int(0)), iAdd(n, k.int(2 ** 32)), n), k.int(4)),
    k.call(ABORT_OP, k.lit("baked int32 bytes: an Int outside 32 bits"))));
  const bakeHelpers = [word32At, int32At, doublings, f32Powers, float32At, f64Powers, float64At, wordBytes, powerAtMost, float32Bytes, float64Bytes, int32Bytes];
  // Shifts and masks, which have one answer where quotient has none for 0.
  const q = (a: Id, n: number) => k.call(INT_OPS.shiftDown, a, k.int(Math.log2(n))), r64 = (a: Id) => k.call(INT_OPS.bitAnd, a, k.int(63));
  const cont = (a: Id) => iAdd(k.int(128), r64(a));
  const utf8Code = def("utf8 code", ["code point"], (c) => k.if(iLess(c, k.int(0x80)), k.list(c),
    k.if(iLess(c, k.int(0x800)), k.list(iAdd(k.int(0xc0), q(c, 64)), cont(c)),
    k.if(iLess(c, k.int(0x10000)), k.list(iAdd(k.int(0xe0), q(c, 4096)), cont(q(c, 64)), cont(c)),
    k.list(iAdd(k.int(0xf0), q(c, 262144)), cont(q(c, 4096)), cont(q(c, 64)), cont(c))))));
  const utf8Of = def("utf8 of", ["text"], (t) => Bt(k.call(flatMap, k.call(TEXT_OPS.characters, t), k.fn(["character"], (ch) =>
    k.call(utf8Code, k.call(S.first, k.thunk(() => k.call(TEXT_OPS.code, ch)), k.thunk(() => k.int(0))))))));
  // A bake's bytes by its key (G16, BAKING.md): as written, never any, so
  // a bake's decoder gives the definition's body as written. A compiled
  // program asks its target for the bytes instead (a page's carried file),
  // which are the answer the body gives, so either way it is the same.
  const bakedBytes = def("baked bytes", ["key"], (key) => k.if(iLess(k.call(byteCount, k.call(utf8Of, key)), k.int(0)), k.call(SOME, k.call(utf8Of, key)), k.x(NONE)));
  bakeHelpers.push(bakedBytes);
  // The characters the bytes spell: `decoded` reads a lead byte, `decoded
  // after` the bytes that follow it, then the next character. One spelled in
  // more bytes than it needs is refused (RFC 3629, I1607): C0 AF would be a
  // `/` that no check for the byte of one finds. `least` is the first code
  // point that needs so many.
  const bad = (why: string) => k.call(ABORT_OP, k.lit(`text of utf8: ${why}`));
  const decoded = k.def("utf8 characters"), decodedAfter = k.def("utf8 character after");
  k.define(decodedAfter, k.fn(["bytes", "following", "so far", "least"], (xs, n, acc, least) => k.if(iSame(n, k.int(0)),
    k.if(iLess(acc, least), bad("a character spelled in more bytes than it needs"), k.call(CONS, k.call(S.first, k.thunk(() => k.call(TEXT_OPS.fromCode, acc)), k.thunk(() => bad("a code point that is no character"))), k.call(decoded, xs))),
    k.match(xs, [
      { variant: NIL, names: [], body: () => bad("the bytes end inside a character") },
      { variant: CONS, names: ["byte", "rest"], body: ([c, rest]) => k.if(k.call(S.and, k.call(S.not, iLess(c, k.int(0x80))), iLess(c, k.int(0xc0))),
        k.call(decodedAfter, rest, k.call(INT_OPS.sub, n, k.int(1)), iAdd(iMul(acc, k.int(64)), k.call(INT_OPS.sub, c, k.int(0x80))), least),
        bad("a character's following byte isn't 10xxxxxx")) },
    ]))));
  const lead = (xs: Id, b: Id, n: number, base: number, least: number) => k.call(decodedAfter, xs, k.int(n), k.call(INT_OPS.sub, b, k.int(base)), k.int(least));
  k.define(decoded, k.fn(["bytes"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["byte", "rest"], body: ([b, rest]) => k.if(iLess(b, k.int(0x80)), lead(rest, b, 0, 0, 0),
      k.if(iLess(b, k.int(0xc0)), bad("a following byte where a character starts"),
      k.if(iLess(b, k.int(0xe0)), lead(rest, b, 1, 0xc0, 0x80),
      k.if(iLess(b, k.int(0xf0)), lead(rest, b, 2, 0xe0, 0x800),
      k.if(iLess(b, k.int(0xf8)), lead(rest, b, 3, 0xf0, 0x10000), bad("a byte no character starts with")))))) },
  ])));
  const textOfUtf8 = def("text of utf8", ["bytes"], (b) => bytesIn(b, (xs) => k.call(TEXT_OPS.joinAll, k.call(decoded, xs), k.lit(""))));
  // JSON (L190, RFC 8259): a Json value as its text. Text is quoted with
  // ", \\ and the control characters escaped; a Float64 is written as show
  // writes it, which JSON reads (finite, with e for large and small).
  // Digits from character codes (I371): a list of the digits made for
  // every character cost most of reading Base64 or hex.
  const ofCode = (n: Id, or: string) => k.call(S.first, k.thunk(() => k.call(TEXT_OPS.fromCode, n)), k.thunk(() => k.lit(or)));
  const codeOf = (c: Id) => k.call(S.first, k.thunk(() => k.call(TEXT_OPS.code, c)), k.thunk(() => k.int(-1)));
  const hexDigit = k.def("hex digit");
  k.define(hexDigit, k.fn(["value"], (n) => ofCode(k.if(iLess(n, k.int(10)), iAdd(n, k.int(48)), iAdd(n, k.int(87))), "0")));
  const hexAt = (n: Id) => k.call(hexDigit, n);
  const jsonChar = def("json character", ["character"], (ch) => k.let("code", k.call(S.first, k.thunk(() => k.call(TEXT_OPS.code, ch)), k.thunk(() => k.int(0))), (c) =>
    k.if(iSame(c, k.int(34)), k.lit("\\\""), k.if(iSame(c, k.int(92)), k.lit("\\\\"), k.if(iSame(c, k.int(10)), k.lit("\\n"),
    k.if(iLess(c, k.int(32)), texts(k.lit("\\u00"), hexAt(k.call(INT_OPS.shiftDown, c, k.int(4))), hexAt(k.call(INT_OPS.bitAnd, c, k.int(15)))), ch))))));
  const jsonQuoted = def("json quoted", ["text"], (t) => texts(k.lit("\""), k.call(TEXT_OPS.joinAll, k.call(map, k.call(TEXT_OPS.characters, t), k.x(jsonChar)), k.lit("")), k.lit("\"")));
  const jsonPrinted = k.def("json printed");
  // JSON as one relation (L72e1, GRAMMAR-DESCENT-2026-11-05.md "JSON: one
  // relation"): `json spelled` gives every text that spells a value, the
  // one json printed writes first, so reading is it run backwards. A
  // `blank` is "" first, or a space, tab, line end or carriage return and
  // a blank; a character is json character's spelling first, then
  // \uXXXX in lower and upper case and the short escapes.
  const blank = k.def("blank");
  k.define(blank, k.fn([], () => k.if(k.call(S.oneOf, k.list(k.false, k.true)),
    k.call(S.concat, k.call(S.oneOf, k.list(k.lit(" "), k.lit("\t"), k.lit("\n"), k.lit("\r"))), k.call(blank)), k.lit(""))));
  const uEscape = (digits: string, c: Id) => texts(k.lit("\\u"), ...[12, 8, 4, 0].map((sh) =>
    k.call(itemAt, k.call(TEXT_OPS.characters, k.lit(digits)), k.call(INT_OPS.bitAnd, k.call(INT_OPS.shiftDown, c, k.int(sh)), k.int(15)), k.lit("0"))));
  const shortEscapes: [number, string][] = [[8, "\\b"], [12, "\\f"], [13, "\\r"], [9, "\\t"], [47, "\\/"]];
  // Each spelling is worked out only when it's asked for (L72e1d): the
  // first, json character's, costs no more than json printed's.
  const orElse = (first: Id, rest: () => Id) => k.if(k.call(S.oneOf, k.list(k.false, k.true)), rest(), first);
  const jsonCharSpelled = def("json character spelled", ["character"], (ch) => orElse(k.call(jsonChar, ch), () =>
    k.let("code", k.call(S.first, k.thunk(() => k.call(TEXT_OPS.code, ch)), k.thunk(() => k.int(0))), (c) => k.if(iLess(c, k.int(65536)),
      orElse(uEscape("0123456789abcdef", c), () => orElse(uEscape("0123456789ABCDEF", c), () => shortEscapes.reduceRight((acc, [code, esc]) => k.if(iSame(c, k.int(code)), k.lit(esc), acc), k.call(jsonChar, ch)))),
      k.call(jsonChar, ch)))));
  // A number any way json read reads it (L72e1b): its shortest digits first
  // (I2087; show keeps nine decimals, so pi didn't read back),
  // then any run of digits, signs, ".", e and E that read number reads as it.
  // A character among some, as an if per character: a match on values
  // (k.byValue) in the library is rewritten by literal-match.ts when the
  // library is resolved, and then arith.ts can't keep the library's
  // resolving for every program (L217b), which cost each run 1.5 s.
  const amongChars = (c: Id, chars: string[], yes: (x: string, i: number) => Id, no: Id) => chars.reduceRight((acc, x, i) => k.if(k.equal(c, k.lit(x)), yes(x, i), acc), no);
  const jsonNumberChar = def("json number character", ["character"], (c) => amongChars(c, [..."0123456789+-.eE"], () => k.true, k.false));
  // read number takes more than JSON does (RFC 8259 §6): 01, +1, .5 and 1.
  // are no JSON (I2082). So a digit comes first, after - if there is one, no
  // digit follows a 0 there, and one follows the point.
  // In words descent.ts reads by: with others, reading would be a search.
  const jsonPoint = k.def("json point has digits");
  k.define(jsonPoint, k.fn(["characters"], (cs) => k.match(cs, [
    { variant: NIL, names: [], body: () => k.true },
    { variant: CONS, names: ["character", "rest"], body: ([c, rest]) => k.if(k.equal(c, k.lit(".")),
      k.match(rest, [{ variant: NIL, names: [], body: () => k.false }, { variant: CONS, names: ["next", "after"], body: ([n]) => k.call(isDigit, n) }]), k.call(jsonPoint, rest)) },
  ])));
  const jsonNumberText = def("json number text", ["text"], (t) => {
    const at = (from: Id) => k.call(TEXT_OPS.slice, t, from, iAdd(from, k.int(1))), digit = (c: Id) => k.call(isDigit, c);
    return k.let("start", k.if(k.equal(k.call(TEXT_OPS.slice, t, k.int(0), k.int(1)), k.lit("-")), k.int(1), k.int(0)), (start) => k.let("second", iAdd(start, k.int(1)), (second) =>
      k.if(digit(at(start)), k.if(k.call(S.and, k.equal(at(start), k.lit("0")), digit(at(second))), k.false, k.call(jsonPoint, k.call(TEXT_OPS.characters, t))), k.false)));
  });
  const jsonNumberRead = def("json number read", ["text"], (t) => k.if(k.call(allPass, k.call(TEXT_OPS.characters, t), k.x(jsonNumberChar)), k.if(k.call(jsonNumberText, t), k.call(TEXT_OPS.readNumber, t), k.call(S.fail)), k.call(S.fail)));
  const jsonNumberSpelled = def("json number spelled", ["number"], (x) => k.if(k.call(S.oneOf, k.list(k.false, k.true)), k.call(inverse, k.x(jsonNumberRead), x), k.call(S.showExact, x)));
  // Any character as \uXXXX (L72e1c): the four hex digits read back by
  // `json escape read`, a character's spelling read by its inverse.
  const hexDigitValue = def("hex digit value", ["character"], (c) => amongChars(c, [..."0123456789abcdefABCDEF"], (_, i) => k.int(i < 16 ? i : i - 6), k.call(S.fail)));
  const hexNumber = k.def("hex number");
  k.define(hexNumber, k.fn(["text", "so far"], (t, acc) => k.if(k.equal(t, k.lit("")), acc,
    k.call(hexNumber, k.call(TEXT_OPS.slice, t, k.int(1), k.call(TEXT_OPS.length, t)), k.call(INT_OPS.add, k.call(INT_OPS.mul, acc, k.int(16)), k.call(hexDigitValue, k.call(TEXT_OPS.slice, t, k.int(0), k.int(1))))))));
  const jsonEscapeChar = def("json escape character", ["character"], (c) => amongChars(c, [..."\\u0123456789abcdefABCDEF"], () => k.true, k.false));
  const jsonEscapeStart = def("json escape start", ["character"], (c) => k.equal(c, k.lit("\\")));
  const u4 = (t: Id, from: number) => k.call(hexNumber, k.call(TEXT_OPS.slice, t, k.int(from), k.int(from + 4)), k.int(0));
  const startsU = (t: Id, at: number) => k.equal(k.call(TEXT_OPS.slice, t, k.int(at), k.int(at + 2)), k.lit("\\u"));
  const codeIn = (x: Id, lo: number, hi: number) => k.call(S.and, k.call(S.not, iLess(x, k.int(lo))), iLess(x, k.int(hi + 1)));
  // \uXXXX, or a surrogate pair \uD83C\uDF89 for a character past the
  // Basic Multilingual Plane, joined as RFC 8259 §7 says.
  const jsonEscapeRead = def("json escape read", ["text"], (t) => k.if(k.call(S.and, k.call(jsonEscapeStart, k.call(TEXT_OPS.slice, t, k.int(0), k.int(1))), k.call(allPass, k.call(TEXT_OPS.characters, t), k.x(jsonEscapeChar))),
    k.if(k.call(S.and, k.equal(k.call(TEXT_OPS.length, t), k.int(6)), startsU(t, 0)), k.call(TEXT_OPS.fromCode, u4(t, 2)),
      k.if(k.call(S.and, k.equal(k.call(TEXT_OPS.length, t), k.int(12)), k.call(S.and, startsU(t, 0), startsU(t, 6))),
        k.let("high", u4(t, 2), (hi) => k.let("low", u4(t, 8), (lo) => k.if(k.call(S.and, codeIn(hi, 0xd800, 0xdbff), codeIn(lo, 0xdc00, 0xdfff)),
          k.call(TEXT_OPS.fromCode, k.call(INT_OPS.add, k.int(0x10000), k.call(INT_OPS.add, k.call(INT_OPS.mul, k.call(INT_OPS.sub, hi, k.int(0xd800)), k.int(1024)), k.call(INT_OPS.sub, lo, k.int(0xdc00))))),
          k.call(S.fail)))),
        k.call(S.fail))), k.call(S.fail)));
  const jsonStringChar = def("json string character", ["character"], (c) => k.if(k.call(S.oneOf, k.list(k.false, k.true)), k.call(inverse, k.x(jsonEscapeRead), c), k.call(jsonCharSpelled, c)));
  const jsonQuotedSpelled = def("json quoted spelled", ["text"], (t) => texts(k.lit("\""), k.call(TEXT_OPS.joinAll, k.call(map, k.call(TEXT_OPS.characters, t), k.x(jsonStringChar)), k.lit("")), k.lit("\"")));
  const jsonSpelled = k.def("json spelled");
  const blanked = (x: Id) => texts(k.call(blank), x, k.call(blank));
  k.define(jsonSpelled, k.fn(["json"], (j) => k.match(j, [
    { variant: JSON_V.null, names: [], body: () => k.lit("null") },
    { variant: JSON_V.bool, names: ["value"], body: ([b]) => k.if(b, k.lit("true"), k.lit("false")) },
    { variant: JSON_V.number, names: ["value"], body: ([x]) => k.call(jsonNumberSpelled, x) },
    { variant: JSON_V.text, names: ["value"], body: ([t]) => k.call(jsonQuotedSpelled, t) },
    { variant: JSON_V.list, names: ["items"], body: ([xs]) => texts(k.lit("["), k.call(blank), k.call(TEXT_OPS.joinAll, k.call(map, xs, k.fn(["item"], (x) => blanked(k.call(jsonSpelled, x)))), k.lit(",")), k.lit("]")) },
    { variant: JSON_V.object, names: ["fields"], body: ([fs]) => texts(k.lit("{"), k.call(blank), k.call(TEXT_OPS.joinAll, k.call(map, fs, k.fn(["field"], (f) =>
      entry(f, (name, v) => texts(blanked(k.call(jsonQuotedSpelled, name)), k.lit(":"), blanked(k.call(jsonSpelled, v))), ["name", "value"]))), k.lit(",")), k.lit("}")) },
  ])));
  // Json printed is json spelled's first spelling (L72e1d): one relation
  // gives both the printer and the reader. Compiled, it is plain code, each
  // choice taken at its first way (first-arms.ts); the "" is never given,
  // as json spelled always has a spelling.
  k.define(jsonPrinted, k.fn(["json"], (j) => k.call(S.first, k.thunk(() => k.call(jsonSpelled, j)), k.thunk(() => k.lit("")))));
  // Json printed over lines (L190f), the same text as JSON.stringify(value,
  // null, step): each item and field on its own line, indented by `step`
  // spaces a level, and `: ` after a field's name; an empty list or object
  // stays [] or {}.
  const jsonLaid = k.def("json laid out");
  k.define(jsonLaid, k.fn(["json", "step", "indent"], (j, step, ind) => {
    const block = (open: string, close: string, xs: Id, one: (x: Id, inner: Id) => Id) => k.match(xs, [
      { variant: NIL, names: [], body: () => k.lit(open + close) },
      { variant: CONS, names: ["first", "more"], body: () => k.let("inner", texts(ind, k.call(repeated, k.lit(" "), step)), (inner) =>
        texts(k.lit(open + "\n"), inner, k.call(TEXT_OPS.joinAll, k.call(map, xs, k.fn(["item"], (x) => one(x, inner))), texts(k.lit(",\n"), inner)), k.lit("\n"), ind, k.lit(close))) },
    ]);
    return k.match(j, [
      { variant: JSON_V.list, names: ["items"], body: ([xs]) => block("[", "]", xs, (x, inner) => k.call(jsonLaid, x, step, inner)) },
      { variant: JSON_V.object, names: ["fields"], body: ([fs]) => block("{", "}", fs, (f, inner) =>
        entry(f, (name, v) => texts(k.call(jsonQuoted, name), k.lit(": "), k.call(jsonLaid, v, step, inner)), ["name", "value"])) },
    ], k.call(jsonPrinted, j));
  }));
  const jsonIndented = def("json printed indented", ["json", "step"], (j, step) => k.if(iLess(step, k.int(1)), k.call(jsonPrinted, j), k.call(jsonLaid, j, step, k.lit(""))));
  // Reading a Json value's parts (L190d), each with no answer when the value
  // is another kind, so a program's records read through `first` or a
  // search: json field(person, "name") and then json as text.
  const jAs = (name: string, v: Id) => def(`json as ${name}`, ["json"], (j) => k.match(j, [{ variant: v, names: ["value"], body: ([x]) => x }], k.call(S.fail)));
  const jsonAsNumber = jAs("number", JSON_V.number), jsonAsText = jAs("text", JSON_V.text), jsonAsBool = jAs("bool", JSON_V.bool);
  const jsonAsList = def("json as list", ["json"], (j) => k.match(j, [{ variant: JSON_V.list, names: ["items"], body: ([x]) => x }], k.call(S.fail)));
  const jFieldIn = k.def("json field in");
  k.define(jFieldIn, k.fn(["fields", "name"], (fs, n) => k.match(fs, [
    { variant: NIL, names: [], body: () => k.call(S.fail) },
    { variant: CONS, names: ["field", "rest"], body: ([f, r]) => entry(f, (fname, v) => k.if(k.equal(fname, n), v, k.call(jFieldIn, r, n)), ["field name", "value"]) },
  ])));
  const jsonField = def("json field", ["json", "name"], (j, n) => k.match(j, [{ variant: JSON_V.object, names: ["fields"], body: ([fs]) => k.call(jFieldIn, fs, n) }], k.call(S.fail)));
  // Reading JSON (L72f): json spelled run backwards, by descent (L72e),
  // with blanks around the value taken off first. Text that isn't JSON
  // has no reading, and json read stops.
  const jChars = (t: string) => k.call(TEXT_OPS.characters, k.lit(t));
  const jIs = (c: Id, t: string) => k.equal(c, k.lit(t));
  const isBlank = (c: Id) => k.let("character", c, (cv) => amongChars(cv, [" ", "\t", "\n", "\r"], () => k.true, k.false));
  const unblanked = k.def("json unblanked");
  k.define(unblanked, k.fn(["text"], (t) => {
    const n = () => k.call(TEXT_OPS.length, t);
    return k.if(isBlank(k.call(TEXT_OPS.slice, t, k.int(0), k.int(1))), k.call(unblanked, k.call(TEXT_OPS.slice, t, k.int(1), n())),
      k.if(isBlank(k.call(TEXT_OPS.slice, t, k.call(INT_OPS.sub, n(), k.int(1)), n())), k.call(unblanked, k.call(TEXT_OPS.slice, t, k.int(0), k.call(INT_OPS.sub, n(), k.int(1)))), t));
  }));
  const jsonRead = def("json read", ["text"], (t) => k.call(S.first,
    k.thunk(() => k.call(inverse, k.fn(["json"], (j) => k.call(jsonSpelled, j)), k.call(unblanked, t))),
    k.thunk(() => k.call(ABORT_OP, k.call(S.concat, k.lit("json read: not JSON: "), k.call(TEXT_OPS.slice, t, k.int(0), k.int(60)))))));
  // Calendar dates (L188a): the proleptic Gregorian calendar, a date
  // counted as days from 1970-01-01 both ways by Howard Hinnant's
  // days_from_civil and civil_from_days ("chrono-Compatible Low-Level Date
  // Algorithms", 2013), in floor division throughout.
  const fdiv = (a: Id, n: number) => k.call(S.first, k.thunk(() => k.call(INT_OPS.quotient, a, k.int(n))), k.thunk(() => k.int(0)));
  const fmod = (a: Id, n: number) => k.call(S.first, k.thunk(() => k.call(INT_OPS.remainder, a, k.int(n))), k.thunk(() => k.int(0)));
  const iSub = (a: Id, b: Id) => k.call(INT_OPS.sub, a, b);
  const dateIn = (d: Id, f: (y: Id, m: Id, day: Id) => Id) => k.match(d, [{ variant: DATE_V, names: ["year", "month", "day"], body: ([y, m, dd]) => f(y, m, dd) }]);
  const leapYear = def("leap year", ["year"], (y) => k.if(iSame(fmod(y, 4), k.int(0)), k.if(iSame(fmod(y, 100), k.int(0)), iSame(fmod(y, 400), k.int(0)), k.true), k.false));
  const daysInMonth = def("days in month", ["year", "month"], (y, m) => k.if(iSame(m, k.int(2)), k.if(k.call(leapYear, y), k.int(29), k.int(28)),
    k.if(k.call(contains, k.list(k.int(4), k.int(6), k.int(9), k.int(11)), m), k.int(30), k.int(31))));
  const between = (x: Id, lo: number, hi: Id) => k.call(S.and, k.call(S.not, iLess(x, k.int(lo))), k.call(S.not, iLess(hi, x)));
  const dateOf = def("date of", ["year", "month", "day"], (y, m, d) => k.if(k.call(S.and, between(m, 1, k.int(12)), between(d, 1, k.call(daysInMonth, y, m))),
    k.call(DATE_V, y, m, d), k.call(ABORT_OP, k.lit("date of: a month from 1 to 12 and a day that month has"))));
  const dateYear = def("date year", ["date"], (d) => dateIn(d, (y) => y));
  const dateMonth = def("date month", ["date"], (d) => dateIn(d, (_y, m) => m));
  const dateDay = def("date day", ["date"], (d) => dateIn(d, (_y, _m, dd) => dd));
  const dayNumber = def("day number", ["date"], (d) => dateIn(d, (y0, m, dd) => k.let("y", iSub(y0, k.if(iLess(k.int(2), m), k.int(0), k.int(1))), (y) =>
    k.let("era", fdiv(y, 400), (era) => k.let("yoe", iSub(y, iMul(era, k.int(400))), (yoe) =>
    k.let("doy", iAdd(fdiv(iAdd(iMul(k.int(153), iAdd(m, k.if(iLess(k.int(2), m), k.int(-3), k.int(9)))), k.int(2)), 5), iSub(dd, k.int(1))), (doy) =>
    k.let("doe", iAdd(iSub(iAdd(iMul(yoe, k.int(365)), fdiv(yoe, 4)), fdiv(yoe, 100)), doy), (doe) =>
    iSub(iAdd(iMul(era, k.int(146097)), doe), k.int(719468)))))))));
  const dateOfDay = def("date of day number", ["days"], (z0) => k.let("z", iAdd(z0, k.int(719468)), (z) => k.let("era", fdiv(z, 146097), (era) =>
    k.let("doe", iSub(z, iMul(era, k.int(146097))), (doe) =>
    k.let("yoe", fdiv(iSub(iAdd(iSub(doe, fdiv(doe, 1460)), fdiv(doe, 36524)), fdiv(doe, 146096)), 365), (yoe) =>
    k.let("doy", iSub(doe, iSub(iAdd(iMul(k.int(365), yoe), fdiv(yoe, 4)), fdiv(yoe, 100))), (doy) =>
    k.let("mp", fdiv(iAdd(iMul(k.int(5), doy), k.int(2)), 153), (mp) =>
    k.let("month", k.if(iLess(mp, k.int(10)), iAdd(mp, k.int(3)), iSub(mp, k.int(9))), (m) =>
    k.call(DATE_V, iAdd(iAdd(yoe, iMul(era, k.int(400))), k.if(iLess(k.int(2), m), k.int(0), k.int(1))), m,
      iAdd(iSub(doy, fdiv(iAdd(iMul(k.int(153), mp), k.int(2)), 5)), k.int(1)))))))))));
  const weekday = def("weekday", ["date"], (d) => iAdd(fmod(iAdd(k.call(dayNumber, d), k.int(3)), 7), k.int(1)));
  const addedDays = def("added days", ["date", "days"], (d, n) => k.call(dateOfDay, iAdd(k.call(dayNumber, d), n)));
  const daysBetween = def("days between", ["from", "to"], (a, b) => iSub(k.call(dayNumber, b), k.call(dayNumber, a)));
  const twoDigits = (n: Id) => k.call(padStart, k.call(INT_OPS.show, n), k.int(2), k.lit("0"));
  // A year before 0 has its sign before its four digits, and one past 9999
  // a + before all its digits, as ISO 8601 writes them (I2080, I2089).
  const dateText = def("date text", ["date"], (d) => dateIn(d, (y, m, dd) => texts(k.if(iLess(y, k.int(0)), k.lit("-"), k.if(iLess(k.int(9999), y), k.lit("+"), k.lit(""))), k.call(padStart, k.call(INT_OPS.show, k.call(INT_OPS.abs, y)), k.int(4), k.lit("0")), k.lit("-"), twoDigits(m), k.lit("-"), twoDigits(dd))));
  // Reading a date (L188e): ISO 8601's year-month-day, digits only, the
  // year four digits or more; checked as date of checks.
  const dBad = () => k.call(ABORT_OP, k.lit("date read: a date is written year-month-day in digits, as 2026-11-03"));
  const digitsValue = k.def("digits value");
  k.define(digitsValue, k.fn(["characters", "so far"], (cs, acc) => k.match(cs, [
    { variant: NIL, names: [], body: () => acc },
    { variant: CONS, names: ["character", "rest"], body: ([c, r]) => k.if(k.call(isDigit, c),
      k.call(digitsValue, r, iAdd(iMul(acc, k.int(10)), iSub(k.call(S.first, k.thunk(() => k.call(TEXT_OPS.code, c)), k.thunk(() => k.int(48))), k.int(48)))), dBad()) },
  ])));
  const dPart = (part: Id, least: number) => k.let("part", part, (t) => k.if(iLess(k.call(TEXT_OPS.length, t), k.int(least)), dBad(), k.call(digitsValue, k.call(TEXT_OPS.characters, t), k.int(0))));
  // A - before the year makes the parts four, the first one empty. A year
  // past 9999 reads with its + or without.
  const dateRead = def("date read", ["text"], (t) => k.let("parts", k.call(TEXT_OPS.split, t, k.lit("-")), (ps) => {
    const at = (i: number) => k.call(itemAt, ps, k.int(i), k.lit(""));
    const from = (digits: Id, i: number, year: (y: Id) => Id) => k.call(dateOf, year(dPart(digits, 4)), dPart(at(i + 1), 2), dPart(at(i + 2), 2));
    return k.if(iSame(k.call(length, ps), k.int(3)), k.if(k.equal(k.call(TEXT_OPS.slice, at(0), k.int(0), k.int(1)), k.lit("+")),
      from(k.call(TEXT_OPS.slice, at(0), k.int(1), k.call(TEXT_OPS.length, at(0))), 0, (y) => k.let("year", y, (n) => k.if(iLess(k.int(9999), n), n, dBad()))), from(at(0), 0, (y) => y)),
      k.if(k.call(S.and, iSame(k.call(length, ps), k.int(4)), k.equal(at(0), k.lit(""))), from(at(1), 1, (y) => k.let("year", y, (n) => k.if(iSame(n, k.int(0)), dBad(), k.call(INT_OPS.neg, n)))), dBad()));
  }));
  // CSV (L190e, RFC 4180): rows of text fields. A field with a comma, a
  // quote or a line break is quoted, its quotes doubled; reading takes LF
  // or CRLF line ends, and a last line end makes no empty row. So a row of
  // one empty field is written "" (as Python's csv does): an empty line at
  // the end would read as no row (I2077). A carriage return with no line
  // feed after it is a character of its field (I2078).
  const cQuoted = def("csv field", ["text"], (t) => k.if(k.call(anyPass, k.call(TEXT_OPS.characters, t), k.fn(["character"], (c) => k.call(contains, jChars(",\"\n\r"), c))),
    texts(k.lit("\""), k.call(TEXT_OPS.joinAll, k.call(map, k.call(TEXT_OPS.characters, t), k.fn(["character"], (c) => k.if(jIs(c, "\""), k.lit("\"\""), c))), k.lit("")), k.lit("\"")), t));
  const csvPrinted = def("csv printed", ["rows"], (rows) => k.call(TEXT_OPS.joinAll, k.call(map, rows, k.fn(["row"], (row) =>
    k.if(k.equal(row, k.list(k.lit(""))), k.lit("\"\""), k.call(TEXT_OPS.joinAll, k.call(map, row, k.x(cQuoted)), k.lit(","))))), k.lit("\n")));
  const cRows = k.def("csv rows from"), cQuote = k.def("csv quoted from");
  const done = (field: Id, row: Id) => k.call(reverse, k.call(CONS, field, row));
  k.define(cRows, k.fn(["characters", "field", "row", "rows"], (cs, f, row, rows) => k.match(cs, [
    { variant: NIL, names: [], body: () => k.if(k.call(S.and, k.equal(row, k.x(NIL)), k.equal(f, k.lit(""))), k.call(reverse, rows), k.call(reverse, k.call(CONS, done(f, row), rows))) },
    { variant: CONS, names: ["character", "rest"], body: ([c, r]) =>
      k.if(jIs(c, ","), k.call(cRows, r, k.lit(""), k.call(CONS, f, row), rows),
      k.if(jIs(c, "\n"), k.call(cRows, r, k.lit(""), k.x(NIL), k.call(CONS, done(f, row), rows)),
      k.if(k.call(S.and, jIs(c, "\r"), k.match(r, [{ variant: CONS, names: ["next", "after"], body: ([n]) => jIs(n, "\n") }], k.false)), k.call(cRows, r, f, row, rows),
      k.if(k.call(S.and, jIs(c, "\""), k.equal(f, k.lit(""))), k.call(cQuote, r, k.lit(""), row, rows),
      k.call(cRows, r, k.call(S.concat, f, c), row, rows))))) },
  ])));
  k.define(cQuote, k.fn(["characters", "field", "row", "rows"], (cs, f, row, rows) => k.match(cs, [
    { variant: NIL, names: [], body: () => k.call(ABORT_OP, k.lit("csv rows: the text ends inside a quoted field")) },
    { variant: CONS, names: ["character", "rest"], body: ([c, r]) => k.if(jIs(c, "\""), k.match(r, [
      { variant: CONS, names: ["next", "after"], body: ([n, after]) => k.if(jIs(n, "\""), k.call(cQuote, after, k.call(S.concat, f, k.lit("\"")), row, rows), k.call(cRows, r, f, row, rows)) },
    ], k.call(reverse, k.call(CONS, done(f, row), rows))), k.call(cQuote, r, k.call(S.concat, f, c), row, rows)) },
  ])));
  const csvRows = def("csv rows", ["text"], (t) => k.call(cRows, k.call(TEXT_OPS.characters, t), k.lit(""), k.x(NIL), k.x(NIL)));
  // JSON's and CSV's text read back as laws (T7e9; indented too, T7e11).
  // Any small Json value beside a text with a quote, a backslash, a line
  // break and a control character in it; CSV rows of fields with a comma,
  // a quote and a line break, and each field on a row of its own.
  const jsonUndoes = k.def("json read undoes json printed");
  k.define(jsonUndoes, k.fn(["json", "a", "b", "x"], (j, a, b, x) => k.let("value", k.call(JSON_V.list, k.list(j, k.call(JSON_V.number, k.call(B.mul, x, k.lit(0.1))),
    k.call(JSON_V.text, k.call(TEXT_OPS.joinAll, k.list(a, k.lit("\"\\\n\u0001é"), b), k.lit(""))))), (v) =>
    expect(k.call(S.and, k.equal(k.call(jsonRead, k.call(jsonPrinted, v)), v), k.equal(k.call(jsonRead, k.call(jsonIndented, v, k.int(2))), v)),
      "json read(json printed(value)) and json read(json printed indented(value, 2)) are value"))));
  const csvUndoes = k.def("csv rows undoes csv printed");
  k.define(csvUndoes, k.fn(["fields"], (fs) => k.let("rows", k.call(append, k.call(map, fs, k.fn(["field"], (f) =>
    k.list(k.lit("row"), k.call(S.concat, f, k.lit(",\"\n")), f))), k.call(map, fs, k.fn(["field"], (f) => k.list(f)))), (rows) =>
    expect(k.equal(k.call(csvRows, k.call(csvPrinted, rows)), rows), "csv rows(csv printed(rows)) is rows"))));
  laws.push(jsonUndoes, csvUndoes);
  // A CSV with a header line, read as records (L190g, as Python's
  // csv.DictReader): each later row a map from the header's names to its
  // fields. A row shorter than the header leaves the last names out.
  const csvRecords = def("csv records", ["text"], (t) => k.match(k.call(csvRows, t), [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["header", "rows"], body: ([h, rs]) => k.call(map, rs, k.fn(["row"], (r) => k.call(asMap, k.call(zipped, h, r)))) },
  ]));
  // The other way (L190h, as csv.DictWriter): the column names as the
  // header line, then each record's value at each name, empty where it has
  // none.
  const csvOfRecords = def("csv of records", ["columns", "records"], (cols, rs) => {
    const value = (r: Id, c: Id) => k.call(S.first, k.thunk(() => k.call(lookup, r, c)), k.thunk(() => k.lit("")));
    const row = (r: Id) => k.call(map, cols, k.fn(["column"], (c) => value(r, c)));
    return k.call(csvPrinted, k.call(CONS, cols, k.call(map, rs, k.fn(["record"], row))));
  });
  // CSV records read back as a law (T7e12): records written under their
  // columns' header are the records read, each a map from column to field.
  const recordsUndo = k.def("csv records undoes csv of records");
  k.define(recordsUndo, k.fn(["fields"], (fs) => k.let("records", k.call(map, fs, k.fn(["field"], (f) =>
    k.call(asMap, k.list(k.call(PAIR_V, k.lit("name"), k.call(S.concat, f, k.lit(",\"\n"))), k.call(PAIR_V, k.lit("note"), f))))), (rs) =>
    expect(k.equal(k.call(csvRecords, k.call(csvOfRecords, k.list(k.lit("name"), k.lit("note")), rs)), rs), "csv records(csv of records(columns, records)) is records"))));
  laws.push(recordsUndo);
  // Split undoes join all (T7e13), for parts without the separator and
  // at least one of them: one empty text splits into one empty part.
  const splitUndoes = k.def("split undoes join all");
  k.define(splitUndoes, k.fn(["texts"], (ts) => k.let("parts", k.call(CONS, k.lit("first"), ts), (ps) =>
    expect(k.equal(k.call(TEXT_OPS.split, k.call(TEXT_OPS.joinAll, ps, k.lit(", ")), k.lit(", ")), ps), "split(join all(parts, \", \"), \", \") is parts"))));
  laws.push(splitUndoes);
  // Bytes as text (L189d): hex, two digits a byte, and Base64 (RFC 4648 §4),
  // three bytes as four characters, = filling the last group.
  
  const b64Digit = k.def("base64 digit");
  k.define(b64Digit, k.fn(["value"], (i) => k.if(iLess(i, k.int(26)), ofCode(iAdd(i, k.int(65)), "="), k.if(iLess(i, k.int(52)), ofCode(iAdd(i, k.int(71)), "="),
    k.if(iLess(i, k.int(62)), ofCode(iAdd(i, k.int(-4)), "="), k.if(k.equal(i, k.int(62)), k.lit("+"), k.lit("/")))))));
  const b64At = (i: Id) => k.call(b64Digit, i);
  const sh = (a: Id, n: number) => k.call(INT_OPS.shiftDown, a, k.int(n)), band = (a: Id, m: number) => k.call(INT_OPS.bitAnd, a, k.int(m));
  const b64Groups = k.def("base64 groups");
  k.define(b64Groups, k.fn(["bytes"], (xs) => k.match(xs, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["first", "after first"], body: ([a, r1]) => k.match(r1, [
      { variant: NIL, names: [], body: () => k.list(b64At(sh(a, 2)), b64At(iMul(band(a, 3), k.int(16))), k.lit("="), k.lit("=")) },
      { variant: CONS, names: ["second", "after second"], body: ([b, r2]) => k.match(r2, [
        { variant: NIL, names: [], body: () => k.list(b64At(sh(a, 2)), b64At(iAdd(iMul(band(a, 3), k.int(16)), sh(b, 4))), b64At(iMul(band(b, 15), k.int(4))), k.lit("=")) },
        { variant: CONS, names: ["third", "rest"], body: ([c, r3]) => k.call(append, k.list(b64At(sh(a, 2)), b64At(iAdd(iMul(band(a, 3), k.int(16)), sh(b, 4))),
          b64At(iAdd(iMul(band(b, 15), k.int(4)), sh(c, 6))), b64At(band(c, 63))), k.call(b64Groups, r3)) },
      ]) },
    ]) },
  ])));
  const base64Of = def("base64 of", ["bytes"], (b) => bytesIn(b, (xs) => k.call(TEXT_OPS.joinAll, k.call(b64Groups, xs), k.lit(""))));
  const b64Bad = () => k.call(ABORT_OP, k.lit("bytes of base64: only A to Z, a to z, 0 to 9, + and /, with = at the end"));
  const b64Read = k.def("base64 value");
  k.define(b64Read, k.fn(["character"], (c) => k.let("code", codeOf(c), (n) => k.if(codeIn(n, 65, 90), iAdd(n, k.int(-65)),
    k.if(codeIn(n, 97, 122), iAdd(n, k.int(-71)), k.if(codeIn(n, 48, 57), iAdd(n, k.int(4)),
    k.if(k.equal(n, k.int(43)), k.int(62), k.if(k.equal(n, k.int(47)), k.int(63), b64Bad()))))))));
  const b64Value = (c: Id) => k.call(b64Read, c);
  const b64Bytes = k.def("base64 bytes");
  // Four values make three bytes; two or three at the end, one or two.
  k.define(b64Bytes, k.fn(["values"], (vs) => k.match(vs, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["first", "after first"], body: ([v0, r1]) => k.match(r1, [
      { variant: CONS, names: ["second", "after second"], body: ([v1, r2]) => k.let("byte one", iAdd(iMul(v0, k.int(4)), sh(v1, 4)), (x) => k.match(r2, [
        { variant: NIL, names: [], body: () => k.list(x) },
        { variant: CONS, names: ["third", "after third"], body: ([v2, r3]) => k.let("byte two", iAdd(iMul(band(v1, 15), k.int(16)), sh(v2, 2)), (y) => k.match(r3, [
          { variant: NIL, names: [], body: () => k.list(x, y) },
          { variant: CONS, names: ["fourth", "rest"], body: ([v3, r4]) => k.call(CONS, x, k.call(CONS, y, k.call(CONS, iAdd(iMul(band(v2, 3), k.int(64)), v3), k.call(b64Bytes, r4)))) },
        ])) },
      ])) },
    ], b64Bad()) },
  ])));
  // = only fills the last group: one or two at the end of whole groups of
  // four. Left out it reads too (RFC 4648 §3.2). One anywhere else was
  // passed over, and what came after it read as other bytes (I2079).
  const bytesOfBase64 = def("bytes of base64", ["text"], (t) => k.let("length", k.call(TEXT_OPS.length, t), (size) => {
    const cut = (by: number) => k.call(TEXT_OPS.slice, t, k.int(0), iAdd(size, k.int(-by)));
    return k.let("digits", k.if(k.call(S.and, k.call(endsWith, t, k.lit("=")), iSame(fmod(size, 4), k.int(0))), k.if(k.call(endsWith, t, k.lit("==")), cut(2), cut(1)), t), (ds) =>
      Bt(k.call(b64Bytes, k.call(map, k.call(TEXT_OPS.characters, ds), k.fn(["character"], (c) => b64Value(c))))));
  }));
  const hexOf = def("hex of", ["bytes"], (b) => bytesIn(b, (xs) => k.call(TEXT_OPS.joinAll, k.call(map, xs, k.fn(["byte"], (x) => texts(hexAt(sh(x, 4)), hexAt(band(x, 15))))), k.lit(""))));
  const hexBad = () => k.call(ABORT_OP, k.lit("bytes of hex: two hex digits a byte, 0 to 9 and a to f"));
  const hexRead = k.def("hex value");
  k.define(hexRead, k.fn(["character"], (c) => k.let("code", codeOf(c), (n) => k.if(codeIn(n, 48, 57), iAdd(n, k.int(-48)),
    k.if(codeIn(n, 97, 102), iAdd(n, k.int(-87)), k.if(codeIn(n, 65, 70), iAdd(n, k.int(-55)), hexBad()))))));
  const hexValue = (c: Id) => k.call(hexRead, c);
  const hexBytes = k.def("hex bytes");
  k.define(hexBytes, k.fn(["digits"], (ds) => k.match(ds, [
    { variant: NIL, names: [], body: () => k.x(NIL) },
    { variant: CONS, names: ["high", "after high"], body: ([h, r]) => k.match(r, [
      { variant: CONS, names: ["low", "rest"], body: ([l, rest]) => k.call(CONS, iAdd(iMul(hexValue(h), k.int(16)), hexValue(l)), k.call(hexBytes, rest)) },
    ], hexBad()) },
  ])));
  const bytesOfHex = def("bytes of hex", ["text"], (t) => Bt(k.call(hexBytes, k.call(TEXT_OPS.characters, t))));
  // The round trips as laws (T7e4, TESTS-IN-THE-LANGUAGE.md §6: a sweep
  // of TypeScript asserts becomes laws over small values): each reading
  // undoes its writing. A list of whole numbers becomes bytes by its low
  // eight bits, so every small list is some bytes.
  const someBytes = (xs: Id) => k.call(bytesOf, k.call(map, xs, k.fn(["n"], (x) => band(x, 255))));
  const undoes = (name: string, read: Id, written: Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["numbers"], (xs) => k.let("bytes", someBytes(xs), (b) =>
      expect(k.equal(k.call(byteItems, k.call(read, k.call(written, b))), k.call(byteItems, b)), `${name}: the same bytes back`))));
    return d;
  };
  const textUndoes = k.def("text of utf8 undoes utf8 of");
  // Small texts with characters of two, three and four bytes between them.
  k.define(textUndoes, k.fn(["a", "b", "c"], (a, b, c) => k.let("text", k.call(TEXT_OPS.joinAll, k.list(a, k.lit("é"), b, k.lit("€😀"), c), k.lit("")), (t) =>
    expect(k.equal(k.call(textOfUtf8, k.call(utf8Of, t)), t), "text of utf8(utf8 of t) is t"))));
  laws.push(undoes("bytes of base64 undoes base64 of", bytesOfBase64, base64Of), undoes("bytes of hex undoes hex of", bytesOfHex, hexOf), textUndoes);
  // Times of day (L188c): whole seconds from midnight, 0 to 86399.
  const secsIn = (t: Id, f: (x: Id) => Id) => k.match(t, [{ variant: TIME_OF_DAY_V, names: ["seconds"], body: ([x]) => f(x) }]);
  const timeIn = (t: Id, f: (h: Id, m: Id, sec: Id) => Id) => secsIn(t, (x) => f(fdiv(x, 3600), fmod(fdiv(x, 60), 60), fmod(x, 60)));
  const timeOf = def("time of", ["hour", "minute", "second"], (h, m, sec) => k.if(k.call(S.and, between(h, 0, k.int(23)), k.call(S.and, between(m, 0, k.int(59)), between(sec, 0, k.int(59)))),
    k.call(TIME_OF_DAY_V, iAdd(iAdd(iMul(h, k.int(3600)), iMul(m, k.int(60))), sec)), k.call(ABORT_OP, k.lit("time of: an hour from 0 to 23, and a minute and a second from 0 to 59"))));
  const timeHour = def("time hour", ["time"], (t) => secsIn(t, (x) => fdiv(x, 3600)));
  const timeMinute = def("time minute", ["time"], (t) => secsIn(t, (x) => fmod(fdiv(x, 60), 60)));
  const timeSecond = def("time second", ["time"], (t) => secsIn(t, (x) => fmod(x, 60)));
  const secondsOfDay = def("seconds of day", ["time"], (t) => secsIn(t, (x) => x));
  const timeOfSeconds = def("time of seconds", ["seconds"], (n) => k.call(TIME_OF_DAY_V, fmod(n, 86400)));
  const timeText = def("time text", ["time"], (t) => timeIn(t, (h, m, sec) => texts(twoDigits(h), k.lit(":"), twoDigits(m), k.lit(":"), twoDigits(sec))));
  const tBad = () => k.call(ABORT_OP, k.lit("time read: a time is written hour:minute:second in two digits each, as 09:05:00"));
  const tPart = (part: Id) => k.let("part", part, (p) => k.if(iSame(k.call(TEXT_OPS.length, p), k.int(2)), k.call(digitsValue, k.call(TEXT_OPS.characters, p), k.int(0)), tBad()));
  const timeRead = def("time read", ["text"], (t) => k.let("parts", k.call(TEXT_OPS.split, t, k.lit(":")), (ps) => k.if(iSame(k.call(length, ps), k.int(3)),
    k.call(timeOf, tPart(k.call(itemAt, ps, k.int(0), k.lit(""))), tPart(k.call(itemAt, ps, k.int(1), k.lit(""))), tPart(k.call(itemAt, ps, k.int(2), k.lit("")))), tBad())));
  // Instants and durations (L188b): an instant is seconds since 1970-01-01
  // 00:00:00 UTC, a duration a Float64 in seconds, so hours(2) is 7200 s
  // and units.ts checks a duration isn't added to a metre.
  const fsec = (x: number, e = 1) => { const l = k.lit(x); (k.code.nodes[l] as NodeOf<"lit">).unit = { s: e }; return l; };
  const per = (name: string, x: number) => def(name, ["count"], (n) => k.call(ARITH.mul, n, fsec(x)));
  const secondsD = per("seconds", 1), minute = per("minutes", 60), hour = per("hours", 3600), day = per("days", 86400);
  const instIn = (i: Id, f: (x: Id) => Id) => k.match(i, [{ variant: INSTANT_V, names: ["seconds"], body: ([x]) => f(x) }]);
  const instantOf = def("instant of", ["seconds"], (x) => k.call(INSTANT_V, k.call(ARITH.mul, x, fsec(1))));
  const secondsSince = def("seconds since 1970", ["instant"], (i) => instIn(i, (x) => k.call(ARITH.mul, x, fsec(1, -1))));
  const laterBy = def("later by", ["instant", "duration"], (i, d) => instIn(i, (x) => k.call(INSTANT_V, k.call(ARITH.add, x, d))));
  const durationBetween = def("duration between", ["earlier", "later"], (a, b) => instIn(a, (x) => instIn(b, (y) => k.call(ARITH.sub, y, x))));
  const instantAt = def("instant at", ["date", "time"], (d, t) => k.call(INSTANT_V, k.call(ARITH.mul, k.call(INT_OPS.toNumber, iAdd(iMul(k.call(dayNumber, d), k.int(86400)), k.call(secondsOfDay, t))), fsec(1))));
  const wholeSeconds = (i: Id) => instIn(i, (x) => k.call(wholeOf, k.call(S.floor, k.call(ARITH.mul, x, fsec(1, -1)))));
  const dateAt = def("date at", ["instant"], (i) => k.call(dateOfDay, fdiv(wholeSeconds(i), 86400)));
  const timeAt = def("time at", ["instant"], (i) => k.call(timeOfSeconds, wholeSeconds(i)));
  const instantText = def("instant text", ["instant"], (i) => k.let("when", i, (w) => texts(k.call(dateText, k.call(dateAt, w)), k.lit("T"), k.call(timeText, k.call(timeAt, w)), k.lit("Z"))));
  // An instant at an offset from UTC (L188c1, ISO 8601's ±hh:mm): its date
  // and time where clocks are that far ahead, written with the offset.
  const iAbs = (x: Id) => k.let("n", x, (n) => k.if(iLess(n, k.int(0)), iSub(k.int(0), n), n));
  const offsetMinutes = (d: Id) => k.call(wholeOf, k.call(S.floor, k.call(ARITH.mul, d, fsec(1 / 60, -1))));
  const offsetText = def("offset text", ["offset"], (d) => k.let("minutes", offsetMinutes(d), (m) => k.if(iSame(m, k.int(0)), k.lit("Z"),
    k.let("size", iAbs(m), (a) => texts(k.if(iLess(m, k.int(0)), k.lit("-"), k.lit("+")), twoDigits(fdiv(a, 60)), k.lit(":"), twoDigits(fmod(a, 60)))))));
  const instantTextIn = def("instant text in", ["instant", "offset"], (i, d) => k.let("local", k.call(laterBy, i, d), (l) =>
    texts(k.call(dateText, k.call(dateAt, l)), k.lit("T"), k.call(timeText, k.call(timeAt, l)), k.call(offsetText, d))));
  // In a time zone by name (L188c2): its offset at that instant, by the
  // host's zone rules, so summer time is in it.
  const instantTextInZone = def("instant text in zone", ["instant", "zone"], (i, z) => k.call(instantTextIn, i, k.call(ZONE_OPS.offset, z, i)));
  // A local date and time read back in a zone (L188c3): the instant whose
  // clock there shows them. At a change of offset a local time can be
  // missing (clocks jump ahead) or shown twice (clocks go back); as
  // Temporal's "compatible", a missing one is read with the offset before
  // the jump, so it lands as far after it, and a twice-shown one gives the
  // earlier instant. The offsets a day either side are the two candidates.
  const earlierBy = (i: Id, d: Id) => instIn(i, (x) => k.call(INSTANT_V, k.call(ARITH.sub, x, d)));
  const instantInZone = def("instant in zone", ["date", "time", "zone"], (d, t, z) => k.let("local", k.call(instantAt, d, t), (l) =>
    k.let("before", k.call(ZONE_OPS.offset, z, k.call(laterBy, l, fsec(-86400))), (ob) => k.let("after", k.call(ZONE_OPS.offset, z, k.call(laterBy, l, fsec(86400))), (oa) =>
      k.let("with before", earlierBy(l, ob), (b) => k.let("with after", earlierBy(l, oa), (a) =>
        k.if(k.equal(k.call(ZONE_OPS.offset, z, b), ob), b, k.if(k.equal(k.call(ZONE_OPS.offset, z, a), oa), a, b))))))));
  const iBad = () => k.call(ABORT_OP, k.lit("instant read: an instant is written year-month-dayThour:minute:second, then Z for UTC or an offset ±hh:mm, as 2026-11-04T09:30:00Z or 2026-11-04T12:30:00+03:00"));
  const slice = (t: Id, from: number, to: Id) => k.call(TEXT_OPS.slice, t, k.int(from), to);
  const offPart = (t: Id, from: number, hi: number) => k.let("part", slice(t, from, k.int(from + 2)), (p) => k.if(iSame(k.call(TEXT_OPS.length, p), k.int(2)),
    k.let("value", k.call(digitsValue, k.call(TEXT_OPS.characters, p), k.int(0)), (v) => k.if(between(v, 0, k.int(hi)), v, iBad())), iBad()));
  const instantRead = def("instant read", ["text"], (t) => k.let("parts", k.call(TEXT_OPS.split, t, k.lit("T")), (ps) => k.if(iSame(k.call(length, ps), k.int(2)),
    k.let("clock", k.call(itemAt, ps, k.int(1), k.lit("")), (c) => k.let("day", k.call(dateRead, k.call(itemAt, ps, k.int(0), k.lit(""))), (day) => k.let("size", k.call(TEXT_OPS.length, c), (n) =>
      k.if(k.call(endsWith, c, k.lit("Z")), k.call(instantAt, day, k.call(timeRead, slice(c, 0, iSub(n, k.int(1))))),
        k.let("sign", slice(c, 8, k.int(9)), (sg) => k.if(k.call(S.and, iSame(n, k.int(14)), k.call(S.and, k.call(S.or, iSame(sg, k.lit("+")), iSame(sg, k.lit("-"))), iSame(slice(c, 11, k.int(12)), k.lit(":")))),
          k.let("ahead", k.call(INT_OPS.toNumber, iAdd(iMul(offPart(c, 9, 23), k.int(3600)), iMul(offPart(c, 12, 59), k.int(60)))), (ah) =>
            k.call(laterBy, k.call(instantAt, day, k.call(timeRead, slice(c, 0, k.int(8)))), k.call(ARITH.mul, k.if(iSame(sg, k.lit("+")), k.lit(-1), k.lit(1)), k.call(secondsD, ah)))),
          iBad())))))), iBad())));
  // The clock as an instant, and a wait for a duration (L188d): now() and
  // wait(ms) count milliseconds, as JavaScript's Date.now and setTimeout do.
  const currentInstant = def("current instant", [], () => k.call(INSTANT_V, k.call(ARITH.mul, k.call(NOW_OP), fsec(0.001))));
  const waitFor = def("wait for", ["duration"], (d) => k.call(WAIT_OP, k.call(ARITH.mul, d, fsec(1000, -1))));
  // Durations as ISO 8601 text (L188e): PT, then hours, minutes and seconds
  // as java.time's Duration writes them, with a leading - for a negative one
  // as Temporal's does; whole seconds.
  const durationText = def("duration text", ["duration"], (d) => k.let("seconds", k.call(wholeOf, k.call(S.floor, k.call(ARITH.mul, d, fsec(1, -1)))), (x) => k.let("size", iAbs(x), (a) =>
    k.let("h", fdiv(a, 3600), (h) => k.let("m", fmod(fdiv(a, 60), 60), (m) => k.let("s", fmod(a, 60), (sec) => {
      const part = (n: Id, unit: string) => k.if(iSame(n, k.int(0)), k.lit(""), texts(k.call(INT_OPS.show, n), k.lit(unit)));
      return texts(k.if(iLess(x, k.int(0)), k.lit("-"), k.lit("")), k.lit("PT"), k.if(iSame(a, k.int(0)), k.lit("0S"), texts(part(h, "H"), part(m, "M"), part(sec, "S"))));
    }))))));
  const durBad = () => k.call(ABORT_OP, k.lit("duration read: a duration is written PT then hours H, minutes M and seconds S in that order, as PT1H30M or -PT45S"));
  // The parts after PT: `number` is the digits so far (-1 for none), `last`
  // the unit read last (0 none, 1 H, 2 M, 3 S), `total` the seconds so far.
  const durationParts = k.def("duration parts");
  k.define(durationParts, k.fn(["characters", "number", "last", "total"], (cs, n, last, total) => k.match(cs, [
    { variant: NIL, names: [], body: () => k.if(k.call(S.and, iSame(n, k.int(-1)), iLess(k.int(0), last)), total, durBad()) },
    { variant: CONS, names: ["character", "rest"], body: ([c, r]) => k.if(k.call(isDigit, c),
      k.call(durationParts, r, iAdd(iMul(k.if(iLess(n, k.int(0)), k.int(0), n), k.int(10)), k.call(digitsValue, k.call(CONS, c, k.x(NIL)), k.int(0))), last, total),
      k.match(k.call(positionOf, jChars("HMS"), c), [
        { variant: NONE, names: [], body: () => durBad() },
        { variant: SOME, names: ["at"], body: ([at]) => k.let("unit", iAdd(at, k.int(1)), (u) => k.if(k.call(S.and, iLess(k.int(-1), n), iLess(last, u)),
          k.call(durationParts, r, k.int(-1), u, iAdd(total, iMul(n, k.call(itemAt, k.listOf(k.int(3600), k.int(60), k.int(1)), at, k.int(0))))), durBad())) },
      ])) },
  ])));
  const durationRead = def("duration read", ["text"], (t) => k.let("negative", k.call(startsWith, t, k.lit("-PT")), (neg) =>
    k.if(k.call(S.or, neg, k.call(startsWith, t, k.lit("PT"))),
      k.let("total", k.call(durationParts, k.call(TEXT_OPS.characters, k.call(TEXT_OPS.slice, t, k.if(neg, k.int(3), k.int(2)), k.call(TEXT_OPS.length, t))), k.int(-1), k.int(0), k.int(0)), (n) =>
        k.call(secondsD, k.call(INT_OPS.toNumber, k.if(neg, iSub(k.int(0), n), n)))),
      durBad())));
  // Dates', instants' and durations' text read back as laws (T7e5): each
  // reading undoes its writing. Three small whole numbers spread over
  // centuries of days, decades of seconds and days of a duration, both
  // sides of 1970 and of zero.
  const spread = (a: Id, b: Id, c: Id, x: number, y: number, z: number) => iAdd(iAdd(iMul(a, k.int(x)), iMul(b, k.int(y))), iMul(c, k.int(z)));
  const readsBack = (name: string, value: (a: Id, b: Id, c: Id) => Id, read: Id, written: Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["a", "b", "c"], (a, b, c) => k.let("value", value(a, b, c), (v) =>
      expect(k.equal(k.call(read, k.call(written, v)), v), `${name}: the same value back`))));
    return d;
  };
  laws.push(
    readsBack("date read undoes date text", (a, b, c) => k.call(dateOfDay, spread(a, b, c, 36524, 397, 29)), dateRead, dateText),
    readsBack("instant read undoes instant text", (a, b, c) => k.call(instantOf, k.call(INT_OPS.toNumber, spread(a, b, c, 1000000007, 86413, 3607))), instantRead, instantText),
    readsBack("duration read undoes duration text", (a, b, c) => k.call(secondsD, k.call(INT_OPS.toNumber, spread(a, b, c, 93784, 3600, 61))), durationRead, durationText),
    // Times of day (T7e6): seconds spread over the day, both sides of
    // midnight, wrapped into it by time of seconds.
    readsBack("time read undoes time text", (a, b, c) => k.call(timeOfSeconds, spread(a, b, c, 21601, 3607, 61)), timeRead, timeText),
  );
  // Embeddings (EMBEDDINGS.md, L208b): the one canonical map from a type
  // into a larger one that keeps + − · and <. Into Float64 it holds only
  // as closely as Float64 rounds, so ters test checks those with near.
  const embed = (name: string, map: Id) => { const d = k.def(name); k.define(d, k.call(EMBEDDING_V, map)); return d; };
  const embeddings = [
    embed("int in float64", k.x(INT_OPS.toNumber)),
  ];
  const offered: Id[] = [...embeddings, asInt, extLess, extAdd, extNeg, extSub, extMul, minimum, maximum, startsWith, endsWith, containsText, afterPrefix, repeated, padStart, padEnd, spaced, optionalParens, flatten, flatMap, rangeFrom, wholeOf, dividedOr, isDigit, isLetter, lowercase, uppercase, each, map, keep, showNumbers, length, sum, append, reverse, inverse, conjugate, curry, uncurry, partially, flip, atMost, moreThan, atLeast, smaller, larger, ceiling, round, tableProduct, cliffordTable, cliffordAlgebra, cliffordProduct, cliffordReverse, cliffordInverse, cliffordSandwich, cliffordReflect, cliffordProject, cliffordExp, cliffordOuter, cliffordInner, cliffordGrade, cliffordDual, cliffordUndual, cliffordRegressive, cliffordPart, cliffordWithPart, matrixTable, itemAt, replaceAt, take, drop, zipped, numbered, copies, allPass, anyPass, firstWhere, positionOf, contains, largestOf, smallestOf, insertedAt, caseOf, positionWhere, itemWhere, randomItem, change, showDecimals, sort, sortBy, sortWith, collated, sortCollated, attempt, valueOrAbort, emptyMap, asMap, put, updateAt, lookup, remove, hasKey, mergeMaps, keys, values, entries, mapSize, emptySet, asSet, addItem, removeItem, has, union, intersection, difference, items, setSize, smallestItem, largestItem, grow, settled, settledBy, smallestKey, largestKey, emptyQueue, queueOf, queued, frontOf, dequeued, queueSize, queueItems, emptyPriorityQueue, priorityQueueOf, prioritized, soonest, withoutSoonest, priorityQueueSize, priorityQueueItems, emptyPool, nextKey, poolAdded, poolItem, replacedInPool, removedFromPool, poolSize, poolKeys, updatedInPool, keptInPool, poolItems, tensorOf, tensorOfArray, tensorShape, tensorItems, tensorItemsArray, rank, tensorSize, tensorEntry, tensorMap, tensorZipWith, reshaped, contracted, transposedBy, traced, bytesOf, byteItems, byteCount, byteAt, utf8Of, textOfUtf8, base64Of, bytesOfBase64, hexOf, bytesOfHex, jsonPrinted, jsonIndented, jsonRead, jsonSpelled, blank, jsonField, jsonAsNumber, jsonAsText, jsonAsBool, jsonAsList, csvPrinted, csvRows, csvRecords, csvOfRecords, dateOf, dateYear, dateMonth, dateDay, leapYear, daysInMonth, dayNumber, dateOfDay, weekday, addedDays, daysBetween, dateText, dateRead, timeOf, timeHour, timeMinute, timeSecond, secondsOfDay, timeOfSeconds, timeText, timeRead, secondsD, minute, hour, day, instantOf, secondsSince, laterBy, durationBetween, instantAt, dateAt, timeAt, instantText, instantRead, offsetText, instantTextIn, instantTextInZone, instantInZone, durationText, durationRead, currentInstant, waitFor, withState, changeState, withOpenFile, piped, ticketId, ...wordMakers, anyOf, together, race, within, simulated, near, neighbours, withinReach];
  // Each number's own show, from before the generic one showed every number
  // (L153, L156): kept so programs saved before still open, not offered.
  const perTypeShows: Id[] = [showExt];
  const mapHelpers = [lastItem, putEntry, updateEntry, removeEntry, lookupEntry, hasEntry, pairsAsEntries, addItem_, removeItem_, hasItem_, unionItems, interItems, diffItems];
  const comments: Record<Id, string> = {
    [each]: "Runs the action on each item of the list in turn, for what it does (prints, writes a cell).",
    [map]: "The list of f(item) for each item, in the same order.",
    [length]: "How many items the list has.",
    [sum]: "The numbers of the list added up, for every number type as + is (Float64s, Ints, Rationals, …); 0 for an empty list.",
    [append]: "The items of the first list, then the items of the second.",
    [reverse]: "The list back to front.",
    [keep]: "filter, written as a choice: pick any item, fail unless it passes, collect what's left with all.",
    [showNumbers]: "A fold that prints. Run backwards it unfolds, so it parses.",
    [onto]: "A helper of reverse. Published with the module, not offered in the palette.",
    [addedAtEnd]: "The list with one item more, at its end: append(list, [item]). What a loop consing onto a call of itself adds each item with once the compiler makes it a loop; an array pushes it. Published with the module, not offered in the palette.",
    [inverse]: "The x that f takes to y: f run backwards, for any function value f. Several answers are a Choice, as with solve; a function that acts (prints, writes a cell) is refused when it's run.",
    [curry]: "f, taking its two inputs one at a time: curry(f)(a)(b) is f(a, b). Functions take all their inputs at once; this is for when one at a time is wanted.",
    [uncurry]: "The other way: a function that takes a and gives back a function of b, made into one function of (a, b).",
    [partially]: "f with its first input given: partially(f, a)(b) is f(a, b). map(xs, partially(add, 1)) adds 1 to each.",
    [flip]: "f with its two inputs swapped: flip(f)(a, b) is f(b, a).",
    [conjugate]: "g done in f's space: f, then g, then f run backwards (f⁻¹ ∘ g ∘ f). An edit in linear light, a turn about a point, a filter on one band of a signal.",
    [atMost]: "a ≤ b: not b < a.",
    [moreThan]: "a > b: b < a.",
    [atLeast]: "a ≥ b: not a < b.",
    [smaller]: "The smaller of two numbers (min); a shader's min.",
    [larger]: "The larger of two numbers (max); a shader's max.",
    [ceiling]: "x rounded up to a whole number of its own type: ceiling(2.1) is 3, ceiling(−2.5) is −2. Exact on an exact number. whole part(ceiling(x)) is the Int.",
    [round]: "x rounded to the nearest whole number of its own type, a half going away from 0: round(2.5) is 3, round(−2.5) is −3, round(2.4) is 2. Exact on an exact number, so round(0.5) is 1 where a Float64 sum just under a half would go down. show decimals rounds to digits after the point.",
    [asInt]: "A number as an Int (every whole number, with no largest): as int(k) says k is an Int, and as int(0) is the Int 0, settled before the program runs. It gives the number back as it is; a number that isn't whole can't be given to it.",
    [notAfter]: "Text a ≤ b: a comes before b or is b. Not offered: at most, more than and at least take Text; kept so programs saved before still open.",
    [after]: "Text a > b: b comes before a. Not offered: at most, more than and at least take Text; kept so programs saved before still open.",
    [notBefore]: "Text a ≥ b: b comes before a or is a. Not offered: at most, more than and at least take Text; kept so programs saved before still open.",
    [isDigit]: "Whether this is one of the characters 0 to 9.",
    [isLetter]: "Whether this is one of the English letters a to z or A to Z (other alphabets' letters aren't, yet).",
    [lowercase]: "The text with A to Z made a to z, everything else as it was (for identifiers, hex and protocols; people's text goes through lowercase(text, locale)): ascii lowercase(\"Hello, World\") is \"hello, world\".",
    [uppercase]: "The text with a to z made A to Z, everything else as it was (for identifiers, hex and protocols; people's text goes through uppercase(text, locale)): ascii uppercase(\"Hello\") is \"HELLO\".",
    [lowerOne]: "A helper of lowercase. Not offered in the palette.",
    [upperOne]: "A helper of uppercase. Not offered in the palette.",
    [startsWith]: "Whether the text begins with this: starts with(\"# notes\", \"#\") is true. Every text starts with \"\".",
    [endsWith]: "Whether the text ends with this: ends with(\"page.md\", \".md\") is true. Every text ends with \"\".",
    [containsText]: "Whether the part occurs somewhere in the text: contains text(\"to do list\", \"do\") is true. Every text contains \"\". (contains is a list's.)",
    [afterPrefix]: "The text without the prefix it starts with: after prefix(\"r7\", \"r\") is \"7\". No answer when it doesn't start with it (Choice), so first(after prefix(w, \"#\"), else w) reads a tag or keeps the word.",
    [spaced]: "The text with a space either side: spaced(\"+\") is \" + \". Run backwards (inverse) it reads the text with any spaces around it, or none.",
    [optionalParens]: "The text in parentheses when needed, else as it is. Run backwards it reads the text bare (when not needed) or in parentheses, any number of matched pairs, so a printer that leaves out the ones it needn't print still reads them.",
    [repeated]: "The text written this many times over: repeated(\"ab\", 3) is \"ababab\". 0 times, or fewer, is \"\".",
    [padStart]: "The text with fill put in front until it is this wide: padded start(\"7\", 3, \"0\") is \"007\". A text already as wide is as it was; a fill of several characters is cut where the width ends, and a fill of \"\" adds nothing.",
    [padEnd]: "The text with fill put after it until it is this wide: padded end(\"ab\", 4, \".\") is \"ab..\". For columns of text.",
    [flatten]: "The lists one after another, as one list: flatten([[1, 2], [], [3]]) is [1, 2, 3].",
    [flatMap]: "The lists f gives for each item, one after another: flat map([1, 2], (x) => [x, x]) is [1, 1, 2, 2]. map, then flatten.",
    [rangeFrom]: "The Ints from start up to end, end left out: range from(2, 5) is [2, 3, 4]. Empty when end is not after start.",
    [extLess]: "a < b for Extended numbers: −∞ is below every number and +∞ above, so the order is total. compare and sort give the same order.",
    [extAdd]: "a + b with ±∞: ∞ + 1 is ∞ and −∞ + −∞ is −∞. ∞ + −∞ has no answer.",
    [extNeg]: "−a with ±∞: −(+∞) is −∞.",
    [extSub]: "a − b with ±∞: ∞ − 1 is ∞. ∞ − ∞ has no answer.",
    [extMul]: "a · b with ±∞: −2 · ∞ is −∞ and −∞ · −∞ is ∞. 0 · ∞ has no answer.",
    [minimum]: "The smallest of the numbers, as an Extended: +∞ when there are none, so it is minimum's identity and a fold over an empty list still has an answer.",
    [maximum]: "The largest of the numbers, as an Extended: −∞ when there are none.",
    [positionWhere]: "The position of the first item that passes the test, counting from 0, as some(position): position where([3, 8, 5], (x) ↦ 4 < x) is some(1); none when no item passes.",
    [change]: "The cell given f of what it holds: change(count, (n) ↦ n + 1) is write(count, read(count) + 1). Only event handlers can write.",
    [randomItem]: "An item of the list drawn at random, each as likely: random item([\"a\", \"b\", \"c\"]). No answer for an empty list (Choice). seeded gives the same draws every time.",
    [itemWhere]: "A path to the first item of the list at a place in a cell that passes the test, so one item can be written by its key: write at(board, then path(item where(board, path((b) ↦ b.cards), (c) ↦ c.id = id), path((c) ↦ c.time)), t) changes one card and wakes only its readers. The list is read now. When no item passes, the path is to no item: read at has no answer there and a write changes nothing.",
    [positionFrom]: "A helper of position where: the walk, counting from `from`. Not offered.",
    [zipped]: "The two lists' items side by side, as tuples, as long as the shorter: zipped([1, 2, 3], [\"a\", \"b\"]) is [(1, \"a\"), (2, \"b\")].",
    [numbered]: "Each item with its position, counting from 0: numbered([\"a\", \"b\"]) is [(0, \"a\"), (1, \"b\")].",
    [firstWhere]: "The first item that passes the test, or none: first where([3, 8, 9], (x) ↦ x > 5) is some(8).",
    [positionOf]: "Where the item first is in the list, from 0, or none: position of([\"a\", \"b\"], \"b\") is some(1).",
    [wholeOf]: "The whole number at or below x, as an Int: whole of(2.7) is 2, whole of(-0.5) is -1. Always an answer, since a Float64 is finite (whole part is the same as a Choice).",
    [dividedOr]: "a / b, or otherwise when b is 0: divided or(waited, patients, 0) is the mean, or 0 with no patients.",
    [contains]: "Whether the item is in the list: contains([1, 2], 2) is true. (has is a Set's.)",
    [largestOf]: "The largest item by <, or none for an empty list: largest of([3, 9, 4]) is some(9).",
    [smallestOf]: "The smallest item by <, or none for an empty list: smallest of([3, 9, 4]) is some(3).",
    [caseOf]: "The first case whose key equals key, run, or otherwise when none does: case of(name, [(\"add\", () ↦ 1), (\"jump\", () ↦ 2)], () ↦ 0). Any plain data is a key.",
    [insertedAt]: "The list with the item put in at the position, the items from there on moved one later: inserted at([1, 3], 1, 2) is [1, 2, 3]. Before the list it goes first, past it last.",
    [numberedFrom]: "A helper of numbered: the positions counted from `from`. Not offered.",
    [copies]: "A list of count copies of the item: copies(3, 0) is [0, 0, 0], and [] for 0 or fewer. (repeated is Text's.)",
    [allPass]: "Whether every item passes the test; true for an empty list. Stops at the first that doesn't.",
    [anyPass]: "Whether some item passes the test; false for an empty list. Stops at the first that does.",
    [sort]: "The list in order: numbers by value, text alphabetically (by code point), cases in the order their type lists them, then field by field (compare). A merge sort (von Neumann, 1945), bottom-up so it surely finishes: n log n steps.",
    [take]: "The first count items: take([a, b, c], 2) is [a, b]; a list with fewer gives them all, and a count of 0 or less none. count steps.",
    [drop]: "The items after the first count: drop([a, b, c], 2) is [c]; a list with fewer gives [], and a count of 0 or less the whole list. count steps.",
    [itemAt]: "The item at a position, counting from 0, or `otherwise` when the list has none there: item at([a, b, c], 1, z) is b, item at([a], 5, z) is z. n steps.",
    [replaceAt]: "The list with the item at a position, counting from 0, replaced by `by`; the list as it was when it has no item there. n steps.",
    [showDecimals]: "x as text with `places` digits after the point, rounded half away from 0 and keeping trailing zeros: show decimals(2.5, 3) is \"2.500\", show decimals(-0.0004, 3) is \"0.000\". Rounded as the number the Float64 exactly is. For when show's up to nine places would jump about.",
    [sortWith]: "The list in the order order(a, b) gives, an Order: sort with(names, collated(locale(\"tr\"))) sorts names as Turkish does. Items the order calls the same keep their order (stable). n log n steps.",
    [mergeWith]: "Two lists sorted by an order as one. A helper of sort with, not offered.",
    [addRunWith]: "A helper of sort with, not offered.",
    [sortCollated]: "The list sorted by each item's name in the locale's order, as sort with(list, (a, b) => collate(name(a), name(b), locale)) sorts it: sort collated(files, (f) => f.name, my locale()). Items with the same name keep their order. On C and WebAssembly each name's weights are worked out once.",
    [collated]: "People's order for text in a language (the Unicode Collation Algorithm with that language's rules): Turkish puts ç after c and ğ after g, German ä with a. Give it to sort with. It never changes compare or <, which stay code-point order.",
    [sortBy]: "The list in the order of key(item), by compare: sort by(roads, length of) puts the shortest first, sort by(rows, (r) → −amount of(r)) the largest. Items with the same key keep their order (a stable sort; Python's key=, Haskell's sortOn). n log n steps; key is called once for each item, in order.",
    [mergeByKey]: "Two lists sorted by key as one. A helper of sort by, not offered.",
    [mergeKeyed]: "Two lists of (key, item) pairs sorted by key as one. A helper of sort by, not offered.",
    [leastKeyed]: "The pair with the least key of best and pairs, the first of equal ones, as a list of it. A helper of first by key, not offered.",
    [firstByKey]: "The first item of sort by(list, key), as a list of it, without sorting: what the compiler reads a sorted list as when only its first item is read. Not offered.",
    [addRunKeyed]: "A helper of sort by, as add run is of sort. Not offered.",
    [addRunByKey]: "A helper of sort by, as add run is of sort. Not offered.",
    [attempt]: "The action's answer as done(answer), or refused(reason) when it aborts: an Abort kept as data, so it can go in a list (Rust's Result is the influence).",
    [valueOrAbort]: "The value in done(value); refused(reason) aborts with the reason again. attempt run backwards.",
    [emptyMap]: "The map with no entries.",
    [asMap]: "The map of a list of (key, value) tuples; when a key comes twice, the later one wins. Keys are kept in compare's order, so a map has one spelling and folds go in key order (Haskell's Data.Map, Rust's BTreeMap).",
    [put]: "The map with key holding value, in place of what it held.",
    [updateAt]: "The map with key holding change(what it held), or change(default) when it held nothing: one walk, where put(m, k, change(first(value at(m, k), default))) looks the key up twice. Counting is update at(counts, word, 0, partially(add, 1)). Haskell's Data.Map alter and Rust's entry API are the same job.",
    [lookup]: "What key holds; no answer when the map hasn't got it, so first(value at(m, k), else d) gives a default.",
    [remove]: "The map without key.",
    [hasKey]: "Whether the map holds key.",
    [mergeMaps]: "The entries of both maps; where both hold a key, the second's value wins.",
    [keys]: "The keys, in order.",
    [values]: "The values, in the order of their keys.",
    [entries]: "The entries as (key, value) tuples, in key order.",
    [mapSize]: "How many keys the map holds.",
    [emptySet]: "The set with no items.",
    [grow]: "The least set holding start and closed under more: with an item, the items more gives of it, as long as universe has them. grow(nodes, as set([a]), (x) ↦ neighbours of x) is the nodes reached from a. It ends within set size(universe) rounds, so it can't run forever (Kleene's and Knaster and Tarski's least fixed point, on a finite set).",
    [growRounds]: "A helper of grow: its rounds, counted down from universe's size. Not offered.",
    [settled]: "A list x with step(x) within tolerance of x (the sum of its parts' differences), reached by running step from start. It reads the rate q at which steps shrink off its first rounds (half way from the largest it sees to 1), counts the rounds it needs from q (Banach's bound), and stops once the step size d has d · q / (1 − q) ≤ tolerance. No answer when the steps don't shrink, or a later step shrinks by less than q, so it never runs forever. q is an estimate, so the answer is near a fixed point but not certainly within tolerance of it, and no answer may mean no fixed point or only a step slower than q. When a step's rate is known, as PageRank's damping is, settled by is given it, and its answer is within tolerance of the true fixed point.",
    [settledBy]: "settled with the rate given: each step is at most rate times the one before (0 ≤ rate < 1). No answer when a step breaks that.",
    [stepSize]: "A helper of settled: the sum of the differences of two lists' parts. Not offered.",
    [roundsNeeded]: "A helper of settled: the rounds counted from the rate and the step size. Not offered.",
    [settledRounds]: "A helper of settled: its counted rounds. Not offered.",
    [settlingRounds]: "A helper of settled: its first rounds, which read the rate. Not offered.",
    [asSet]: "The set of a list's items: in compare's order, each once.",
    [addItem]: "The set with item in it.",
    [removeItem]: "The set without item.",
    [has]: "Whether the set has item.",
    [union]: "The items in either set.",
    [intersection]: "The items in both sets.",
    [difference]: "The items of the first set that aren't in the second.",
    [items]: "The items, in order.",
    [setSize]: "How many items the set has.",
    [smallestItem]: "The set's smallest item, in compare's order; no answer when the set is empty, so first(smallest item(s), else d) gives a default. Nearest first in a set of pair(distance, place).",
    [largestItem]: "The set's largest item, in compare's order; no answer when the set is empty.",
    [emptyQueue]: "A queue with nothing in it. queued adds at the back, front of and dequeued take from the front: first in, first out.",
    [queueOf]: "A queue of the items, the first item at the front.",
    [queued]: "The queue with the item added at the back. Doesn't walk the queue.",
    [frontOf]: "The item at the front of the queue, the one queued longest ago; no answer when it's empty.",
    [dequeued]: "The queue without its front item; no answer when it's empty. Taking every item in turn walks each once.",
    [queueSize]: "How many items the queue holds. Kept, not counted.",
    [queueItems]: "The queue's items, front first.",
    [emptyPool]: "A pool with nothing in it. added to pool puts an item in and next key, asked just before, is the key it gets.",
    [nextKey]: "The key the next item added to the pool will get: one no item has had before.",
    [poolAdded]: "The pool with the item put in; next key, asked just before, is its key.",
    [poolItem]: "The item a key was given for; no answer when it was removed.",
    [replacedInPool]: "The pool with the item under the key replaced, the key still finding it; the pool as it is when the key finds nothing.",
    [removedFromPool]: "The pool without the item under the key. The key and every copy of it find nothing from now on.",
    [poolSize]: "How many items the pool holds.",
    [poolKeys]: "The keys of the pool's items, in the order the items were added.",
    [updatedInPool]: "The pool with each item changed by f; every item keeps its key.",
    [keptInPool]: "The pool with only the items that pass the test; the others are removed, and their keys find nothing.",
    [poolItems]: "The pool's items, in the order they were added.",
    [emptyPriorityQueue]: "A priority queue with nothing in it: prioritized adds an item with a priority, and soonest is the one with the lowest priority (in compare's order), of those the one added first.",
    [priorityQueueOf]: "A priority queue of (priority, item) pairs, added in the list's order: priority queue of([(2.5, \"b\"), (1.0, \"a\")]).",
    [prioritized]: "The queue with the item added at that priority. Two items may share a priority; they leave in the order they were added. A simulation's events: prioritized(events, now + delay, arrival(p)).",
    [soonest]: "The (priority, item) with the lowest priority, the earliest added of those; no answer when the queue is empty.",
    [withoutSoonest]: "The queue without its soonest item; no answer when it's empty. first(soonest(q), else …) and without soonest(q) are one simulation step.",
    [priorityQueueSize]: "How many items the priority queue holds.",
    [jsonRead]: "The Json value a JSON text spells (RFC 8259), json spelled run backwards: json read(\"[1, true]\") is json list([json number(1), json bool(true)]). Stops on text that isn't JSON.",
    [dateOf]: "The calendar date of a year, a month (1 to 12) and a day of that month: date of(2026, 11, 3). Stops on a month or day the calendar hasn't, such as 30 February.",
    [dateYear]: "The date's year.",
    [dateMonth]: "The date's month, 1 to 12.",
    [dateDay]: "The date's day of its month.",
    [leapYear]: "Whether the year has 29 February: every fourth year, but not a century unless it is a fourth century (2000 is, 1900 isn't).",
    [daysInMonth]: "How many days a month (1 to 12) of a year has: days in month(2024, 2) is 29. A month outside 1 to 12 gives 31; date of checks its parts.",
    [dayNumber]: "The date counted in days from 1970-01-01, which is 0; a date before it is negative. Howard Hinnant's days_from_civil.",
    [dateOfDay]: "The date a day number names, the other way from day number: date of day number(0) is 1970-01-01. Howard Hinnant's civil_from_days.",
    [weekday]: "The date's day of the week, 1 for Monday to 7 for Sunday (ISO 8601): weekday(date of(1970, 1, 1)) is 4, a Thursday.",
    [addedDays]: "The date this many days later, or earlier for a negative count: added days(date of(2024, 2, 28), 1) is 2024-02-29.",
    [daysBetween]: "How many days from the first date to the second, negative when the second is earlier.",
    [dateRead]: "The date an ISO 8601 text writes, year-month-day: date read(\"2026-11-03\") is date of(2026, 11, 3), the other way from date text. A year past 9999 reads without its + too. Stops on any other text, or a day the calendar hasn't.",
    [timeOf]: "The time of day of an hour (0 to 23), a minute and a second (0 to 59): time of(9, 5, 0). Stops on any other.",
    [timeHour]: "The time's hour, 0 to 23.",
    [timeMinute]: "The time's minute, 0 to 59.",
    [timeSecond]: "The time's second, 0 to 59.",
    [secondsOfDay]: "The time as seconds from midnight, 0 to 86399.",
    [timeOfSeconds]: "The time of day so many seconds from midnight, wrapping round: time of seconds(90000) is 01:00:00, and a negative count goes back from midnight.",
    [timeText]: "The time as ISO 8601 writes it, hour:minute:second: time text(time of(9, 5, 0)) is \"09:05:00\".",
    [secondsD]: "So many seconds, as a duration: a duration is a Float64 in seconds (s), so seconds(90) is minutes(1.5) and units check it isn't added to a length.",
    [minute]: "So many minutes as a duration, 60 s each: minutes(5) is 300 s.",
    [hour]: "So many hours as a duration, 3600 s each: hours(2) is 7200 s.",
    [day]: "So many days as a duration, 86400 s each. A calendar day can be longer or shorter where clocks change; this is the day of UTC.",
    [instantOf]: "The instant so many seconds after 1970-01-01 00:00:00 UTC (POSIX time, leap seconds not counted): instant of(0) is 1970-01-01T00:00:00Z.",
    [secondsSince]: "The instant as seconds since 1970-01-01 00:00:00 UTC, the other way from instant of.",
    [laterBy]: "The instant a duration after this one, earlier for a negative duration: later by(start, hours(2)).",
    [durationBetween]: "The duration from the first instant to the second, negative when the second is earlier.",
    [instantAt]: "The instant a date and a time of day name in UTC: instant at(date of(1970, 1, 2), time of(0, 0, 0)) is a day after instant of(0).",
    [dateAt]: "The date in UTC at an instant.",
    [timeAt]: "The time of day in UTC at an instant, in whole seconds (a fraction of a second is dropped).",
    [instantText]: "The instant as ISO 8601 writes it in UTC, whole seconds: instant text(instant of(0)) is \"1970-01-01T00:00:00Z\".",
    [instantRead]: "The instant an ISO 8601 text writes, year-month-dayThour:minute:second then Z for UTC or an offset ±hh:mm: instant read(\"2026-11-04T12:30:00+03:00\") is the same instant as instant read(\"2026-11-04T09:30:00Z\"). The other way from instant text and instant text in. Stops on any other text.",
    [offsetText]: "An offset from UTC as ISO 8601 writes it, in whole minutes: offset text(hours(3)) is \"+03:00\", offset text(seconds(0)) is \"Z\". Part of a minute is rounded down: 30 seconds is \"Z\", 30 seconds below 0 \"-00:01\".",
    [instantInZone]: "The instant at a date and time on the clocks of a time zone by its IANA name: instant in zone(date of(2026, 7, 1), time of(10, 30, 0), \"Europe/London\") is the instant 09:30 UTC. Where clocks jump ahead, a time they skip lands as far after the jump (01:30 on the day London goes to summer time is 02:30 summer time); where they go back, a time shown twice is the earlier one. No answer for a zone the computer doesn't know.",
    [instantTextInZone]: "The instant as ISO 8601 writes it in a time zone by its IANA name, with that zone's offset at that instant (summer time included): instant text in zone(instant read(\"2026-07-01T09:30:00Z\"), \"Europe/London\") is \"2026-07-01T10:30:00+01:00\". No answer for a zone the computer doesn't know. instant text in zone(i, my time zone()) is the user's own.",
    [instantTextIn]: "The instant as ISO 8601 writes it where clocks are this far ahead of UTC: instant text in(instant read(\"2026-11-04T09:30:00Z\"), hours(3)) is \"2026-11-04T12:30:00+03:00\". A fixed offset, not a time zone's rules.",
    [durationText]: "The duration as ISO 8601 writes it, in hours, minutes and whole seconds: duration text(minutes(90)) is \"PT1H30M\", a negative one \"-PT45S\", none \"PT0S\" (java.time's Duration, Temporal's sign). A part of a second is rounded down, before the sign: half a second is \"PT0S\", and half a second below 0 is \"-PT1S\".",
    [durationRead]: "The duration an ISO 8601 text writes, PT then hours H, minutes M and seconds S in that order, any of them left out: duration read(\"PT1H30M\") is minutes(90). The other way from duration text. Stops on any other text.",
    [currentInstant]: "The instant now, from the program's clock (Time): instant text(current instant()) is the time in UTC. In a test, simulated runs it on a clock that starts at instant of(0).",
    [waitFor]: "Waits for a duration (Wait): wait for(seconds(2)). The same as wait with the duration in milliseconds.",
    [timeRead]: "The time an ISO 8601 text writes, hour:minute:second in two digits each, the other way from time text. Stops on any other text.",
    [dateText]: "The date as ISO 8601 writes it, year-month-day: date text(date of(2026, 11, 3)) is \"2026-11-03\". A year before 0 has a - in front, and one past 9999 a + and all its digits: +12345-01-02.",
    [embeddings[0]]: "Int in Float64: n as the Float64 nearest it, exact up to 2⁵³; + − · agree as closely as Float64 rounds.",
    [jsonIndented]: "The Json value as text over lines, each item and field on a line of its own and indented step spaces a level: the same text as JavaScript's JSON.stringify(value, null, step). A step below 1 prints it on one line, as json printed.",
    [jsonField]: "The value of an object's field with this name, the first if there are several. No answer for a missing field or a value that isn't an object.",
    [jsonAsNumber]: "The Float64 a json number holds; no answer for any other kind.",
    [jsonAsText]: "The Text a json text holds; no answer for any other kind.",
    [jsonAsBool]: "The Bool a json bool holds; no answer for any other kind.",
    [jsonAsList]: "The items a json list holds; no answer for any other kind.",
    [csvPrinted]: "Rows of fields as CSV text (RFC 4180), a line each: a field with a comma, a quote or a line break is quoted, its quotes doubled, and a row of one empty field is \"\" in quotes. A row with no fields is an empty line, which reads back as one empty field, or at the end as no row.",
    [csvRecords]: "The records of a CSV text whose first line names its columns, each a map from those names to the row's fields: csv records(\"name,age\\nAda,36\") is one map, name to Ada and age to 36 (Python's csv.DictReader). A short row leaves the last names out.",
    [csvOfRecords]: "A CSV text of records, the other way from csv records: the column names as its first line, then each record's value at each name, empty where it has none (Python's csv.DictWriter).",
    [csvRows]: "The rows of fields a CSV text holds (RFC 4180), the other way from csv printed: quoted fields may hold commas, doubled quotes and line breaks; lines end in LF or CRLF. Stops when the text ends inside a quoted field.",
    [jsonSpelled]: "Every JSON text that spells a Json value (RFC 8259), the one json printed writes first: blanks between the tokens, and each character as itself or escaped. Run backwards it reads JSON. A number is spelled as show writes it first, then any way json read reads it (1.0, 1e3).",
    [blank]: "Spaces, tabs, line ends and carriage returns between a text's tokens: \"\" first, then any run of them. A printer that writes it prints none, and reads any.",
    [jsonCharSpelled]: "Every way a JSON string spells a character: as json character writes it first, then \\uXXXX in lower and upper case, then its short escape (\\t, \\/ and the others).",
    [jsonPrinted]: "The JSON text of a Json value (RFC 8259): json printed(json object([(\"a\", json list([json number(1), json null]))])) is {\"a\":[1,null]}. Text is quoted with \", \\ and control characters escaped. A number has the fewest digits that read back as the same Float64: 0.1 + 0.2 is 0.30000000000000004, where show writes 0.3.",
    [base64Of]: "The bytes as Base64 text (RFC 4648): every three bytes as four characters from A to Z, a to z, 0 to 9, + and /, with = filling the last group: base64 of(utf8 of(\"hi\")) is \"aGk=\".",
    [bytesOfBase64]: "The bytes a Base64 text holds, the other way from base64 of. The = at the end may be left out. Stops on a character Base64 hasn't, an = anywhere else, or a text cut short.",
    [hexOf]: "The bytes as hex text, two digits a byte: hex of(bytes of([0, 255])) is \"00ff\".",
    [bytesOfHex]: "The bytes a hex text holds, two digits a byte in either case. Stops on anything else.",
    [bytesOf]: "The bytes with these items, each a whole number from 0 to 255: bytes of([104, 105]) is the bytes of \"hi\". Stops when an item isn't a byte.",
    [byteItems]: "The bytes as their list of Ints, each 0 to 255.",
    [byteCount]: "How many bytes there are.",
    [word32At]: "The little-endian 4-byte word at a position of baked bytes, 0 outside them. A helper of a bake's decoder (G16), not offered.",
    [int32At]: "The signed 32-bit Int at a position of baked bytes. A helper of a bake's decoder (G16), not offered.",
    [doublings]: "So many powers of two, each twice the one before. A helper of baked float32 at, not offered.",
    [f32Powers]: "2^(j − 150) for j from 0 to 299, every power a Float32 needs. A helper of baked float32 at, not offered.",
    [f64Powers]: "2^(j − 1074) for j from 0 to 2045, every power a Float64 needs. A helper of baked float64 at, not offered.",
    [float64At]: "The Float64 whose 64 bits are at a position of baked bytes, the low word first, exactly; infinities and NaN read as 0. A helper of a bake's decoder (G16), not offered.",
    [bakedBytes]: "A bake's bytes by its key: as written, none, so a bake's decoder gives its definition's body; a compiled program asks its target instead (G16). Not offered.",
    [wordBytes]: "A word's bytes, so many of them, the lowest first. A helper of a bake's encoder (G16), not offered.",
    [powerAtMost]: "The largest position up to high whose power, times a scale, is at most a size, a bit at a time. A helper of a bake's encoder (G16), not offered.",
    [float32Bytes]: "A Float32's 4 bytes (IEEE 754 binary32), little-endian, which baked float32 at reads back exactly. A helper of a bake's encoder (G16), not offered.",
    [float64Bytes]: "A Float64's 8 bytes (IEEE 754 binary64), little-endian, which baked float64 at reads back exactly. A helper of a bake's encoder (G16), not offered.",
    [int32Bytes]: "A signed 32-bit Int's 4 bytes, little-endian; an Int outside 32 bits stops. A helper of a bake's encoder (G16), not offered.",
    [float32At]: "The Float32 whose 32 bits are at a position of baked bytes, exactly; infinities and NaN read as 0. A helper of a bake's decoder (G16), not offered.",
    [byteAt]: "The byte at a position counted from 0, or otherwise where there is none: byte at(utf8 of(\"hi\"), 1, 0) is 105.",
    [utf8Of]: "The text's UTF-8 bytes (RFC 3629): each character's code point in one to four bytes. utf8 of(\"é\") is [195, 169].",
    [textOfUtf8]: "The text UTF-8 bytes spell, the other way from utf8 of. Stops on bytes that aren't UTF-8: a following byte where a character starts, a character spelled in more bytes than it needs, or the bytes ending inside a character.",
    [tensorOf]: "The tensor with this shape and these items, the last axis changing fastest: tensor of([2, 3], [1, 2, 3, 4, 5, 6]) has rows [1, 2, 3] and [4, 5, 6]. Stops when the items don't fill the shape.",
    [tensorItemsArray]: "The items as an array, the last axis changing fastest: the tensor's own, not copied.",
    [tensorOfArray]: "tensor of, its items an array: kept as they are, not copied. Stops when the items don't fill the shape.",
    [tensorShape]: "A tensor's axis lengths: [2, 3] for a 2 × 3 one, [] for a single number.",
    [tensorItems]: "A tensor's items, the last axis changing fastest.",
    [rank]: "How many axes a tensor has: 2 for a matrix, 1 for a vector, 0 for a single number.",
    [tensorSize]: "How many items a tensor has: its axis lengths multiplied.",
    [tensorEntry]: "The item at an index, one position per axis from 0: tensor entry(t, [1, 2]) is row 1, column 2. No answer outside the shape.",
    [tensorMap]: "Each item through f, the shape kept.",
    [tensorZipWith]: "f of the two tensors' items at each index. Stops when their shapes differ, and says both.",
    [reshaped]: "The same items read with another shape of the same size: a 2 × 3 tensor reshaped to [3, 2] or [6]. Stops when the sizes differ.",
    [contracted]: "The product of two tensors summed over each pair of axes in pairs, (axis of the first, axis of the second), of the same length; the axes left, the first's then the second's, are the result's (Einstein summation, numpy.einsum). Matrix product is contracted(a, b, [(1, 0)]), a dot product contracted(u, v, [(0, 0)]), the outer product contracted(a, b, []).",
    [transposedBy]: "The tensor with its axes reordered: axis order[k] becomes axis k. transposed by(m, [1, 0]) is a matrix's transpose.",
    [traced]: "The sum over the diagonal of two axes of the same length: traced(m, 0, 1) is a square matrix's trace.",
    [withOpenFile]: "Runs body with the file at path kept open: next line() is its next line (none at the end), from its start, and write line(text) adds a line at its end; next bytes(count) and add bytes(bytes) do the same with bytes, read from the same place; the file is made if it isn't there. It is closed once when body ends, however it ends, so a file is never left open or used after closing: with open file(\"log.txt\", () => write line(\"started\")). Aborts if the file can't be opened or written.",
    [withState]: "Runs the action with get state and put state answered, starting from initial, and gives (its value, the last state): with state(0, () ↦ put state(get state() + 1)) is ((), 1).",
    [changeState]: "Puts f(the state) as the state: change state((n) ↦ n + 1).",
    [piped]: "Runs the consumer with each receive() answered by the producer's next send(item): some(item), or none once the producer has finished. The producer runs only as far as the consumer asks.",
    [sendSteps.type]: "A producer run to its next send: send(item, rest), where rest() runs it on to the send after, or done(value) once it has finished. A helper of piped. Not offered.",
    [sendSteps.steps]: "A helper of piped: the producer run to its first send. Not offered.",
    ...Object.fromEntries(matrixHelpers.map((d) => [d, "A helper of the matrix operations. Not offered."])),
    [contractedSlopesOfFirst]: "A helper of gradient: contracted's first input's slopes. Not offered.",
    [contractedSlopesOfSecond]: "A helper of gradient: contracted's second input's slopes. Not offered.",
    [priorityQueueItems]: "The queue's (priority, item) pairs, soonest first.",
    [smallestKey]: "The map's smallest key, in compare's order; no answer when the map is empty. value at(m, smallest key(m)) is what it holds.",
    [largestKey]: "The map's largest key, in compare's order; no answer when the map is empty.",
    ...Object.fromEntries(mapHelpers.map((d) => [d, "A helper of the map and set operations: a walk down the sorted list. Not offered."])),
    [mergeSorted]: "Two sorted lists as one. A helper of sort, not offered.",
    [addRun]: "A helper of sort: a sorted run added to the slots of runs, like adding 1 to a binary number. Not offered.",
    ...Object.fromEntries(gridHelpers.map((d) => [d, "A helper of neighbours on a grid (C292). Not offered."])),
    [onGrid]: "neighbours as C and WebAssembly find them (C292): the places on a grid of cells a little wider than reach, each compared with those in the cells around its own, so the lists are neighbours' own. Not offered: the compiler calls it for neighbours.",
    [reaches]: "Whether an item reaches here: its place within its own reach of it. A helper of within reach, not offered in the palette.",
    [withinReach]: "The items that reach here: those whose place is within their own reach of it, in the list's order. Places are points (any record of Float64s). Every item is compared as written; the compiler may find them by a grid over the places instead, which gives the same list.",
    [neighbours]: "Each item's neighbours: the positions of the other items whose places are within reach of its own, smallest first. Places are points (any record of Float64s). Every pair is compared as written; the compiler may find them by a grid or a tree instead, which give the same lists.",
    [near]: "Whether two Float64s agree to the precision floats carry: within 1e-9 of each other, relative to their size. equal is exact, so √2 · √2 isn't equal to 2, but it is near it.",
    [tableProduct]: "a · b in an algebra given by its multiplication table: each line says what two basis elements multiply to, as times(i, i, −1). Complex numbers, dual numbers and quaternions are each one table (ALGEBRA-TABLES.md).",
    ...Object.fromEntries(numberOnly.map((d) => [d, "The Float64-only version from before the one generic <, kept so programs saved before still open. Not offered: the generic one is."])),
    [trigF]: "How Float64 does Trig: its builtin sin, cos, tan, exp and log. Found by its type, so not offered: sin is.",
    [matrixTable]: "The multiplication table of n × n matrices, for table product, from rows of basis elements: E_ij · E_jl = E_il and every other product of two of them is 0. The numbers module's Mat2, Mat3 and Mat4 use it for their ·.",
    [cliffordReverse]: "x̃, the reverse of x in the algebra (clifford algebra makes one): each blade's vectors in the opposite order, so e₁₂ becomes −e₁₂ and vectors stay. A rotor R turns a vector v into R · v · R̃. In Cl(3, 0) the rotor that turns by θ in the e₁e₂ plane is cos(θ/2) − sin(θ/2)e₁₂, and the rotors 1, e₂₃, e₁₃, e₁₂ multiply as the quaternions do.",
    [cliffordSandwich]: "r · x · r̃ in the algebra (clifford algebra makes one): how a rotor or a motor moves x. In Cl(3, 0) a rotor turns vectors; in projective geometric algebra ([1, 1, 1, 0]) a motor turns and moves points, and two motors compose by their product.",
    [cliffordInverse]: "v⁻¹ for a versor v, ṽ / (v ṽ): a non-null vector's, a rotor's, a motor's or a blade's, for which v ṽ is a number. No answer when v ṽ isn't a number (v isn't a versor, such as 1 + e₁) or is 0 (a null vector such as e₀ in projective geometric algebra). clifford versor inverse(algebra, 2e₁) is ½e₁.",
    [cliffordReflect]: "n̂ · x · n⁻¹: x reflected in the plane (in n dimensions, the hyperplane) that is perpendicular to the vector n. In projective geometric algebra, n is a plane and x a point, which comes back with weight −1, the same point.",
    [cliffordProject]: "The part of the vector x that lies in the blade b, ½(x − b̂ x b⁻¹): onto a line when b is a vector, onto a plane when b is a bivector such as e₁e₂. b must not be null (b b̃ ≠ 0).",
    [cliffordExp]: "e^b for a bivector b whose square is a number: a rotor when b² < 0, 1 + b when b² = 0 (a translator in projective geometric algebra) and cosh/sinh when b² > 0. The rotor turning by θ in the plane B with B² = −1 is clifford exp(algebra, −θ/2 · B). When b² isn't a number (a field with E·B ≠ 0, a screw motion), it sums the series instead, by scaling and squaring.",
    [cliffordOuter]: "a ∧ b, the outer product in the algebra (clifford algebra makes one): e_A ∧ e_B is e_A e_B when the blades share no vector, else 0. Two vectors span a plane (e₁ ∧ e₂ = e₁₂), and a vector with itself gives 0.",
    [cliffordInner]: "a ⌋ b, the left contraction: e_A ⌋ e_B is e_A e_B when every vector of A is in B, else 0. A vector contracted with a bivector gives the vector in that plane at right angles to it (e₁ ⌋ e₁₂ = e₂); a vector with a vector is their dot product.",
    [cliffordGrade]: "x's grade-k part: only its parts on blades of k vectors. Grade 0 is the scalar, 1 the vector, 2 the bivector.",
    [cliffordDual]: "x's dual by complement: e_A becomes ± e_Ā, the blade of the vectors A doesn't have, signed so that e_A ∧ dual(e_A) is the pseudoscalar. It works in projective geometric algebra, whose pseudoscalar squares to 0.",
    [cliffordUndual]: "Undoes clifford dual: clifford undual(algebra, clifford dual(algebra, x)) is x.",
    [cliffordRegressive]: "a ∨ b, the regressive product, undual(dual(a) ∧ dual(b)): in projective geometric algebra the line through two points, or the point where two lines meet in the plane.",
    [cliffordPart]: "x's part on a blade named by its vectors, numbered from 1 in the order of the algebra's squares: clifford part(algebra, x, [1, 2]) reads e₁₂. In projective geometric algebra ([1, 1, 1, 0]) e₀ is vector 4. Another order flips the sign once per swap ([2, 1] reads −e₁₂), and a vector named twice reads 0.",
    [cliffordWithPart]: "x with its part on a blade, named by its vectors as clifford part names it, set to `value`, the other parts kept: clifford with part(algebra, zero, [1, 2], 2) is 2e₁₂. Several calls build a multivector by blade.",
    [cliffordProduct]: "a · b, the geometric product in the algebra (clifford algebra makes one): table product with the algebra's table.",
    [cliffordAlgebra]: "A Clifford algebra from its signature, built once: its basis vectors square to `squares` (1, −1 or 0 each; Cl(p, q, r) is p ones, q minus ones, r zeros), and your record type's parts are its blades in clifford table's order. It holds the multiplication table, so clifford sandwich, reflect, exp and the others take it and don't build a table on every call. Make it once, as a definition with its type: pga : Algebra Pga = clifford algebra([1, 1, 1, 0]).",
    [cliffordTable]: "The multiplication table of a Clifford algebra, for table product: its basis vectors square to `squares` (1, −1 or 0 each; Cl(p, q, r) is p ones, q minus ones, r zeros), and your record type's parts are its blades in the order 1, e₁, e₂, e₁e₂, e₃, e₁e₃, e₂e₃, e₁e₂e₃, … . clifford table([−1]) is the complex numbers, [0] the dual numbers, [1] the split-complex ones, [−1, −1] the quaternions (i = e₁, j = e₂, k = e₁e₂), [1, 1, 1] Cl(3, 0) and [1, 1, 1, 0] projective geometric algebra (ALGEBRA-TABLES.md).",
    ...Object.fromEntries(divisions.map((d) => [d, "How this number type divides (Division), rounds down (Rounding), takes a whole power (Power) or is read from text (Reading): its own. Found by its type, so not offered: divide, floor, whole part and power are."])),
    ...Object.fromEntries(showns.map((d) => [d, "How this number type shows (Shown): `show any` uses it. Found by its type, so not offered."])),
    ...Object.fromEntries(bitses.map((d) => [d, "This type's and, or, xor and shifts (Bits). Found by its type, so not offered: bits and, bits or, bits xor, shifted up and shifted down are."])),
    ...Object.fromEntries(wordHelpers.map((d) => [d, "One of a word's own operations, kept to its n bits. Found by its type through Arithmetic, Ordered, Bits or Shown, so not offered."])),
    [intShiftUp]: "x shifted up n places: x · 2ⁿ. Int's shifted up in Bits.",
    ...Object.fromEntries(wordMakers.map((d, i) => [d, `The ${WORD_SIZES[i]}-bit word of an Int: its low ${WORD_SIZES[i]} bits, so as word8(300) is 44 and as word8(−1) is 255. + − · wrap around, < is unsigned, and bits and, or, xor and shifts work on it. Its bits are the Int in its field bits.`])),
    ...Object.fromEntries(arithmetics.map((d) => [d, "How this number type does + − · −x (Arithmetic) or < (Ordered): its own operations. Found by its type, so not offered: + and < are."])),
    [ticketId]: "The same ticket with what it gives forgotten (a Ticket Unit), so tickets of different types can go in one list for any of.",
    [anyOf]: "A ticket for whichever of these tickets is ready first: await(any of(tickets)) gives its position, from 0.",
    [together]: "Runs the actions side by side: each runs until it awaits a ticket, and whichever ticket is ready first goes on, until every action has its value. The values come back in the actions' order (as JavaScript's Promise.all).",
    [race]: "Runs the actions side by side, as together does, and gives the value of the first to finish; the others are dropped where they wait (as JavaScript's Promise.race).",
    [within]: "The action's value as some(value) if it finishes within this many milliseconds, or none if the timer is ready first; the action is then dropped where it waits.",
    [simulated]: "Runs the action in a simulated world for tests: its timers, now and wait on a clock that starts at 0 and never really waits, and when several tickets are ready at the same moment, which goes on is picked with a second stream of numbers from the same seed, apart from the action's own Random (seeded by seed), so the same seed gives the same schedule every run, even after the action draws more or fewer numbers; another seed may give another, so an order that goes wrong is a seed to paste into a test (FoundationDB's deterministic simulation).",
    ...Object.fromEntries(awaitHelpers.map((d) => [d, simulatedHelpers.includes(d) ? "A helper of simulated. Not offered in the palette." : "A helper of together and race. Not offered in the palette."])),
    [applied]: "A helper of inverse: f(x), as a definition solve can name. Not offered in the palette.",
  };
  const p = publish(merge(prelude, std, k.code), k.names, [...offered, onto, addedAtEnd, applied, ...awaitHelpers, ...arithmetics, trigF, cosBySin, sinByCos, polarBy, sinByPolar, cosByPolar, polarF, unpolarF, asinBy, acosBy, asinF, acosF, ...numberOnly, ...perTypeShows, ...textOnly, numberedFrom, positionFrom, ...divisions, ...showns, ...bitses, intShiftUp, ...wordHelpers, mergeSorted, addRun, mergeByKey, addRunByKey, leastKeyed, firstByKey, ...mapHelpers, growRounds, stepSize, roundsNeeded, settledRounds, settlingRounds, ...matrixHelpers, contractedSlopesOfFirst, contractedSlopesOfSecond, sendSteps.type, sendSteps.steps, onGrid, ...gridHelpers, ...poolShaped, ...laws, ...bakeHelpers], merge(prelude, std));
  if (!p.ok) throw new Error(`the prelude can't be published: ${p.reason}`);
  const at = (d: Id) => p.rename.get(d)!;
  const notes = Object.fromEntries(Object.entries(comments).map(([d, c]) => [at(d), c]));
  return makeModule("prelude", p.code, p.names, offered.map(at), p.pins, notes, [addedAtEnd, ...awaitHelpers, ...numberOnly, ...perTypeShows, ...textOnly, numberedFrom, positionFrom, ...divisions, ...showns, ...bitses, intShiftUp, ...wordHelpers, mergeSorted, addRun, mergeByKey, addRunByKey, leastKeyed, firstByKey, ...mapHelpers, growRounds, stepSize, roundsNeeded, settledRounds, settlingRounds, ...matrixHelpers, contractedSlopesOfFirst, contractedSlopesOfSecond, sendSteps.type, sendSteps.steps, onGrid, ...gridHelpers, ...arithmetics, trigF, cosBySin, sinByCos, polarBy, sinByPolar, cosByPolar, polarF, unpolarF, asinBy, acosBy, asinF, acosF, ...poolShaped, ...laws, ...bakeHelpers].map(at));
}
