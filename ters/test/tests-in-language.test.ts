// Tests in the language (TESTS-IN-THE-LANGUAGE.md, BACKLOG T7a): a test is
// a definition that performs Check's `expect`. It runs on its saved inputs,
// then on small values of its inputs' types, smallest first, and every
// failing expect is reported with the inputs it failed on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { bool } from "../src/lang/run.ts";
import { ARITH, CHECK_OP, DIVIDE, INT_OPS, LIST, S } from "../src/lang/std.ts";
import { bySize, runTests, savedFrom, smallValues, testsIn } from "../src/lang/tests.ts";
import { INT, NUMBER } from "../src/lang/types.ts";
import type { Id } from "../src/model.ts";

const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;

function program() {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const expect = (holds: Id, what: string) => k.call(CHECK_OP, holds, k.lit(what));
  const P = k.type("Point", [], [["point", [["x", () => k.tref(INT)], ["y", () => k.tref(INT)]]]]);
  const defs = {
    twice: def("reverse twice", ["xs"], (xs) => expect(k.equal(k.call(lib("reverse"), k.call(lib("reverse"), xs)), xs), "reverse twice is the list")),
    short: def("lists are short", ["xs"], (xs) => expect(k.call(INT_OPS.less, k.call(lib("length"), xs), k.int(3)), "shorter than 3")),
    both: def("two expects", ["n"], (n) => k.let("a", expect(k.call(INT_OPS.less, n, k.int(2)), "n < 2"), () => expect(k.call(INT_OPS.less, k.int(-2), n), "−2 < n"))),
    swap: def("itself", ["x"], (x) => expect(k.equal(x, x), "a value is itself")),
    plain: def("not a test", ["n"], (n) => k.call(INT_OPS.add, n, k.int(1))),
  };
  // Typed: the lists hold Ints.
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  return { code, names, info, defs, P };
}

test("a test is a definition whose row has Check, and nothing else marks it", () => {
  const p = program();
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  assert.deepEqual(testsIn(p.info, Object.values(p.defs)).sort(), [p.defs.twice, p.defs.short, p.defs.both, p.defs.swap].sort());
});

test("ters test: every failure, with the smallest inputs first; a law that holds passes", () => {
  const p = program();
  const results = new Map(runTests(p.code, p.info, p.names, Object.values(p.defs)).map((r) => [r.def, r]));
  assert.equal(results.get(p.defs.plain), undefined);
  const twice = results.get(p.defs.twice)!;
  assert.deepEqual(twice.failures, []);
  assert.ok(twice.cases > 10, `${twice.cases}`);
  // Lists of up to three small Ints: the first too long is three zeros.
  const short = results.get(p.defs.short)!;
  assert.deepEqual(short.failures[0], { inputs: ["[0, 0, 0]"], what: ["shorter than 3"] });
  // Both expects run, and each failing one is reported.
  const both = results.get(p.defs.both)!;
  assert.deepEqual(both.failures.map((f) => [f.inputs[0], f.what]), [["2", ["n < 2"]], ["-2", ["−2 < n"]], ["3", ["n < 2"]], ["-3", ["−2 < n"]]]);
  // A law for any type runs at Int.
  assert.deepEqual(results.get(p.defs.swap)!.failures, []);
  assert.equal(results.get(p.defs.swap)!.cases, 7);
});

test("saved inputs run first", () => {
  const p = program();
  const [r] = runTests(p.code, p.info, p.names, [p.defs.short], { [p.defs.short]: [{ inputs: ["[5, 6, 7, 8]"] }] });
  assert.deepEqual(r.failures[0], { inputs: ["[5, 6, 7, 8]"], what: ["shorter than 3"] });
});

test("an accepted answer makes any definition a test (T7b)", () => {
  const p = program();
  const d = p.defs.plain;
  const [ok] = runTests(p.code, p.info, p.names, [d], { [d]: [{ inputs: ["2"], answer: "3" }] });
  assert.deepEqual([ok.cases, ok.failures], [1, []]);
  const [bad] = runTests(p.code, p.info, p.names, [d], { [d]: [{ inputs: ["2"], answer: "4" }, { inputs: ["oops"], answer: "1" }] });
  assert.deepEqual(bad.failures, [
    { inputs: ["2"], what: ["gives 3, accepted 4"] },
    { inputs: ["oops"], what: ["its saved inputs don't read as values any more"] },
  ]);
  // Inputs without an answer don't make a plain definition a test.
  assert.deepEqual(runTests(p.code, p.info, p.names, [d], { [d]: [{ inputs: ["2"] }] }), []);
});

test("examples.json: the old form reads as inputs, the new form keeps answers", () => {
  assert.deepEqual(savedFrom({ a: ["1", "2"], b: [{ inputs: ["3"], answer: "4" }, { inputs: ["5"] }, { nope: 1 }] }), {
    a: [{ inputs: ["1", "2"] }],
    b: [{ inputs: ["3"], answer: "4" }, { inputs: ["5"] }],
  });
});

test("small values: smallest first, and records from their fields", () => {
  const p = program();
  assert.deepEqual(smallValues({ t: "con", id: NUMBER, args: [] }, p.code), [0, 1, -1, 0.5, 1e-9, 3]);
  const lists = smallValues({ t: "con", id: LIST, args: [{ t: "con", id: INT, args: [] }] }, p.code)!;
  assert.equal(lists.length, 1 + 3 + 9 + 27);
  const points = smallValues({ t: "con", id: p.P.def, args: [] }, p.code)!;
  assert.deepEqual(points.slice(0, 3).map((v) => (v as { fields: number[] }).fields), [[0, 0], [0, 1], [1, 0]]);
  assert.deepEqual(bySize([[1, 2], [bool(false), bool(true)]], 3), [[1, bool(false)], [1, bool(true)], [2, bool(false)]]);
});

test("a function input takes each of the program's definitions that fit, shown by name (T7e14a)", () => {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const one = def("add one", ["n"], (n) => k.call(INT_OPS.add, n, k.int(1)));
  const dbl = def("double", ["n"], (n) => k.call(INT_OPS.add, n, n));
  const len = def("size", ["xs"], (xs) => k.call(lib("length"), xs));
  const grows = def("grows", ["f", "x"], (f, x) => k.call(CHECK_OP, k.call(INT_OPS.less, x, k.call(f, x)), k.lit("f(x) > x")));
  const defs = [one, dbl, len, grows];
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = runTests(code, info, names, defs).find((x) => x.def === grows)!;
  // add one and double fit Int → Int; size, and the law itself, do not.
  assert.deepEqual([...new Set(r.failures.map((f) => f.inputs[0]))], ["double"]);
  assert.deepEqual(r.failures[0], { inputs: ["double", "0"], what: ["f(x) > x"] });
  // Six cases a function (T7e14c), as agreement.test takes.
  assert.equal(r.cases, 12);
});

test("a law over any function takes its other inputs at each function's own types", () => {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const one = def("add one", ["n"], (n) => k.call(INT_OPS.add, n, k.int(1)));
  const rev = def("reversed", ["xs"], (xs) => k.call(lib("reverse"), xs));
  const changes = def("changes", ["f", "x"], (f, x) => k.call(CHECK_OP, k.call(S.not, k.equal(k.call(f, x), x)), k.lit("f(x) isn't x")));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = runTests(code, info, names, [one, rev, changes]).find((x) => x.def === changes)!;
  // add one runs on Ints and always changes them; reversed on lists, and
  // the empty list and a one-item list come back the same.
  assert.deepEqual(r.failures.slice(0, 2).map((f) => f.inputs), [["reversed", "[]"], ["reversed", "[0]"]]);
});

// A whole literal that is divided is an exact fraction where nothing
// settles it (L299r), so the function's inputs are fractions too: given
// the Int 0, its fractions' multiply met a plain number (I9053).
test("a function over any number that divides is tried at fractions", () => {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const bright = def("bright", ["s"], (s) => k.call(S.first, k.thunk(() => k.call(DIVIDE, k.call(ARITH.mul, s, s), k.call(ARITH.sub, k.lit(1), k.call(ARITH.mul, s, s)))), k.thunk(() => k.lit(127))));
  const same = def("same again", ["f", "x"], (f, x) => k.call(CHECK_OP, k.equal(k.call(f, x), k.call(f, x)), k.lit("f(x) is f(x)")));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const r = runTests(code, info, names, [bright, same]).find((x) => x.def === same)!;
  assert.equal(r.error, undefined);
  assert.deepEqual([r.cases, r.failures], [6, []]);
});

// Every test runs on one runner, so a value they share is worked out once:
// glider-page's land takes over a minute, and each law made its own (I9070).
test("a value two tests read is worked out once", () => {
  const k = new Lang(LIBRARY.code);
  const land = k.def("land"), one = k.def("is itself"), two = k.def("is 100");
  k.define(land, k.call(INT_OPS.add, k.int(40), k.int(60)));
  k.define(one, k.fn(["n"], (n) => k.call(CHECK_OP, k.equal(k.x(land), k.call(INT_OPS.add, k.x(land), k.call(INT_OPS.sub, n, n))), k.lit("itself"))));
  k.define(two, k.fn(["n"], (n) => k.call(CHECK_OP, k.equal(k.call(INT_OPS.add, k.x(land), k.call(INT_OPS.sub, n, n)), k.int(100)), k.lit("100"))));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  let made = 0;
  const results = runTests(code, info, names, [one, two], {}, { valuing: (d, on) => { if (d === land && on) made++; } });
  assert.deepEqual(results.map((r) => [r.error, r.failures]), [[undefined, []], [undefined, []]]);
  assert.equal(made, 1);
});

// A main's accepted answer (T7e15): run in its recorded world, its
// arguments, input and files given, and compared line by line with what
// it printed, wrote as errors, left in files and exited with.
test("main's accepted answer is checked in its recorded world", async () => {
  const { load } = await import("../../compiler/src/program.ts");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  for (const name of ["wc", "calc"]) {
    const p = load(name), main = p.own.defs.find((d) => p.pres.names[d] === "main")!;
    const saved = savedFrom(JSON.parse(readFileSync(join(import.meta.dirname, "../examples", name, "examples.json"), "utf8")));
    assert.ok(saved[main].length >= 2 && saved[main].every((s) => s.main), name);
    const [r] = runTests(p.code, p.info, p.pres.names, [main], saved);
    assert.deepEqual([r.failures, r.cases], [[], saved[main].length], name);
    // A changed answer is said, with the line that differs.
    const changed = { [main]: saved[main].map((s) => ({ ...s, main: { ...s.main!, printed: s.main!.printed.map((l) => `${l}!`), exit: s.main!.exit + 1 } })) };
    const [w] = runTests(p.code, p.info, p.pres.names, [main], changed);
    assert.equal(w.failures.length, saved[main].length, name);
    assert.ok(w.failures.every((f) => f.what.some((x) => x.startsWith("exits with"))), name);
  }
  // wc on two files: what it printed, line by line.
  const wc = savedFrom(JSON.parse(readFileSync(join(import.meta.dirname, "../examples/wc/examples.json"), "utf8")));
  assert.deepEqual(Object.values(wc)[0][1].main!.printed, ["       2       5      28 notes.txt", "       0       0       0 empty.txt", "       2       5      28 total"]);
});

// And compiled (T7e16): `ters test --compiled` runs main compiled to
// JavaScript through the core IR in each recorded world.
test("ters test --compiled checks main's accepted answers compiled", async () => {
  const { spawnSync } = await import("node:child_process");
  const { join } = await import("node:path");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../cli/ters.ts"), "test", join(import.meta.dirname, "../examples/calc"), "--compiled"], { encoding: "utf8" });
  assert.match(r.stdout, /✓ main compiled \(2 cases\)/, r.stdout + r.stderr);
});

// A definition whose number is left open runs at one kind, x / 60 on
// fractions: an accepted input goes in as that kind, and a text without its
// quotes, as in Run. A plain 1 stopped with a JavaScript error (I4025).
test("an accepted answer's inputs are read as Run reads them", () => {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: (x: Id) => Id) => { const d = k.def(name); k.define(d, k.fn(["x"], body)); return d; };
  const part = def("sixtieth", (x) => k.call(DIVIDE, x, k.lit(60))), loud = def("loud", (x) => k.call(lib("joined"), k.list(x, k.lit("!")), k.lit("")));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names);
  const results = runTests(code, info, names, [part, loud], {
    [part]: [{ inputs: ["1"], answer: "1/60" }, { inputs: ["1/2"], answer: "1/120" }, { inputs: ["0.1"], answer: "1/600" }],
    [loud]: [{ inputs: ["hey"], answer: '"hey!"' }],
  });
  assert.deepEqual(results.map((r) => [r.error, r.failures]), [[undefined, []], [undefined, []]]);
});
