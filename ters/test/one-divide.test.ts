// The one ÷ (BACKLOG L155, REVIEW-2026-11-02 §6): `divide` is Division's,
// an interface like Trig, resolved by type to Float64's, Rational's,
// Complex's, Dual's, Fixed's or Algebraic's own. Int has none. Dividing by
// 0 has no answer. Evaluated and compiled.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compiledMain } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { COMPLEX_TYPE, LIBRARY, FIXED_TYPE, RATIONAL_TYPE } from "../src/lang/library.ts";
import { runMain } from "../src/lang/run.ts";
import { ARITH, DIVIDE, DIVISION, INT_OPS, S, SHOW_ANY } from "../src/lang/std.ts";
import { NUMBER } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";
import { schemeNeeds, showIn, showType } from "../src/lang/types.ts";
const L = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;


function check(build: (k: Lang) => void) {
  const k = new Lang(LIBRARY.code);
  build(k);
  const code = base(k.code), names = baseNames(k.names);
  return { k, code, names, info: infer(code, names, undefined, checkOptions) };
}

const MAP = LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === "map")!;

// What main's lines print, shown: evaluated, then compiled to JS.
async function both(lines: (k: Lang, own: Record<string, Id>) => Id[], defs: (k: Lang) => Record<string, Id> = () => ({})): Promise<[string[], string[] | string]> {
  let main = "";
  const { code, names, info } = check((k) => { const own = defs(k); main = k.def("main"); k.define(main, k.thunk(() => k.seq(...lines(k, own).map((v) => k.call(S.print, k.call(SHOW_ANY, v)))))); });
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ran: string[] = [];
  runMain(code, info, main, { print: (s) => ran.push(s), names });
  // Or why the core IR doesn't compile it yet (C137's gaps).
  const compiled: string[] = [];
  try { compiledMain(code, info, names, { print: (s: string) => compiled.push(s) } as never); } catch (e) { return [ran, (e as Error).message]; }
  return [ran, compiled];
}

test("one divide at Float64, Rational, Complex and Fixed, and a definition of your own over it; by 0, no answer", async () => {
  const all = (k: Lang, f: () => string) => k.call(S.all, k.thunk(f));
  const [ran, compiled] = await both((k, own) => [
    all(k, () => k.call(DIVIDE, k.lit(3), k.lit(4))),
    all(k, () => k.call(DIVIDE, k.at(RATIONAL_TYPE, "1/2"), k.at(RATIONAL_TYPE, "3/4"))),
    all(k, () => k.call(DIVIDE, k.at(COMPLEX_TYPE, 2), k.x(L("i")))),
    all(k, () => k.call(DIVIDE, k.at(FIXED_TYPE, 1), k.at(FIXED_TYPE, 4))),
    all(k, () => k.call(own.half, k.at(RATIONAL_TYPE, "1/3"))),
    all(k, () => k.call(own.half, k.lit(5))),
    all(k, () => k.call(DIVIDE, k.lit(1), k.lit(0))),
    all(k, () => k.call(DIVIDE, k.at(RATIONAL_TYPE, 1), k.at(RATIONAL_TYPE, 0))),
  ], (k) => {
    const half = k.def("half");
    k.define(half, k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2))));
    return { half };
  });
  const want = ["[0.75]", "[2/3]", "[0 − 2i]", "[0.25]", "[1/6]", "[2.5]", "[]", "[]"];
  assert.deepEqual(ran, want);
  // A core IR gap (C137): Fixed's divide. (Rational's compiles since
  // whole numbers divided are fractions.)
  assert.equal(compiled, "Fixed has no Division");
});

// Two whole numbers written, divided, are the exact fraction (Ersagun,
// 2026-12-01): 1 divided by 3 was the Float64 0.333…, so three tenths
// weren't a tenth and two tenths. A Float64 beside them still settles it.
test("whole numbers divided are an exact fraction", async () => {
  const [ran, compiled] = await both((k) => [
    k.call(DIVIDE, k.lit(1), k.lit(3)),
    k.call(DIVIDE, k.lit(6), k.lit(3)),
    k.call(S.equal, k.call(ARITH.add, k.call(DIVIDE, k.lit(1), k.lit(10)), k.call(DIVIDE, k.lit(2), k.lit(10))), k.call(DIVIDE, k.lit(3), k.lit(10))),
    k.call(S.equal, k.call(ARITH.mul, k.call(DIVIDE, k.lit(1), k.lit(3)), k.lit(3)), k.lit(1)),
    k.call(DIVIDE, k.at(NUMBER, 1), k.lit(3)),
  ]);
  assert.deepEqual(ran, ["1/3", "2", "true", "true", "0.333333333"]);
  assert.deepEqual(compiled, ran);
});

// L299t: a whole value that isn't written divides the same way, and beside
// another type it turns into that type.
test("an Int value divided is an exact fraction", async () => {
  const [ran, compiled] = await both((k, own) => {
    const three = () => k.call(INT_OPS.add, k.int(1), k.int(2));
    return [
      k.call(DIVIDE, three(), k.lit(2)),
      k.call(DIVIDE, k.lit(1), three()),
      k.call(DIVIDE, three(), three()),
      k.call(S.equal, k.call(ARITH.mul, k.call(DIVIDE, k.lit(1), three()), k.lit(3)), k.lit(1)),
      k.call(DIVIDE, three(), k.at(NUMBER, 2)),
      // Given to a function that divides its input, too.
      k.call(own.half, three()),
      k.call(own.over, three(), k.lit(4)),
      // And as the items of a list, in a function written there (L299v):
      // the list says its input is an Int.
      k.call(MAP, k.list(three(), k.int(1)), k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2)))),
    ];
  }, (k) => {
    const half = k.def("half"); k.define(half, k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2))));
    const over = k.def("over"); k.define(over, k.fn(["x", "y"], (x, y) => k.call(S.first, k.thunk(() => k.call(DIVIDE, x, y)), k.thunk(() => k.lit(0)))));
    return { half, over };
  });
  assert.deepEqual(ran, ["1.5", "1/3", "1", "true", "1.5", "1.5", "0.75", "[1.5, 0.5]"]);
  assert.deepEqual(compiled, ran);
});

test("divide's type says Division; Int has none", () => {
  const half = check((k) => {
    const d = k.def("half"); k.define(d, k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2))));
    const o = k.def("over"); k.define(o, k.fn(["x", "y"], (x, y) => k.call(DIVIDE, x, y)));
  });
  const scheme = (name: string) => half.info.schemes.get(half.code.defs.find((x) => half.names[x] === name)!)!;
  // By 2 it never fails, at any type (L299k).
  const h = scheme("half");
  assert.equal(showType(h.type, half.names, undefined, h.subs ?? [], schemeNeeds(h), h.effectsAt), "(a) -> a where a has Division");
  const s = scheme("over");
  // Whether it may fail is its type's divide's (L88: a use does what the
  // implementation at its type does; by 0, Float64's and Rational's have
  // no answer), and its type says so (L233).
  assert.equal(showType(s.type, half.names, undefined, s.subs ?? [], schemeNeeds(s), s.effectsAt), "(a, a) -[a's Division]-> a where a has Division");
  assert.deepEqual(s.effectsAt?.map(([, iface]) => iface), [DIVISION]);
  assert.equal(showIn(s.type, half.names, half.info.subst), "(a, a) -[a's Division]-> a where a has Division");
  // A whole value divided is an exact fraction (L299t): the Ints turn into
  // the other side's type, or into a fraction when both are Int.
  const use = check((k) => { const u = k.def("use"); k.define(u, k.fn(["n"], (n) => k.call(DIVIDE, k.call(INT_OPS.add, n, k.int(2)), k.int(3)))); });
  assert.deepEqual(use.info.errors, []);
  const u = use.info.schemes.get(use.code.defs.find((x) => use.names[x] === "use")!)!;
  assert.equal(showType(u.type, use.names, undefined, u.subs ?? [], schemeNeeds(u), u.effectsAt), "(Int) -> Rational");
  // Where the answer has to be an Int there is no divide to use.
  const int = check((k) => { const u = k.def("use"); k.define(u, k.fn(["n"], (n) => k.call(INT_OPS.add, k.call(DIVIDE, n, n), k.int(3)))); });
  assert.deepEqual(int.info.errors.map((e) => e.message), ["Int has no divide: use quotient and remainder, or turn it into a Float64 (as float64) or a fraction (as fraction) first"]);
});

// I354: a / b typed reads Float64's / first, and the one ÷ where Float64's
// doesn't fit (Float32 here; Rational and Fixed alike), with its Choice
// where the divisor may be 0.
// Beside a name nothing has settled it is the one ÷ too, generic until
// something settles it, and at a Float64 it runs as Float64's (L299k).
test("/ typed at Float32 reads Division's divide, and beside an open name too", async () => {
  const { Session } = await import("../mcp/session.ts");
  const { join } = await import("node:path");
  const s = new Session(join(import.meta.dirname, "..", "examples", "fibonacci"));
  assert.match(s.eval("first(as float32(1.5) / as float32(0.5), else as float32(0))"), /= 3 : Float32/);
  assert.match(s.eval("(x) => x / 2.0"), /\(a\) -> a where a is a Number, and a has Division/);
  assert.match(s.eval("((x) => x / 2.0)(as float64(1))"), /= 0\.5 : Float64/);
  assert.match(s.eval("as float64(1) / 2"), /= 0\.5 : Float64/);
  // By a Float32 written that isn't 0 it always has an answer, as
  // Float64's (L125b, I416); by one that may be 0 it is a Choice.
  assert.match(s.eval("as float32(1.5) / as float32(0.5)"), /= 3 : Float32/);
  assert.throws(() => s.eval("as float32(1.5) / as float32(0)"), /Choice/);
});

// As Float64's `/` needs none (L125b). Before, the generic one said
// "unhandled effect: Choice" at a Float64, where x / 2 ran (L299k).
test("divide by a number known not to be 0 needs no first, at any type; by 0 it still does", async () => {
  const [ran, compiled] = await both((k, own) => [
    k.call(DIVIDE, k.at(NUMBER, 0.5), k.lit(2)),
    k.call(own.half, k.at(NUMBER, 5)),
    k.call(k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2))), k.at(NUMBER, 0.5)),
    // The divisor an input: the call's own inputs answer it, through a
    // definition that calls it too.
    k.call(own.over, k.at(NUMBER, 1), k.lit(4)),
    k.call(own.through, k.at(NUMBER, 1), k.lit(4)),
    // Its sign is known as Float64's / is: a root of a positive quotient
    // needs no first either (sqrt(0.5 / 2) said unhandled Choice).
    k.call(B.sqrt, k.call(DIVIDE, k.at(NUMBER, 0.5), k.lit(2))),
  ], (k) => {
    const half = k.def("half");
    k.define(half, k.fn(["x"], (x) => k.call(DIVIDE, x, k.lit(2))));
    const over = k.def("over");
    k.define(over, k.fn(["x", "y"], (x, y) => k.call(DIVIDE, x, y)));
    const through = k.def("through");
    k.define(through, k.fn(["x", "y"], (x, y) => k.call(over, x, y)));
    return { half, over, through };
  });
  const want = ["0.25", "2.5", "0.25", "0.25", "0.25", "0.5"];
  assert.deepEqual(ran, want);
  assert.deepEqual(compiled, want);
  // Evaluated only: the core IR has no Rational or Fixed divide yet (C137).
  const exact = await both((k) => [k.call(DIVIDE, k.at(RATIONAL_TYPE, "1/2"), k.at(RATIONAL_TYPE, 2)), k.call(DIVIDE, k.at(FIXED_TYPE, 1), k.at(FIXED_TYPE, 4))]);
  assert.deepEqual(exact[0], ["0.25", "0.25"]);
  const { info } = check((k) => { const main = k.def("main"); k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(DIVIDE, k.at(NUMBER, 1), k.at(NUMBER, 0)))))); });
  assert.match(info.errors.map((e) => e.message).join("\n"), /Choice/);
  const rooted = check((k) => { const main = k.def("main"); k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(B.sqrt, k.call(DIVIDE, k.at(NUMBER, -0.5), k.lit(2))))))); });
  assert.match(rooted.info.errors.map((e) => e.message).join("\n"), /Choice/);
  for (const by of [0, 4] as const) for (const name of ["over", "through"] as const) {
    const { info } = check((k) => {
      const over = k.def("over"); k.define(over, k.fn(["x", "y"], (x, y) => k.call(DIVIDE, x, y)));
      const through = k.def("through"); k.define(through, k.fn(["x", "y"], (x, y) => k.call(over, x, y)));
      const main = k.def("main"); k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(name === "over" ? over : through, k.at(RATIONAL_TYPE, 1), k.at(RATIONAL_TYPE, by))))));
    });
    assert.equal(/Choice/.test(info.errors.map((e) => e.message).join("\n")), by === 0, `${name} by ${by}`);
  }
});

// Before, the Choice of g's divide reached the row around the search:
// what a use does at its type was added only at the end, when gradient's
// row had become the one first lets through (L299k, #3685's main red).
test("gradient of a definition over the one divide, under first", async () => {
  const { Session } = await import("../mcp/session.ts");
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = join(mkdtempSync(join(tmpdir(), "one-divide-")), "p");
  mkdirSync(folder);
  writeFileSync(join(folder, "code.json"), JSON.stringify({ defs: [], nodes: {} }));
  writeFileSync(join(folder, "names.default.json"), "{}");
  const s = new Session(folder);
  s.define("g", "function", ["p"]);
  s.replace(/□#(\w+)/.exec(s.view("g"))![1], "divide(first(item at(p, 0), else 0.0), first(item at(p, 1), else 0.0))");
  assert.equal(s.errors(), "ok");
  assert.match(s.eval("g"), /\(Array a\) -\[a's Division\]-> a/);
  const p = "array of(list of(as float64(1), as float64(2)))";
  assert.equal(s.eval(`first(gradient(g)(${p}), else array of(list of()))`), "= array [0.5, -0.25] : Array Float64");
  assert.equal(s.eval(`all(gradient(g)(${p}))`), "= [array [0.5, -0.25]] : List (Array Float64)");
  assert.throws(() => s.eval(`gradient(g)(${p})`), /Choice/);
});
