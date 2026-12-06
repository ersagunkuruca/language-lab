// A fold to a list putting something in front of each child's result,
// one loop going down with no stack, the items so far turned round onto
// the end (scalar.ts consed, C399): scan's append and flatten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented, type Program } from "../../ters/cli/represented.ts";
import { lowerCore } from "../src/core-js.ts";
import { kids, type SExpr } from "../src/scalar.ts";

test("append and flatten are each one loop going down, flatten's putting each list's items by append's copy (C399)", () => {
  const at = fileURLToPath(new URL("../gaps/scan", import.meta.url));
  const p = loadProgram(at), names = p.pres.names, main = p.own.defs.find((d) => names[d] === "main")!;
  const info = infer(p.code, names, undefined, p.options);
  const given: Program = { title: at, code: p.code, own: p.own.defs, names, info, reps: representationsIn(p.code, info, names, p.own.defs), options: p.options };
  const r = represented(given, main, true);
  const ir = lowerCore(r.code, r.info, r.names, [main]);
  const named = (n: string) => ir.funcs.findIndex((f) => f.name === n);
  const calls = (e: SExpr, fn: number): boolean => (e.k === "call" && e.fn === fn) || kids(e).some((x) => calls(x, fn));
  for (const n of ["append", "flatten"]) {
    assert.equal(named(`${n}.fold.down`), -1, n);
    assert.ok(named(`${n}.fold.onto`) >= 0, n);
  }
  assert.ok(calls(ir.funcs[named("flatten.fold.onto")].body, named("append.fold.onto.rev")));
});
