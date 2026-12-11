// A generic definition whose type has no Choice may have no answer at
// the type it is used at: `d(x, y) = x / y` is `(a, a) -> a`, and at
// Rational a divide by 0 has none. The evaluator's first gives its else;
// JavaScript, WebAssembly and C lowered d as total, so its no answer went
// past the first and main had none (I830, found by probes). d is partial
// where its body can fail now, and its callers with it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { DIVIDE, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { RATIONAL_TYPE_ID } from "../../ters/src/lang/prelude-ids.ts";
import type { Id } from "../../ters/src/model.ts";
import { lowerScalar } from "../src/scalar.ts";
import { lowerCore, loadCoreJs } from "../src/core-js.ts";
import { emitWasm, instantiate, fromText } from "../src/wasm.ts";
import { build, skip } from "./c-harness.ts";

const k = new Lang(LIBRARY.code);
const q = (n: number) => k.at(RATIONAL_TYPE_ID, n);
const d = k.def("d");
k.define(d, k.fn(["x", "y"], (x, y) => k.call(DIVIDE, x, y)));
// Through another definition too, whose body has no divide of its own.
const twice = k.def("twice");
k.define(twice, k.fn(["y"], (y) => k.call(d, q(2), y)));
const cases: [string, Id, string][] = [
  ["by zero", k.call(SHOW_ANY, k.call(S.first, k.thunk(() => k.call(d, q(3), q(0))), k.thunk(() => q(7)))), "7"],
  ["by two", k.call(SHOW_ANY, k.call(S.first, k.thunk(() => k.call(d, q(3), q(2))), k.thunk(() => q(7)))), "1.5"],
  ["through twice", k.call(SHOW_ANY, k.call(S.first, k.thunk(() => k.call(twice, q(0))), k.thunk(() => q(7)))), "7"],
];
const defs = cases.map(([name, body]) => { const f = k.def(name); k.define(f, k.fn([], () => body)); return f; });
const code = base(k.code), names = baseNames(k.names);
const info = infer(code, names, undefined, checkOptions);

for (const [i, [name, , want]] of cases.entries()) test(`${name}: a generic divide at Rational under first, evaluated and compiled (I830)`, async () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const f = defs[i];
  const r = makeRunner(code, info, { print: () => {}, names });
  let ev: unknown;
  for (const x of r.call(r.value(f))) { ev = x; break; }
  assert.equal(ev, want);
  const core = lowerCore(code, info, names, [f]);
  const fns = loadCoreJs(core, { print: () => {} }) as ((...xs: unknown[]) => unknown)[];
  assert.equal(fns[core.funcs.findIndex((g) => g.name === name)](), want);
  const ir = lowerScalar(code, info, names, [f], { data: true });
  assert.equal(ir.refused.get(f), undefined);
  const ex = await instantiate(emitWasm(ir)) as unknown as Record<string, (...xs: never[]) => unknown>;
  assert.equal(fromText(ex, ex[name]()), want);
  if (!skip) assert.equal(build(ir)([[ir.funcs.findIndex((g) => g.name === name), []]])[0].value, want);
});
