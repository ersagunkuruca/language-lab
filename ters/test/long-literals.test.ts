// A number written with more digits than a Float64 holds keeps them all
// (L299f, after L299: "I type a number I expect that to be exactly that
// number until stated otherwise"). A plain literal carries its digits as
// written beside its value when the two differ (model.ts `digits`), a
// saved file keeps them (saved.ts), and where the number's type is exact,
// an Int or a fraction, it is those digits. Evaluated and compiled the
// same. (Text read in the editor hands the digits over in L299g.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { keptDigits } from "../src/lang/int.ts";
import { makeRunner } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import type { Id, NodeOf } from "../src/model.ts";
import { readSaved, savedForm } from "../src/saved.ts";
import { ARITH, SHOW_ANY } from "../src/lang/std.ts";
import { NUMBER } from "../src/lang/types.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";

test("only digits a Float64 doesn't hold are kept", () => {
  assert.equal(keptDigits("0.5"), undefined);
  assert.equal(keptDigits("1500.0"), undefined);
  assert.equal(keptDigits("1e3"), undefined);
  assert.equal(keptDigits("9007199254740993"), "9007199254740993");
  assert.equal(keptDigits("123456789.123456789"), "123456789.123456789");
  assert.equal(keptDigits("0.1234567890123456789"), "0.1234567890123456789");
  assert.equal(keptDigits("1e400"), undefined);
  assert.equal(keptDigits("abc"), undefined);
});

test("a saved file keeps a long number's digits, and writes them back", () => {
  const file = { nodes: { a: { kind: "lit", num: "123456789.123456789" }, b: { kind: "lit", num: "0.25" }, c: { kind: "lit", num: "12345678901234567890", of: "type.int" } }, defs: [] };
  const read = readSaved(structuredClone(file)) as unknown as { nodes: Record<string, NodeOf<"lit">> };
  assert.deepEqual(read.nodes.a, { id: "a", kind: "lit", value: 123456789.12345679, digits: "123456789.123456789" });
  assert.deepEqual(read.nodes.b, { id: "b", kind: "lit", value: 0.25 });
  assert.deepEqual(read.nodes.c, { id: "c", kind: "lit", value: "12345678901234567890", of: "type.int" });
  const back = savedForm(read) as unknown as { nodes: Record<string, Record<string, unknown>> };
  assert.equal(back.nodes.a.num, "123456789.123456789");
  assert.equal("digits" in back.nodes.a, false);
  assert.equal(back.nodes.b.num, "0.25");
});

test("a long number is exactly what was written where its type is exact", () => {
  const k = new Lang(LIBRARY.code);
  // A literal as the reader would make it: its value, and its digits when
  // the value isn't them.
  const lit = (text: string): Id => {
    const id = k.lit(Number(text)), digits = keptDigits(text);
    if (digits !== undefined) (k.code.nodes[id] as NodeOf<"lit">).digits = digits;
    return id;
  };
  const show = (name: string, x: () => Id) => { const d = k.def(name); k.define(d, k.call(SHOW_ANY, x())); return d; };
  const sum = show("sum", () => k.call(ARITH.add, lit("123456789.123456789"), lit("0.000000001")));
  const mixed = show("mixed", () => k.call(ARITH.add, lit("12345678901234567890"), lit("0.5")));
  const whole = show("whole", () => k.call(ARITH.add, lit("12345678901234567890"), lit("1")));
  const alone = show("alone", () => lit("12345678901234567890.5"));
  const small = show("small", () => k.call(ARITH.mul, lit("0.1234567890123456789"), lit("10")));
  // Where a use needs a Float64, it is the nearest one.
  const root = show("root", () => k.call(ARITH.add, lit("4.00000000000000000001"), k.at(NUMBER, 0)));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want = { sum: "123456789.12345679", mixed: "12345678901234567890.5", whole: "12345678901234567891", alone: "12345678901234567890.5", small: "1.234567890123456789", root: "4" };
  const r = makeRunner(code, info, { print: () => {}, names });
  assert.deepEqual(Object.fromEntries([["sum", sum], ["mixed", mixed], ["whole", whole], ["alone", alone], ["small", small], ["root", root]].map(([n, d]) => [n, r.value(d as Id)])), want);
  const defs = compiledDefs(code, info, names, Object.keys(want)) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, value(defs[n])])), want);
});
