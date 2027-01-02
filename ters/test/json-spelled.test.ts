// JSON as one relation (L72e1): `json spelled` gives every text that spells
// a value, the one json printed writes first; run backwards by descent it
// reads JSON with blanks between the tokens and escaped characters.

import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY } from "../src/lang/library.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, showValue, type Value } from "../src/lang/run.ts";
import { descentReader } from "../src/lang/descent.ts";
import { withNodes } from "../src/model.ts";

const L = (name: string) => Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === name && ["def", "builtin"].includes(LIBRARY.code.nodes[d]?.kind ?? ""))!;
const code = LIBRARY.code, names = LIBRARY.names;
const r = makeRunner(code, infer(code, names), { print: () => {}, names });
const first = (f: string, ...xs: Value[]) => (r.call(r.value(L(f)), ...xs) as Iterable<Value>)[Symbol.iterator]().next().value;
const shown = (v: Value | null) => (v === null ? "none" : showValue(v, code, names));
const read = descentReader(code, L("json spelled"), names);
const jsonRead = (t: string) => shown(first("json read", t));

const lines = ["null", "true", "[]", "[1,2.5,-3]", "{\"a\":[1,null],\"b\":\"x\\\"y\"}", "\"tab\\u0009 and \\\\\"", "[[],{},[{\"k\":false}]]"];

// Numbers read number reads and JSON hasn't (RFC 8259 §6), and ones it has
// that are as close to those as can be (I2082).
const notNumbers = ["01", "-01", "+1", ".5", "-.5", "1.", "1.e5", "00", "0123.5", "1e", "-", "1.5.2"];
const numbers = ["0", "-0", "0.5", "-0.5", "10", "100.25", "0e1", "1E+2", "1.5e-3", "0.05"];

test("json spelled's first spelling is json printed (L72e1)", () => {
  for (const line of lines) {
    const v = first("json read", line);
    assert.equal(first("json spelled", v), first("json printed", v), line);
  }
});

test("json spelled read backwards reads blanks and escapes as json read does (L72e1)", () => {
  const spaced = ["  [ 1 , 2.5 ,\n -3 ]", "[1.0, 1e3, -0.5E+2, 2.50]", "{ \"a\" : [ 1 ,null ] ,\t\"b\":\"x\\\"y\" }", "\"tab\\t \\u0041\\u00e9 \\/ \\u004A\"", "\"\\ud83c\\udf89!\"", "[ ]", "{\r\n}", "[\"\\b\\f\\n\\r\"]"];
  for (const line of [...lines, ...spaced]) {
    const want = jsonRead(line), got = read(line.trim(), 0);
    
    assert.equal(shown(got), want, line);
  }
  for (const bad of ["[1,]", "{\"a\" 1}", "[1 2]", "\"\\x\"", "nul", ...notNumbers]) assert.equal(read(bad, 0), null, bad);
});

// json spelled's written reader (reader.ts, L72e2b): what compiled targets
// run, the same readings as descent.
test("json spelled's written reader reads as descent does (L72e2b)", async () => {
  const { writeReader } = await import("../src/lang/reader.ts");
  const w = writeReader(code, L("json spelled"), names);
  const all = { nodes: withNodes(code.nodes, w.code.nodes), defs: [...code.defs, ...w.code.defs.filter((d) => !code.defs.includes(d))] }, allNames = { ...names, ...w.names };
  const info = infer(all, allNames);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const rr = makeRunner(all, info, { print: () => {}, names: allNames });
  // Every escape there is a spelling for, and ones cut short or misspelled
  // after each place where two part (I2022).
  const hex = (n: number) => n.toString(16).padStart(4, "0");
  const escapes = [...Array.from({ length: 34 }, (_, n) => [`\\u${hex(n)}`, `\\u${hex(n).toUpperCase()}`]).flat(), "\\u007f", "\\u005C", "\\b", "\\f", "\\n", "\\r", "\\t", "\\/", "\\\\", "\\\"", "\\", "\\u", "\\u0", "\\u00", "\\u000", "\\u001", "\\u00g1", "\\u0g01", "\\ug001", "\\x", "\\N", "\\u000a\\n"].map((e) => `"a${e}b"`);
  for (const line of [...lines, "\"\\u00e9\\u65E5\\uD83C\\uDF89\"", "[1.0, 1e3, -0.5E+2]", "[ 1 , 2.5 ,\n -3 ]", "{ \"a\" : [ 1 ,null ] ,\t\"b\":\"x\\\"y\" }", "\"tab\\t \\u0041 \\/\"", "[ ]", "[1,]", "{\"a\" 1}", ...numbers, ...notNumbers, "[01]", "[1.]", ...escapes]) {
    const got = [...(rr.call(rr.value(w.line), line) as Iterable<Value>)][0];
    const want = read(line, 0);
    assert.equal(showValue(got, all, allNames), want === null ? "none" : `some(${shown(want)})`, JSON.stringify(line));
  }
});

test("json read stops on numbers JSON hasn't, and reads the rest (I2082)", () => {
  for (const t of numbers) assert.equal(jsonRead(t), `json number(${Number(t) + 0})`, t);
  for (const t of notNumbers) assert.throws(() => jsonRead(t), /not JSON/, t);
});
