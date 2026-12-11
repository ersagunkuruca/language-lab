import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { loadProgram } from "../src/lang/load.ts";
import { renderLet } from "../src/render/letseq.ts";
import { renderNested } from "../src/render/nested.ts";

// A main of actions (print this, then that) reads as its steps in the
// Steps and Nested views too (BACKLOG E78): a step nothing reads has no
// name, and in Nested the steps follow one another with ;.
test("the steps of an action read as steps, not as unused names", () => {
  const q = loadProgram(join(root, "examples", "queens"));
  const steps = renderLet(q.code, q.pres, q.named("main"));
  assert.doesNotMatch(steps, /_₁|_ =/);
  assert.match(steps, /^ {2}print\("all solutions for 6:"\)$/m);
  assert.match(steps, /^ {2}t1 = first\(/m);
  const nested = renderNested(q.code, q.pres, q.named("main"));
  assert.doesNotMatch(nested, /_₁|\(_/);
  // At the top of the definition, one step a line (QA-2026-10-24b L9).
  assert.match(nested, /^main = \(\) =>\n {2}print\(/);
  assert.match(nested, /\);\n {2}print\("all solutions for 6:"\);\n {2}‹for each›/);
});

// A solve names the callee's ports as the callee does, not by their ids.
test("a solve's ports read as the callee's parameter names", () => {
  const p = loadProgram(join(root, "examples", "physics"));
  for (const text of [renderLet(p.code, p.pres, p.named("main")), renderNested(p.code, p.pres, p.named("main"))]) {
    assert.match(text, /solve rotate\(turn = 1\.5707963267948966, y = 0, out = true, x = 1\)/);
    assert.doesNotMatch(text, /[a-z0-9]{26} =/);
  }
});

// I1121: a number with a unit kept it in Steps and Nested (3 m + 1 m was
// written 3 + 1), and Lisp wrote a Float64 as a plain number.
test("Steps, Nested and Lisp write a number's unit and a Float64's cast", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { Session } = await import("../mcp/session.ts");
  const { renderSexpr } = await import("../src/render/sexpr.ts");
  const dir = mkdtempSync(join(tmpdir(), "views-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ defs: [], nodes: {} }));
  writeFileSync(join(dir, "names.default.json"), "{}");
  const s = new Session(dir);
  s.define("f", "function", []);
  s.replace(/□#(\w+)/.exec(s.view("f"))![1], "show(3 m + 1 m) ++ show(as float64(2) · 1.5)");
  const id = s.resolve("f");
  assert.match(renderLet(s.code, s.pres(), id), /3 m \+ 1 m/);
  assert.match(renderNested(s.code, s.pres(), id), /3 m \+ 1 m.*as float64\(2\) · 1\.5/);
  assert.match(renderSexpr(s.code, s.pres(), id), /\(\+ \(3 m\) \(1 m\)\).*\(· \(as float64 2\) 1\.5\)/);
});
