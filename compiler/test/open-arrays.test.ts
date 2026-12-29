// Arrays a loop keeps open natively (c.ts `opened`, I2003): where the
// items are, whether they are kept as bytes and who else holds the array is
// asked once, not at each read and replace. Each program prints what the
// evaluator prints where that could go wrong: the array held outside the
// loop too, Ints that no longer fit a byte or a word, positions outside it,
// two arrays changing places, and the array read after it was replaced.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

// The program's definitions, each with its inputs and its body, then what
// main prints: the evaluator's lines and the native build's, and its C.
function both(defs: [name: string, params: string[], body: string][], main: string[]): { evaluator: string; native: string; c: string } {
  const dir = join(mkdtempSync(join(tmpdir(), "open-arrays-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params, body] of defs) {
    ask("define", { name, kind: "function", params });
    ask("replace", { at: name, find: "□", text: body });
  }
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main.join("; ") });
  const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
  assert.equal(ev.status, 0, ev.stderr);
  const exe = join(dir, "../exe");
  const made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const r = spawnSync(exe, [], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return { evaluator: ev.stdout, native: r.stdout, c: readFileSync(`${exe}.c`, "utf8") };
}

const SWAPPED: [string, string[], string] = ["swapped", ["p", "lo", "hi"], "a = first(item at(p, lo), else 0); b = first(item at(p, hi), else 0); replace in array(replace in array(p, lo, b), hi, a)"];
const FLIPPED: [string, string[], string] = ["flipped", ["p", "lo", "hi"], "if lo < hi then flipped(swapped(p, lo, hi), lo + 1, hi - 1) else p"];

test("a loop turns an array around, and one held outside it stays as it was", () => {
  const r = both([SWAPPED, FLIPPED], [
    "a = array of([1, 2, 3, 4, 5])", "b = flipped(a, 0, 4)", "print(show(a))", "print(show(b))",
    "print(show(flipped(b, 1, 3)))", "print(show(b))", "print(show(flipped(array of([1, 2, 3, 300, 2 ^ 80]), 0, 4)))",
  ]);
  assert.equal(r.native, r.evaluator);
  assert.match(r.c, /lab_array_open_a\d+\(p0\)/, "the loop keeps its array open");
  // `swapped` is put in place in the loop.
  assert.match(r.c, /lab_array_putOpen_a\d+\(&p0, &o0, [^;]*;\s*lab_array_putOpen_a\d+\(&p0, &o0, /);
});

test("positions before and past an array read as none and replace nothing", () => {
  const r = both([SWAPPED, FLIPPED], ["a = array of([1, 2, 3, 4])", "print(show(flipped(a, -3, 9)))", "print(show(flipped(a, 0 - 2 ^ 70, 3 - 2 ^ 70)))", "print(show(flipped(a, 2 ^ 70, 2 ^ 70 + 3)))", "print(show(a))"]);
  assert.equal(r.native, r.evaluator);
});

test("Ints that outgrow a byte, then a word", () => {
  const r = both([["grown", ["a", "i", "by"], "if i < 0 then a else grown(replace in array(a, i, first(item at(a, i), else 0) * by), i - 1, by * by)"]],
    ["a = array of([1, 2, 3, 4, 5, 6, 7, 8])", "b = grown(a, 7, 3)", "print(show(b))", "print(show(grown(b, 7, 1)))", "print(show(grown(b, 7, 0)))", "print(show(b))", "print(show(a))"]);
  assert.equal(r.native, r.evaluator);
});

test("two arrays that change places each round", () => {
  const r = both([["crossed", ["a", "b", "n"], "if n < 0 then [a, b] else crossed(replace in array(b, n, first(item at(a, n), else 0) + n * 100), a, n - 1)"]],
    ["a = array of([1, 2, 3, 4, 5])", "print(show(crossed(a, array of([6, 7, 8, 9, 10]), 4)))", "print(show(crossed(a, a, 4)))", "print(show(a))"]);
  assert.equal(r.native, r.evaluator);
});

test("the array as it was, read after it is replaced", () => {
  const r = both([["summed", ["a", "i", "t"], "if i < 0 then [t, first(item at(a, 0), else 0)] else (b = replace in array(a, i, 7); summed(b, i - 1, t * 10 + first(item at(a, i), else 0) + first(item at(b, i), else 0)))"]],
    ["a = array of([1, 2, 3])", "print(show(summed(a, 2, 0)))", "print(show(a))"]);
  assert.equal(r.native, r.evaluator);
});

test("items that are counted themselves", () => {
  const r = both([SWAPPED.map((x) => (typeof x === "string" ? x.replaceAll("else 0", "else \"none\"") : x)) as typeof SWAPPED, FLIPPED],
    ["a = array of([\"one\", \"two\", \"three\", \"four\"])", "b = flipped(a, 0, 3)", "print(show(a))", "print(show(b))", "print(show(flipped(flipped(b, 0, 5), 1, 2)))"]);
  assert.equal(r.native, r.evaluator);
});

// A replace outside an array gives the array back: used again after it, the
// loop and what it made then hold the same one (I2008).
test("the array replaced twice in a round, once outside it", () => {
  const r = both([
    ["twice", ["p", "q", "i", "n"], "if n < 1 then [q, p] else (a = replace in array(q, i, n * 10); b = replace in array(q, n, 7); twice(b, a, i + 1, n - 1))"],
    ["within", ["p", "q", "i", "n"], "if n < 1 then [q, p] else within(replace in array(q, n, 7), replace in array(q, i, n), i + 1, n - 1)"],
    ["held", ["p", "i", "n"], "if n < 1 then p else (a = replace in array(p, i, 5); held(replace in array(p, n, first(item at(a, n), else 0) + 1), i + 1, n - 1))"],
  ], ["x = array of([1, 2, 3, 4, 5])", ...["twice", "within"].flatMap((f) => [`print(show(${f}(x, x, 4, 4)))`, `print(show(${f}(x, array of([9, 8]), 0 - 2, 3)))`]), "print(show(held(x, 4, 4)))", "print(show(x))"]);
  assert.equal(r.native, r.evaluator);
});
