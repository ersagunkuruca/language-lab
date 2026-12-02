// read number (L176, GAPS round 10 KL3): the Float64 a text spells.
// Evaluated and compiled.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { runMain } from "../src/lang/run.ts";
import { ARITH, INT_OPS, READ_NUMBER, S, SHOW_ANY, TEXT_OPS } from "../src/lang/std.ts";
const L = (name: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === name)!;


async function both(lines: (k: Lang) => Id[]): Promise<[string[], string[]]> {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(...lines(k).map((v) => k.call(S.print, k.call(SHOW_ANY, v))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ran: string[] = [];
  runMain(code, info, main, { print: (s) => ran.push(s), names });
  const compiled: string[] = [];
  compiledDefs(code, info, names, ["main"], { print: (s: string) => compiled.push(s) })["main"]();
  return [ran, compiled];
}

test("L176: read number reads decimals, signs and exponents, and nothing else", async () => {
  const texts = ["30.5", "-2", ".5", "1e-3", "+7.25E2", "0.1", "-0", "5.", "", "1,5", "abc", "1e400", "--1", "1e"];
  const want = ["30.5", "-2", "0.5", "0.001", "725", "0.1", "0", "5", "none", "none", "none", "none", "none", "none"];
  const [ran, compiled] = await both((k) => texts.map((t) => k.call(S.first, k.thunk(() => k.call(S.show, k.call(TEXT_OPS.readNumber, k.lit(t)))), k.thunk(() => k.lit("none")))));
  const unquote = (xs: string[]) => xs.map((x) => JSON.parse(x));
  assert.deepEqual(unquote(ran), want);
  assert.deepEqual(unquote(compiled), want);
});

// L330 (Ersagun's card, 2026-12-02): read number takes its number type
// from where it is used, as a literal does, and left open it is an exact
// fraction. Evaluated and compiled.
test("L330: read number is read at the type of where it is used, exactly when left open", async () => {
  const texts = ["30.5", "-2", ".5", "1e-3", "+7.25E2", "0.10", "-0", "5.", "007", "", "1,5", "abc", "--1", "1e", ".", "1.5.2", "1e2e3", "+-5", "1/3", "-7/2", "4/2", "1/0", "1/2/3", "/3", "1/", "0.5/2", "1/-3"];
  const open = ["30.5", "-2", "0.5", "0.001", "725", "0.1", "0", "5", "7", "none", "none", "none", "none", "none", "none", "none", "none", "none",
    // A fraction as show writes it (L352): whole over whole, not over 0.
    "1/3", "-3.5", "2", "none", "none", "none", "none", "none", "none"];
  const whole = ["none", "-1", "none", "none", "726", "none", "1", "6", "8", "none", "none", "none", "none", "none", "none", "none", "none", "none", "none", "none", "3", "none", "none", "none", "none", "none", "none"];
  const or = (k: Lang, v: () => Id) => k.call(S.first, k.thunk(() => k.call(SHOW_ANY, v())), k.thunk(() => k.lit("none")));
  const [ran, compiled] = await both((k) => [
    // Left open: the decimal itself.
    ...texts.map((t) => or(k, () => k.call(READ_NUMBER, k.lit(t)))),
    // As an Int (it meets an Int's add): only a whole number reads.
    ...texts.map((t) => or(k, () => k.call(INT_OPS.add, k.call(READ_NUMBER, k.lit(t)), k.int(1)))),
    // As a Float64 (it meets a Float64's show): the nearest one.
    k.call(S.first, k.thunk(() => k.call(S.show, k.call(READ_NUMBER, k.lit("0.1")))), k.thunk(() => k.lit("none"))),
    // Exactly: 0.1 read and 0.2 written are 0.3, and a large power of ten is itself.
    k.call(S.first, k.thunk(() => k.equal(k.call(ARITH.add, k.call(READ_NUMBER, k.lit("0.1")), k.lit(0.2)), k.lit(0.3))), k.thunk(() => k.false)),
    or(k, () => k.call(ARITH.add, k.call(READ_NUMBER, k.lit("1e30")), k.lit(0.5))),
    // Beside a whole literal it is still the fraction the text spells.
    or(k, () => k.call(ARITH.add, k.call(READ_NUMBER, k.lit("0.5")), k.lit(1))),
  ]);
  const unquote = (xs: string[]) => xs.map((x) => { try { return String(JSON.parse(x)); } catch { return x; } });
  const want = [...open, ...whole, "0.1", "true", "1000000000000000000000000000000.5", "1.5"];
  assert.deepEqual(unquote(ran), want);
  assert.deepEqual(unquote(compiled), want);
});
