// rebuild (compiler/gaps/rebuild), GAPS.md round 26's program: an
// incremental build whose modules are Cells formulas (cell, formula, read,
// write), read again after each step's edits, with the modules put in
// order by Kahn's algorithm and hashed with Adler-32. The evaluator, the
// core IR's module and the hand-written ideal must print the same and exit
// the same way.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { folder, program, project, ways } from "../gaps/rebuild.ts";
import { emitCoreJs, lowerCore } from "../src/core-js.ts";

const w = await ways();
const all = (args: string[], files: Record<string, string>, slow = false) => {
  const want = w.ideal(args, files);
  for (const way of slow ? (["core"] as const) : (["evaluator", "core"] as const)) assert.deepEqual(w[way](args, files), want, way);
  return want;
};
const sample = readFileSync(join(folder, "project.txt"), "utf8");

test("rebuild: the sample project", () => {
  const r = all(["p.txt"], { "p.txt": sample });
  assert.equal(r.code, 0);
  assert.deepEqual(r.out.slice(0, 3), ["7 sources, 7 modules, 2 targets, 3 steps", "order: text, lexer, syntax, parser, types, checker, backend", "build 0: 7 modules built"]);
  assert.deepEqual(r.out.slice(4, 8), ["step 1 (line 25): edited lex", "  interfaces changed: none", "  objects changed: lexer", "  links changed: lexer, parser, checker, backend"]);
  assert.equal(r.out.at(-2), "the last build, checked from scratch: the same");
});

test("rebuild: a step with no edits, an edit back, and a module importing two", () => {
  const p = "source a X y\nsource b Y\nmodule a a\nmodule b b\nmodule c a a b\ntarget c\nbuild\nedit a X z\nedit a X y\nbuild\nedit b Y Z\nbuild\n";
  const r = all(["p"], { p });
  assert.deepEqual(r.out.slice(4, 8), ["step 1 (line 7): edited none", "  interfaces changed: none", "  objects changed: none", "  links changed: none"]);
  assert.deepEqual(r.out.slice(9, 13), ["step 2 (line 10): edited a", "  interfaces changed: none", "  objects changed: none", "  links changed: none"]);
  assert.deepEqual(r.out.slice(14, 18), ["step 3 (line 12): edited b", "  interfaces changed: b", "  objects changed: b, c", "  links changed: b, c"]);
});

test("rebuild: what goes wrong, and the exit codes", () => {
  assert.deepEqual(all([], {}), { out: [], err: ["usage: rebuild project.txt"], code: 2 });
  assert.deepEqual(all(["nope"], {}), { out: [], err: ["rebuild: no such file or folder: nope"], code: 1 });
  const err = (text: string) => all(["p"], { p: text }).err;
  const base = "source a A\nmodule a a\n";
  assert.deepEqual(err(base), ["rebuild: the project has no targets"]);
  assert.deepEqual(err("source a\ntarget a\n"), ["rebuild: line 2: a isn't a module"]);
  assert.deepEqual(err("source a\n"), ["rebuild: the project has no modules"]);
  assert.deepEqual(err(base + "source a B\n"), ["rebuild: line 3: source a again (first on line 1)"]);
  assert.deepEqual(err(base + "module a a\n"), ["rebuild: line 3: module a again (first on line 2)"]);
  assert.deepEqual(err(base + "module b c\n"), ["rebuild: line 3: c isn't a source"]);
  assert.deepEqual(err(base + "module b a z\n"), ["rebuild: line 3: z isn't a module"]);
  assert.deepEqual(err(base + "target a\ntarget a\n"), ["rebuild: line 4: target a again (first on line 3)"]);
  assert.deepEqual(err(base + "target a\nedit a B\n"), ["rebuild: line 4: an edit after the last build"]);
  assert.deepEqual(err(base + "target a\nedit q B\nbuild\n"), ["rebuild: line 4: q isn't a source"]);
  assert.deepEqual(err(base + "target a\nmodule b a c\nmodule c a b\n"), ["rebuild: modules import each other: b, c"]);
  for (const bad of ["source\n", "module b\n", "target\n", "target a b\n", "edit\n", "build now\n", "make a\n", "  # not a comment\n"]) assert.deepEqual(err(base + bad), ["rebuild: line 3: expected source, module, target, edit or build"]);
});

test("rebuild: a made-up project of 300 modules, from the core IR", () => {
  const r = all(["p"], { p: project(300, 40) }, true);
  assert.equal(r.out[0], "300 sources, 300 modules, 3 targets, 40 steps");
});

// differ's keep: its test `(p) => not (…)` always has an answer, though
// its closure's type says a test may have none (I409). The keep's loop
// calls it unchecked and tries no item.
test("rebuild: differ's keep calls its test unchecked, with no try an item (I409)", () => {
  const p = program(), ir = lowerCore(p.code, p.info, p.names, [p.main]), js = emitCoreJs(ir).js;
  const loops = ir.funcs.flatMap((f, i) => (f.name === "keep.choose·differ.λ" ? [i] : []));
  assert.ok(loops.length);
  for (const i of loops) {
    const body = js.slice(js.indexOf(`function f${i}$b(`), js.indexOf(`function* f${i}$h(`));
    assert.ok(body.length > 0);
    assert.doesNotMatch(body, /\btry\b|R\.ck\(/);
  }
});
