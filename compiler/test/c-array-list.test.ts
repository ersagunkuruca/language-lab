// An array's list type (scalar.ts, `a.list`): the List of its items a job
// takes or gives, never an item that is data. countdown-page's array of
// Ops, its `first` an Op (an enum), took Op for the array's list, and C
// had no case with fields to name (C294's sweep, with clinic-page and
// moths-page: a Mark's array spelled its items as cons cells).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../ters/mcp/session.ts";

test("pages whose arrays hold an enum's or a data type's values build natively", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "array-list-"));
  // housefit has an array of an empty written list, shapes-page one of draws
  // (I2017).
  for (const name of ["countdown-page", "moths-page", "housefit", "shapes-page"]) {
    const made = spawnSync(process.execPath, [ters, "native", join(import.meta.dirname, "../../ters/examples", name), "-o", join(dir, name)], { encoding: "utf8" });
    assert.equal(made.status, 0, `${name}: ${made.stderr}`);
  }
});

// I2000: the list put in place of another is an item too, though a List
// is just what an array's own list is. The array's list was taken for a
// List of spots, and a spot, a struct, was read as a list.
test("an array of lists, one of them replaced, builds natively", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "array-lists-")), program = join(dir, "filed");
  mkdirSync(program);
  writeFileSync(join(program, "code.json"), '{"nodes": {}, "defs": []}\n');
  writeFileSync(join(program, "names.default.json"), "{}\n");
  const s = new Session(program);
  const fill = (name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(name, body, "□"); };
  s.define("Spot", "type", [], "spot(u: Float64, v: Float64)");
  fill("filed", ["cells", "at", "x"], "replace in array(cells, at, cons(x, first(item at(cells, at), else nil)))");
  fill("held", ["cells", "at"], "sum(map(first(item at(cells, at), else nil), (x) => x.u * x.v))");
  fill("main", ["arguments"], "cells = filed(filed(array of(copies(first(read whole number(item at(arguments, 0, \"3\")), else 3), nil)), 1, spot(2, 3)), 1, spot(4, 5)); print(show(held(cells, 0)) ++ \" \" ++ show(held(cells, 1)))");
  s.save();
  const exe = join(dir, "filed.exe"), made = spawnSync(process.execPath, [ters, "native", program, "-o", exe], { encoding: "utf8" });
  assert.match(made.stdout + made.stderr, /wrote \S+ \(and/, made.stderr);
  assert.equal(spawnSync(exe, [], { encoding: "utf8" }).stdout, "0 26\n");
});

// I2017: an array of a written list is its items put straight in, and an
// array of two arrays' items the two copied into one, as compiled
// JavaScript had it (C324). In C a list's cells were made, copied and freed.
test("arrays of a written list, and of two arrays' items, make no list between", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "written-arrays-")), program = join(dir, "joined");
  mkdirSync(program);
  writeFileSync(join(program, "code.json"), '{"nodes": {}, "defs": []}\n');
  writeFileSync(join(program, "names.default.json"), "{}\n");
  const s = new Session(program);
  const fill = (name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(name, body, "□"); };
  fill("the three", ["n"], "array of([n, n * 1000000000000000000000, 7])");
  fill("the bytes", ["n"], "array of([n, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 255])");
  fill("the words", ["w"], "array of([w, \"b\", w ++ w])");
  fill("no words", ["w"], "if w = \"none\" then array of([w]) else array of([])");
  fill("both of", ["a", "b"], "array of(append(items of array(a), items of array(b)))");
  fill("shown", ["n", "w"], "none = array of(range(n - n)); numbers = both of(both of(the bytes(n), the bytes(n + 1)), the three(n)); texts = both of(the words(w), the words(w)); [show(items of array(numbers)), show(items of array(both of(the bytes(n), none))), show(items of array(both of(none, the three(n)))), show(items of array(both of(none, none))), show(items of array(the three(n))), show(items of array(texts)), show(items of array(the words(w))), show(items of array(both of(no words(w), the words(w))))]");
  fill("main", ["arguments"], "print(joined(shown(first(read whole number(item at(arguments, 0, \"3\")), else 3), item at(arguments, 1, \"a\")), \"; \"))");
  s.save();
  // Its lists held as they are written (they'd be trees, for the item read).
  assert.equal(spawnSync(process.execPath, [ters, "decisions", program], { encoding: "utf8" }).status, 0);
  const held = readFileSync(`${program}.decisions`, "utf8").replace(/^std\.list representation: List as [^;]*;/m, "held std.list representation: List as List as written;");
  assert.match(held, /^held std\.list/m);
  writeFileSync(`${program}.decisions`, held);
  const exe = join(dir, "joined.exe"), made = spawnSync(process.execPath, [ters, "native", program, "-o", exe], { encoding: "utf8" });
  assert.match(made.stdout + made.stderr, /wrote \S+ \(and/, made.stderr);
  const said = spawnSync(process.execPath, [ters, "run", program, "5", "xy"], { encoding: "utf8" });
  assert.match(said.stdout, /5000000000000000000000/, said.stderr);
  assert.equal(spawnSync(exe, ["5", "xy"], { encoding: "utf8" }).stdout, said.stdout);
  const c = readFileSync(`${exe}.c`, "utf8");
  assert.match(c, /lab_array_ofItems_a\d+\(\(/);
  assert.match(c, /= lab_array_concat_a\d+\(/);
});

// I2019: a list or a value whose every part is written out is laid down in
// the program once, where each call made it again. Lists made from it are
// their own: what is laid down stays as it was, call after call.
test("written lists and values are laid down once, and stay as they are", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "laid-down-")), program = join(dir, "laid");
  mkdirSync(program);
  writeFileSync(join(program, "code.json"), '{"nodes": {}, "defs": []}\n');
  writeFileSync(join(program, "names.default.json"), "{}\n");
  const s = new Session(program);
  const fill = (name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(name, body, "□"); };
  s.define("Spot", "type", [], "spot(word: Text, x: Float64)");
  fill("vowel", ["c"], "contains([\"a\", \"e\", \"i\", \"o\", \"u\"], c)");
  fill("three", ["n"], "map([1, 2, 3], (x) => x * n)");
  fill("longer", ["w"], "cons(w, append([\"b\", \"c\"], cons(w, nil)))");
  fill("spots", ["b"], "if b then [spot(\"deep\", as float64(2.5)), spot(\"d\", as float64(-1))] else nil");
  fill("nested", ["n"], "append([[4, 5], [6]], [[n]])");
  fill("line", ["w"], "[show(vowel(w)), show(three(length(w))), show(longer(w)), show(map(spots(vowel(w)), (s) => s.x)), show(nested(length(w)))]");
  fill("main", ["arguments"], "print(joined(flatten(map(arguments, line)), \"; \"))");
  s.save();
  const exe = join(dir, "laid.exe"), made = spawnSync(process.execPath, [ters, "native", program, "-o", exe], { encoding: "utf8" });
  assert.match(made.stdout + made.stderr, /wrote \S+ \(and/, made.stderr);
  const words = ["a", "xy", "u", "a"], said = spawnSync(process.execPath, [ters, "run", program, ...words], { encoding: "utf8" });
  assert.match(said.stdout, /^true; \[1, 2, 3\]; \["a", "b", "c", "a"\]; \[2.5, -1\]; \[\[4, 5\], \[6\], \[1\]\]; false; \[2, 4, 6\]/, said.stderr);
  assert.equal(spawnSync(exe, words, { encoding: "utf8" }).stdout, said.stdout);
  const c = readFileSync(`${exe}.c`, "utf8");
  // As the lists are kept: cells or arrays, of letters, numbers and records.
  assert.ok((c.match(/^static .*\blab_c\d+ = \{ \{ 0, /gm) ?? []).length >= 4);
});
