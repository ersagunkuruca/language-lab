// A remainder or quotient by an Int that isn't a literal, under `first(…,
// else …)`, worked out in place (core-js.ts tried, C303): mnist's `left
// of` and `times in`, a position's column and row for each of its tables'
// items, made a one-item list per call in the runtime's generic
// remainder and quotient, inside a try: half of Adam's bytes. And
// `table of`'s loops call the λ made for their own call site
// (closure-args.ts), not one applying the function given through the
// runtime.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as I from "../../ters/src/lang/int.ts";
import { RUNTIME } from "../src/core-rt.ts";
import { compiledDefs, emitCoreJs, lowerCore } from "../src/core-js.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { INT_OPS } from "../../ters/src/lang/std.ts";
import { kids, type SExpr } from "../src/scalar.ts";
import { program } from "../gaps/mnist.ts";

test("remv and quov answer as int.ts's remainder and quotient, for every divisor but 0", () => {
  const big = 2n ** 70n;
  const xs: I.Int[] = [0, 1, -1, 7, -7, 12, -12, 2 ** 27, -(2 ** 27), 2 ** 28 - 1, -(2 ** 28 - 1), big, -big, big + 3n];
  for (const a of xs) for (const b of xs) {
    if (b === 0) continue;
    assert.deepEqual([RUNTIME.remv(a, b)], I.remainder(a, b), `remainder ${a} ${b}`);
    assert.deepEqual([RUNTIME.quov(a, b)], I.quotient(a, b), `quotient ${a} ${b}`);
  }
  // No −0.
  assert.ok(Object.is(RUNTIME.remv(-6, 3), 0));
  assert.ok(Object.is(RUNTIME.quov(-2, 3), -1) && Object.is(RUNTIME.quov(0, -3), 0));
});

test("a remainder and a quotient outside a first make no list either, and by 0 have no answer (I3010)", () => {
  const k = new Lang(LIBRARY.code), ops = { remainder: INT_OPS.remainder, quotient: INT_OPS.quotient };
  const defs: Record<string, ReturnType<Lang["def"]>> = {};
  for (const [name, op] of Object.entries(ops)) {
    const by = (n: string, d: number | null) => { defs[n] = k.def(n); k.define(defs[n], k.fn(d === null ? ["a", "b"] : ["a"], (a, b) => k.call(op, a, d === null ? b : k.int(d)))); };
    by(name, null); by(`${name} by 7`, 7);
  }
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const { js } = emitCoreJs(lowerCore(code, info, names, Object.values(defs)));
  assert.match(js, /R\.remk\(l0, 7\)/);
  assert.match(js, /R\.quov\(l0, 7\)/);
  const f = compiledDefs(code, info, names, Object.keys(defs));
  const answers = (run: () => unknown): unknown[] => { try { const v = run(); return v === RUNTIME.FAIL ? [] : [v]; } catch (e) { if (e === RUNTIME.FAIL) return []; throw e; } };
  const big = 2n ** 70n, xs: I.Int[] = [0, 1, -1, 7, -7, 12, -13, 2 ** 48 - 1, -(2 ** 48 - 1), big, -big];
  for (const [name, exact] of [["remainder", I.remainder], ["quotient", I.quotient]] as const) for (const a of xs) {
    assert.deepEqual(answers(() => f[`${name} by 7`](a)), exact(a, 7), `${name} ${a} by 7`);
    for (const b of xs) assert.deepEqual(answers(() => f[name](a, b)), exact(a, b), `${name} ${a} ${b}`);
  }
});

test("mnist's left of and times in make no list and try nothing; its table loops call their own λ (C303)", () => {
  const p = program();
  const core = lowerCore(p.code, p.info, p.names, [p.main]);
  const { js, names } = emitCoreJs(core);
  const body = (i: number) => { const s = js.indexOf(`function ${names[i]}(`); return js.slice(s, js.indexOf("\n  }\n", s)); };
  for (const [name, op] of [["left of", "R.remv("], ["times in", "R.quov("]] as const) {
    const i = core.funcs.findIndex((f) => f.name === name);
    assert.ok(i >= 0, name);
    assert.match(body(i), new RegExp(op.replace(/[.(]/g, "\\$&")), name);
    assert.doesNotMatch(body(i), /try \{|\brt\d+\(/, name);
  }
  // Every `filled` loop given `table of`'s λ for a function calls a copy
  // of that λ that calls the function, none applying it.
  const loops = core.funcs.filter((f) => /^filled·table of\.λ·/.test(f.name));
  assert.ok(loops.length > 0);
  const calls = (e: SExpr): number[] => [...(e.k === "call" ? [e.fn] : []), ...kids(e).flatMap(calls)];
  const applies = (e: SExpr): boolean => e.k === "apply" || kids(e).some(applies);
  for (const f of loops) for (const g of calls(f.body)) {
    const h = core.funcs[g];
    if (/^table of\.λ/.test(h.name)) assert.ok(!applies(h.body), `${f.name} calls ${h.name}, which applies the function`);
  }
});

test("an attempt's no answer leaves by its label and a number's local starts as 0, so Float64s aren't heap numbers (C394)", () => {
  const p = program();
  const core = lowerCore(p.code, p.info, p.names, [p.main]);
  const { js } = emitCoreJs(core);
  // No local ever holds R.FAIL beside the numbers it holds.
  assert.doesNotMatch(js, /\bl\d+ = R\.FAIL;/);
  // A Float64 local of the Adam step declared 0.
  assert.match(js, /let l\d+ = 0[,;]/);
});
